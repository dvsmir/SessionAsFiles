/**
 * The only place a process is created for Claude Code. Everything here is argv-only against a native
 * executable with `shell: false` (R-610) — see resolve.ts for why that is not negotiable on Windows.
 *
 * Two measured facts shape the API:
 *  - `agents --json --all` costs ~430 ms of which ~693 ms is process startup, so there is exactly one
 *    listing call and every row question is answered from its result. Per-row subprocesses are
 *    forbidden (R-803).
 *  - `--bg` exits 0 even when the job fails to start, because that failure happens in the detached
 *    worker. Dispatch therefore returns a timestamp to resolve against, not a success flag (R-113,
 *    S-10). The exception is a check that runs in the foreground before the hand-off — Claude Code's
 *    folder trust exits 1 — so a non-zero exit is a definite failure and a zero one proves nothing.
 */

import { spawn } from 'child_process';

import { SessionError } from '../errors';
import {
  buildAgentsArgs,
  buildAttachArgs,
  buildDaemonStatusArgs,
  buildDispatchArgs,
  buildDoctorArgs,
  buildLogsArgs,
  buildRemoveArgs,
  buildRespawnArgs,
  buildStopArgs,
  renderCommand,
  type DispatchDefaults,
} from '../core/argv';
import { parseAgentRows, type AgentRow } from '../core/rows';
import { describe, type Logger } from '../log';
import { invalidateResolveCache, resolveClaude, type ResolvedCli } from './resolve';

export type RunResult = {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
};

export type Capabilities = {
  version: string;
  /** `agents --json` produced a parseable array. Without it there is no status at all (R-410). */
  agentsJson: boolean;
  executable: string;
  prefixArgs: string[];
  found: string;
  source: string;
};

export type DispatchOutcome = {
  /** Epoch ms taken immediately *before* spawn — the lower bound for `startedAt` (R-222). */
  dispatchTime: number;
  name: string;
  cwd: string;
  commandLine: string;
  result: RunResult;
};

const DEFAULT_TIMEOUT_MS = 30_000;

export class ClaudeCli {
  private resolvedPromise: Promise<ResolvedCli> | undefined;
  private capabilities: Capabilities | undefined;

  constructor(
    private readonly log: Logger,
    private readonly settings: {
      executablePath(): string | undefined;
      terminalEnv(): Record<string, string | null>;
    },
  ) {}

  /** Called when settings change: the next call re-resolves from scratch. */
  reset(): void {
    this.resolvedPromise = undefined;
    this.capabilities = undefined;
    invalidateResolveCache();
  }

  resolved(): Promise<ResolvedCli> {
    this.resolvedPromise ??= resolveClaude(
      this.settings.executablePath(),
      this.settings.terminalEnv(),
      this.log,
    ).catch((error) => {
      // Do not cache a failure: the user is expected to fix it and retry without reloading.
      this.resolvedPromise = undefined;
      throw error;
    });
    return this.resolvedPromise;
  }

  /**
   * §9 capability probe. Positive checks only — the root command silently accepts unknown flags and
   * `--help` omits real subcommands, so absence in help text proves nothing and is never consulted.
   */
  async probe(force = false): Promise<Capabilities> {
    if (this.capabilities && !force) {
      return this.capabilities;
    }
    const cli = await this.resolved();

    const version = await this.run(['--version'], { timeoutMs: 15_000 });
    if (version.code !== 0) {
      throw new SessionError(
        'CLI_NOT_FOUND',
        'The Claude Code executable was found but did not run.',
        `${cli.executable} --version → exit ${version.code}\n${version.stderr}`,
      );
    }

    const agents = await this.run(buildAgentsArgs(), { timeoutMs: 20_000 });
    let agentsJson = false;
    if (agents.code === 0) {
      try {
        parseAgentRows(agents.stdout);
        agentsJson = true;
      } catch (error) {
        this.log.warn(`agents --json did not parse: ${describe(error)}`);
      }
    }
    if (!agentsJson) {
      throw new SessionError(
        'AGENT_VIEW_DISABLED',
        'This Claude Code build does not provide the background-agent list (claude agents --json).',
        `exit ${agents.code}\n${agents.stderr || agents.stdout}`.trim(),
      );
    }

    this.capabilities = {
      version: version.stdout.trim().split(/\r?\n/)[0] ?? '',
      agentsJson,
      executable: cli.executable,
      prefixArgs: cli.prefixArgs,
      found: cli.found,
      source: cli.source,
    };
    this.log.info(`claude ${this.capabilities.version} (${cli.source})`);
    return this.capabilities;
  }

