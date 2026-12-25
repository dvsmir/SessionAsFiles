/**
 * Docker sandboxes as a place to run sessions (R-650…R-659, #5). Every `sbx` process starts here.
 *
 * The fact that shapes this file (S-13): `sbx` stops a sandbox 30 s after its last client disconnects,
 * and that ends the turn of every session in it. The conversations survive, and attaching starts the
 * sandbox again. So:
 *
 *  - While a session is working or attached, this window *holds* its sandbox with a client that does
 *    nothing. The client's input is a pipe to this process, so it ends when VS Code does. That is the
 *    accepted limit: a sandboxed session does not outlive VS Code.
 *  - Running anything in a sandbox starts it and restarts the 30 s. Looking at the status must do
 *    neither: a stopped sandbox is never entered, and a quiet one is left alone until it stops.
 */

import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import {
  buildSandboxCreateArgs,
  buildSandboxExecArgs,
  buildSandboxHoldArgs,
  buildSandboxListArgs,
  LISTING_SCRIPT,
  parseSandboxes,
  parseSandboxRows,
  type SandboxInfo,
} from '../core/sandbox';
import type { SandboxStatus } from '../core/derive';
import { summariseOutput } from '../core/dispatchFailure';
import type { AgentRow } from '../core/rows';
import { SessionError } from '../errors';
import { describe, type Logger } from '../log';
import { runProcess, type RunResult } from './spawn';

/** What a poll learned about the sandboxes it was asked for. */
export type SandboxSnapshot = {
  rows: AgentRow[];
  status: Map<string, SandboxStatus>;
};

const EXEC_TIMEOUT_MS = 60_000;
/** The first one downloads an image of about a gigabyte. */
const CREATE_TIMEOUT_MS = 15 * 60_000;
/**
 * A sandbox nobody uses stops 30 s after our last look, so one that is still running after this long is
 * being used by somebody else, and its sessions may have moved on.
 */
const QUIET_MS = 60_000;

/** The last listing read from a sandbox, kept while it is stopped or quiet. */
type Known = { rows: AgentRow[]; readAt: number; outdated: boolean };

export class Sandboxes {
  private executable: Promise<string> | undefined;
  private readonly known = new Map<string, Known>();
  private readonly holds = new Map<string, ChildProcess>();

  constructor(
    private readonly log: Logger,
    private readonly settings: { sandboxExecutablePath(): string | undefined },
  ) {}

  reset(): void {
    this.executable = undefined;
  }

  resolved(): Promise<string> {
    this.executable ??= findSbx(this.settings.sandboxExecutablePath()).catch((error) => {
      // Not cached: the user is expected to install it or fix the setting, and try again.
      this.executable = undefined;
      throw error;
    });
    return this.executable;
  }

  async list(): Promise<SandboxInfo[]> {
    const result = await this.sbx(buildSandboxListArgs(), { timeoutMs: 20_000 });
    if (result.code !== 0) {
      throw unavailable('Docker Sandboxes could not list its sandboxes.', result);
    }
    return parseSandboxes(result.stdout);
  }

  /** The sandbox, or `SANDBOX_MISSING`. */
  async require(name: string): Promise<SandboxInfo> {
    const info = (await this.list()).find((candidate) => candidate.name === name);
    if (!info) {
      throw new SessionError(
        'SANDBOX_MISSING',
        `The Docker sandbox "${name}" no longer exists, and the sessions in it are gone. Recover Session can start a new one.`,
      );
    }
    return info;
  }

  async create(name: string, folder: string, signal?: AbortSignal): Promise<void> {
    const result = await this.sbx(buildSandboxCreateArgs(name, folder), { timeoutMs: CREATE_TIMEOUT_MS, signal });
    if (signal?.aborted) {
      throw new SessionError('CANCELLED', 'Cancelled while creating the sandbox.');
    }
    if (result.code !== 0) {
      throw unavailable('Docker Sandboxes could not create a sandbox.', result);
    }
    this.log.info(`created sandbox ${name} for ${folder}`);
  }

  /** The command line for a process in the sandbox: `sbx exec [-it] [-w <cwd>] <name> <command…>`. */
  async command(
    name: string,
    command: readonly string[],
    options: { cwd?: string; tty?: boolean } = {},
  ): Promise<{ executable: string; args: string[] }> {
    return { executable: await this.resolved(), args: buildSandboxExecArgs(name, command, options) };
  }

  /** Runs `claude` in the sandbox, starting the sandbox if it is stopped. */
  async claude(name: string, args: readonly string[], options: { cwd?: string; timeoutMs?: number } = {}): Promise<RunResult> {
    const result = await this.sbx(buildSandboxExecArgs(name, ['claude', ...args], { cwd: options.cwd }), {
      timeoutMs: options.timeoutMs ?? EXEC_TIMEOUT_MS,
    });
    const known = this.known.get(name);
    if (known) {
      // Whatever ran may have changed a session, so the next poll has to look again.
      known.outdated = true;
    }
    return result;
  }

  /** Every session in the sandbox. Starts it if it is stopped, so polling asks {@link snapshot}. */
  async rows(info: SandboxInfo): Promise<AgentRow[]> {
    const result = await this.sbx(buildSandboxExecArgs(info.name, ['sh', '-c', LISTING_SCRIPT]), {
      timeoutMs: EXEC_TIMEOUT_MS,
    });
    if (result.code !== 0) {
      throw new SessionError(
        'POLL_FAILED',
        `Could not read the sessions in the sandbox "${info.name}".`,
        `exit ${result.code}\n${result.stderr || result.stdout}`.trim(),
      );
    }
    const rows = parseSandboxRows(info.name, info.mounts, result.stdout);
    this.known.set(info.name, { rows, readAt: Date.now(), outdated: false });
    return rows;
  }

