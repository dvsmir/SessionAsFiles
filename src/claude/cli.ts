/**
 * Every call to Claude Code. Everything here is argv-only against a native executable with
 * `shell: false` (R-610) — see resolve.ts for why that is not negotiable on Windows.
 *
 * A session is named by its reference (core/sandbox). For `<sandbox>/<id>` the same command runs in that
 * Docker sandbox, through `sandboxes.ts`; callers never have to tell the two apart.
 *
 * Two measured facts shape the API:
 *  - `agents --json --all` costs ~430 ms of which ~693 ms is process startup, so there is exactly one
 *    listing call and every row question is answered from its result. Per-row subprocesses are
 *    forbidden (R-803).
 *  - `--bg` exits 0 even when the job fails to start, because that failure happens in the detached
 *    worker. Dispatch therefore returns a timestamp to resolve against, not a success flag (R-222,
 *    S-10). The exception is a check that runs in the foreground before the hand-off — Claude Code's
 *    folder trust exits 1 — so a non-zero exit is a definite failure and a zero one proves nothing.
 */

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
import { splitRef } from '../core/sandbox';
import { describe, type Logger } from '../log';
import { invalidateResolveCache, resolveClaude, type ResolvedCli } from './resolve';
import type { Sandboxes } from './sandboxes';
import { runProcess, type RunResult } from './spawn';

export type Capabilities = {
  version: string;
  /** `agents --json` produced a parseable array. Without it there is no status at all (R-710). */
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

/** Where a new session goes when not on the host: the sandbox, and the folder's path inside it. */
export type SandboxTarget = { name: string; cwd: string };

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
    private readonly sandboxes: Sandboxes,
  ) {}

  /** Called when settings change: the next call re-resolves from scratch. */
  reset(): void {
    this.resolvedPromise = undefined;
    this.capabilities = undefined;
    this.sandboxes.reset();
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
   * The capability probe (cli-contract §9). Positive checks only — the root command silently accepts unknown flags and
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
  async attachCommand(ref: string): Promise<{ executable: string; args: string[] }> {
    const { sandbox, jobId } = splitRef(ref);
    if (sandbox !== undefined) {
      // Checked first: a terminal would only flash the error and close.
      await this.sandboxes.require(sandbox);
      return await this.sandboxes.command(sandbox, ['claude', ...buildAttachArgs(jobId)], { tty: true });
    }
    const cli = await this.resolved();
    return { executable: cli.executable, args: [...cli.prefixArgs, ...buildAttachArgs(jobId)] };
  }

  /** The sessions on the host. Those in sandboxes come from {@link Sandboxes}. */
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
   * A fresh listing that covers these sessions, wherever they are. A stopped sandbox is not started for
   * it: nothing runs in there, so its sessions are absent.
   */
  async listingFor(refs: readonly string[]): Promise<AgentRow[]> {
    const places = new Set(refs.map((ref) => splitRef(ref).sandbox));
    const names = [...places].filter((name) => name !== undefined);
    const infos = names.length > 0 ? await this.sandboxes.list() : [];
    const listings = await Promise.all([
      places.has(undefined) ? this.agents() : [],
      ...infos.filter((info) => info.running && names.includes(info.name)).map((info) => this.sandboxes.rows(info)),
    ]);
    return listings.flat();
  }

  /**
   * Create a background job. Returns the pre-spawn timestamp because identity is *discovered*: `--bg`
   * ignores `--session-id`, so the caller resolves the new row by (kind, cwd, name, startedAt) after
   * this returns (R-222).
   */
  async dispatch(
    name: string,
    cwd: string,
    defaults: DispatchDefaults,
    sandbox?: SandboxTarget,
  ): Promise<DispatchOutcome> {
    const args = buildDispatchArgs(name, defaults);
    const commandLine = await this.dispatchCommandLine(name, defaults, sandbox);
    const dispatchTime = Date.now();
    const result = sandbox
      ? await this.sandboxes.claude(sandbox.name, args, { cwd: sandbox.cwd })
      : await this.run(args, { cwd, timeoutMs: 60_000 });
    return { dispatchTime, name, cwd, commandLine, result };
  }

  /**
   * The command line {@link dispatch} will run for these inputs, rendered the same way — so the
   * placeholder previews the real name and flags, not a template (R-118).
   */
  async dispatchCommandLine(name: string, defaults: DispatchDefaults, sandbox?: SandboxTarget): Promise<string> {
    const args = buildDispatchArgs(name, defaults);
    if (sandbox) {
      const command = await this.sandboxes.command(sandbox.name, ['claude', ...args], { cwd: sandbox.cwd });
      return renderCommand(command.executable, command.args);
    }
    return renderCommand((await this.resolved()).found, args);
  }

  stop(ref: string): Promise<RunResult> {
    return this.onJob(ref, buildStopArgs);
  }

  remove(ref: string): Promise<RunResult> {
    return this.onJob(ref, buildRemoveArgs);
  }

  respawn(ref: string): Promise<RunResult> {
    return this.onJob(ref, buildRespawnArgs);
  }

  /** ~800 ms per call — a user-initiated peek only, never a polling source (R-402). */
  logs(ref: string): Promise<RunResult> {
    return this.onJob(ref, buildLogsArgs, 20_000);
  }

  private onJob(ref: string, build: (jobId: string) => string[], timeoutMs = DEFAULT_TIMEOUT_MS): Promise<RunResult> {
    const { sandbox, jobId } = splitRef(ref);
    const args = build(jobId);
    return sandbox === undefined ? this.run(args, { timeoutMs }) : this.sandboxes.claude(sandbox, args, { timeoutMs });
  }

  daemonStatus(): Promise<RunResult> {
    return this.run(buildDaemonStatusArgs());
  }

  doctor(): Promise<RunResult> {
    return this.run(buildDoctorArgs(), { timeoutMs: 60_000 });
  }

  /** Every call on the host. `args` is never a string. */
  async run(
    args: readonly string[],
    options: { cwd?: string; timeoutMs?: number } = {},
  ): Promise<RunResult> {
    const cli = await this.resolved();
    const argv = [...cli.prefixArgs, ...args];
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      return await runProcess(this.log, cli.executable, argv, { cwd: options.cwd, timeoutMs });
    } catch (error) {
      throw new SessionError('CLI_NOT_FOUND', 'Could not run the Claude Code executable.', describe(error));
    }
  }
}