  /** Everything the attach terminal needs; the terminal itself is created by AttachmentManager. */
  async attachCommand(jobId: string): Promise<{ executable: string; args: string[] }> {
    const cli = await this.resolved();
    return { executable: cli.executable, args: [...cli.prefixArgs, ...buildAttachArgs(jobId)] };
  }

  async agents(options: { timeoutMs?: number } = {}): Promise<AgentRow[]> {
    const result = await this.run(buildAgentsArgs(), { timeoutMs: options.timeoutMs ?? 20_000 });
    if (result.code !== 0) {
      throw new SessionError(
        'POLL_FAILED',
        'Could not read background agents from Claude Code.',
        `exit ${result.code}\n${result.stderr || result.stdout}`.trim(),
      );
    }
    return parseAgentRows(result.stdout);
  }

  /**
   * Create a background job. Returns the pre-spawn timestamp because identity is *discovered*: `--bg`
   * ignores `--session-id`, so the caller resolves the new row by (kind, cwd, name, startedAt) after
   * this returns (R-222).
   */
  async dispatch(name: string, cwd: string, defaults: DispatchDefaults): Promise<DispatchOutcome> {
    const cli = await this.resolved();
    const args = [...cli.prefixArgs, ...buildDispatchArgs(name, defaults)];
    const dispatchTime = Date.now();
    const result = await this.run(args, { cwd, timeoutMs: 60_000, alreadyPrefixed: true });
    return {
      dispatchTime,
      name,
      cwd,
      commandLine: renderCommand(cli.found, buildDispatchArgs(name, defaults)),
      result,
    };
  }

  /**
   * The command line {@link dispatch} will run for these inputs, rendered the same way — so the
   * placeholder previews the real name and flags, not a template (R-118).
   */
  async dispatchCommandLine(name: string, defaults: DispatchDefaults): Promise<string> {
    const cli = await this.resolved();
    return renderCommand(cli.found, buildDispatchArgs(name, defaults));
  }

  stop(jobId: string): Promise<RunResult> {
    return this.run(buildStopArgs(jobId));
  }

  remove(jobId: string): Promise<RunResult> {
    return this.run(buildRemoveArgs(jobId));
  }

  respawn(jobId: string): Promise<RunResult> {
    return this.run(buildRespawnArgs(jobId));
  }

  /** ~800 ms per call — a user-initiated peek only, never a polling source (R-402). */
  logs(jobId: string): Promise<RunResult> {
    return this.run(buildLogsArgs(jobId), { timeoutMs: 20_000 });
  }

  daemonStatus(): Promise<RunResult> {
    return this.run(buildDaemonStatusArgs());
  }

  doctor(): Promise<RunResult> {
    return this.run(buildDoctorArgs(), { timeoutMs: 60_000 });
  }

  /** The single spawn point. `shell` is never set; `args` is never a string. */
  async run(
    args: readonly string[],
    options: { cwd?: string; timeoutMs?: number; alreadyPrefixed?: boolean } = {},
  ): Promise<RunResult> {
    const cli = await this.resolved();
    const argv = options.alreadyPrefixed ? [...args] : [...cli.prefixArgs, ...args];
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const started = Date.now();

    return await new Promise<RunResult>((resolve, reject) => {
      const child = spawn(cli.executable, argv, {
        cwd: options.cwd,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      let settled = false;
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.on('data', (chunk: string) => {
        stderr += chunk;
      });

      const timer = setTimeout(() => {
        if (!settled) {
          child.kill();
        }
      }, timeoutMs);

      child.on('error', (error) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.log.error(`spawn failed: ${cli.executable}`, error);
        reject(
          new SessionError(
            'CLI_NOT_FOUND',
            'Could not run the Claude Code executable.',
            `${cli.executable} ${argv.join(' ')}\n${describe(error)}`,
          ),
        );
      });

      child.on('close', (code, signal) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        const result: RunResult = { code, signal, stdout, stderr, durationMs: Date.now() - started };
        this.log.invocation({
          executable: cli.executable,
          args: argv,
          cwd: options.cwd,
          code,
          signal,
          durationMs: result.durationMs,
          stdout,
          stderr,
        });
        resolve(result);
      });
    });
  }
}