  /**
   * The state of `wanted` without starting any of them. `busy` are the ones worth a fresh listing on
   * every poll; this window's holds are always busy. Never throws: what cannot be read is `unknown`,
   * and keeps the rows it had (R-502).
   */
  async snapshot(wanted: ReadonlySet<string>, busy: ReadonlySet<string>): Promise<SandboxSnapshot> {
    const status = new Map<string, SandboxStatus>();
    if (wanted.size === 0) {
      return { rows: [], status };
    }
    let infos: SandboxInfo[] | undefined;
    try {
      infos = await this.list();
    } catch (error) {
      this.log.warn(`could not list sandboxes: ${describe(error)}`);
    }

    await Promise.all(
      [...wanted].map(async (name) => {
        status.set(name, infos ? await this.look(infos.find((info) => info.name === name), name, busy) : 'unknown');
      }),
    );
    return { rows: [...wanted].flatMap((name) => this.known.get(name)?.rows ?? []), status };
  }

  private async look(info: SandboxInfo | undefined, name: string, busy: ReadonlySet<string>): Promise<SandboxStatus> {
    const known = this.known.get(name);
    if (!info) {
      this.known.delete(name);
      return 'missing';
    }
    if (!info.running) {
      if (known) {
        // Once it runs again its sessions are different: the interrupted ones say so then.
        known.outdated = true;
      }
      return 'stopped';
    }
    const quiet = known && !known.outdated && !busy.has(name) && !this.holds.has(name);
    if (quiet && Date.now() - known.readAt < QUIET_MS) {
      return 'running';
    }
    try {
      await this.rows(info);
      return 'running';
    } catch (error) {
      this.log.warn(`sandbox ${name}: ${describe(error)}`);
      return 'unknown';
    }
  }

  /** Keep exactly these running from now on. The rest stop by themselves when nobody uses them. */
  async holdOnly(names: ReadonlySet<string>): Promise<void> {
    for (const [name, child] of [...this.holds]) {
      if (!names.has(name)) {
        this.holds.delete(name);
        child.stdin?.end();
        this.log.info(`sandbox ${name}: no session is working or attached, letting it stop`);
      }
    }
    for (const name of names) {
      if (!this.holds.has(name)) {
        await this.hold(name);
      }
    }
  }

  private async hold(name: string): Promise<void> {
    const executable = await this.resolved();
    const child = spawn(executable, buildSandboxHoldArgs(name), {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    this.holds.set(name, child);
    const ended = (why: string): void => {
      if (this.holds.get(name) === child) {
        this.holds.delete(name);
        this.log.info(`sandbox ${name}: the client keeping it running ended (${why})`);
      }
    };
    child.on('error', (error) => ended(describe(error)));
    child.on('close', (code) => ended(`exit ${code}`));
    // Writing to a client that has just gone must not surface as an unhandled error.
    child.stdin?.on('error', () => undefined);
    this.log.info(`sandbox ${name}: keeping it running while a session is working or attached`);
  }

  isHolding(): boolean {
    return this.holds.size > 0;
  }

  held(): ReadonlySet<string> {
    return new Set(this.holds.keys());
  }

  private async sbx(args: readonly string[], options: { timeoutMs: number; signal?: AbortSignal }): Promise<RunResult> {
    const executable = await this.resolved();
    try {
      return await runProcess(this.log, executable, args, options);
    } catch (error) {
      throw new SessionError('SANDBOX_UNAVAILABLE', 'Docker Sandboxes (sbx) could not be run.', describe(error));
    }
  }

  dispose(): void {
    for (const child of this.holds.values()) {
      child.stdin?.end();
    }
    this.holds.clear();
  }
}

/** `sbx`'s own words travel with the error: it says when Docker is not running or not signed in. */
function unavailable(message: string, result: RunResult): SessionError {
  const output = summariseOutput(result.stderr) || summariseOutput(result.stdout);
  return new SessionError(
    'SANDBOX_UNAVAILABLE',
    output === '' ? message : `${message} ${output.split('\n')[0]}`,
    `exit ${result.code}\n${output}`,
    { output },
  );
}

/** The setting, then `PATH`, then where the installers put it (on Windows that is not on `PATH`). */
async function findSbx(configured: string | undefined): Promise<string> {
  const file = process.platform === 'win32' ? 'sbx.exe' : 'sbx';
  const candidates = configured
    ? [configured]
    : [
        ...(process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean),
        ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'DockerSandboxes', 'bin')] : []),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        path.join(os.homedir(), '.local', 'bin'),
      ].map((dir) => path.join(dir, file));

  for (const candidate of candidates) {
    try {
      if (path.isAbsolute(candidate) && (await fs.stat(candidate)).isFile()) {
        return candidate;
      }
    } catch {
      // Not there; the next one.
    }
  }
  throw new SessionError(
    'SANDBOX_UNAVAILABLE',
    configured
      ? `The configured Docker Sandboxes executable does not exist: ${configured}`
      : 'Docker Sandboxes (sbx) was not found. Install it, or set sessionFiles.sandboxExecutablePath to the full path of sbx.',
  );
}
