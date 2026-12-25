/**
 * Creating a job and binding a file to it (R-110…R-114, R-222).
 *
 * The subtle part is that identity is **discovered, not chosen**: `--bg` ignores `--session-id`, and
 * the command prints nothing the extension can rely on, so the new job's id is found afterwards by
 * matching (kind, cwd, name, startedAt ≥ dispatch time) against the agent listing. Two consequences
 * that are easy to get wrong:
 *
 *  - `--bg` exits 0 even when the job never starts. A zero exit proves nothing; the resolved row is
 *    the only evidence, and its absence is `DISPATCH_FAILED` (S-10). A *non-zero* exit is the rarer
 *    foreground refusal — Claude Code's folder trust above all — and is reported with the CLI's own
 *    words (`FOLDER_NOT_TRUSTED`, issue #1).
 *  - `startedAt` is a *number*, and it mutates once shortly after the row appears. A `>=` filter
 *    tolerates that; anything that caches or diffs it does not.
 *
 * Dispatch is idempotent per file: a second request while one is in flight joins the first, so a
 * double-click cannot produce two jobs for one file (R-113).
 */

import * as vscode from 'vscode';

import { ELEVATED_PERMISSION_MODES, type DispatchDefaults } from '../core/argv';
import { classifyDispatchExit } from '../core/dispatchFailure';
import { findDispatchedRow, type AgentRow } from '../core/rows';
import { toGuestPath, type SandboxInfo } from '../core/sandbox';
import { sanitiseJobName } from '../core/names';
import { config } from '../config';
import { SessionError } from '../errors';
import type { ClaudeCli, DispatchOutcome, SandboxTarget } from '../claude/cli';
import type { Sandboxes } from '../claude/sandboxes';
import { redactText, type Logger } from '../log';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import { assertCwdAllowed } from '../model/cwd';
import type { SessionFileStore } from '../store/sessionFileStore';

/** R-114: the resolution window. Measured dispatch→row latency is ~1 s; 60 s is pure headroom. */
const RESOLVE_TIMEOUT_MS = 60_000;
const RESOLVE_FIRST_DELAY_MS = 400;
const RESOLVE_INTERVAL_MS = 700;

export class Dispatcher {
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(
    private readonly log: Logger,
    private readonly cli: ClaudeCli,
    private readonly store: SessionFileStore,
    private readonly registry: SessionRegistry,
    private readonly context: vscode.ExtensionContext,
    private readonly sandboxes: Sandboxes,
  ) {}

  /** The job id for this file, creating and binding a job if the file is still unbound. */
  async ensureBound(entry: SessionEntry, token?: vscode.CancellationToken): Promise<string> {
    if (entry.id) {
      return entry.id;
    }
    if (entry.parsed.kind === 'unparseable') {
      throw new SessionError(
        'FILE_UNPARSEABLE',
        `${vscode.workspace.asRelativePath(entry.uri)} does not start with a job id: ${entry.parsed.reason}.`,
      );
    }

    const running = this.inFlight.get(entry.key);
    if (running) {
      this.log.debug(`joining in-flight dispatch for ${entry.uri.fsPath}`);
      return running;
    }

    return this.startDispatch(entry, token);
  }

  /**
   * Create a *new* job for a file that already holds an id — the recovery path for a dangling binding
   * (R-151). Never automatic: the old id is overwritten only because the user asked for it.
   */
  async redispatch(entry: SessionEntry, token?: vscode.CancellationToken): Promise<string> {
    const running = this.inFlight.get(entry.key);
    if (running) {
      return running;
    }
    return this.startDispatch(entry, token);
  }

  /** The exact command a dispatch for this file would run: its real name and flags (R-118). */
  async commandLineFor(entry: SessionEntry): Promise<string> {
    const plan = await this.planFor(entry);
    return await this.cli.dispatchCommandLine(sanitiseJobName(entry.label), plan.defaults, plan.sandbox);
  }

  /**
   * Flags and place. In a sandbox every folder has to be named by its path in there, and one that is not
   * shared with it cannot be used: the working directory is then an error, an extra directory is left out.
   */
  private async planFor(entry: SessionEntry): Promise<{
    defaults: DispatchDefaults;
    sandbox?: SandboxTarget;
    info?: SandboxInfo;
  }> {
    const defaults = config.defaults(entry.uri);
    if (entry.sandbox === undefined) {
      return { defaults };
    }
    const info = await this.sandboxes.require(entry.sandbox);
    const cwd = toGuestPath(info.mounts, entry.cwd);
    if (cwd === undefined) {
      throw new SessionError(
        'CWD_INVALID',
        `${entry.cwd} is not shared with the Docker sandbox "${info.name}".`,
        `mounts: ${info.mounts.map((mount) => mount.host).join(', ')}`,
      );
    }
    const addDirs = (defaults.addDirs ?? []).flatMap((dir) => {
      const guest = toGuestPath(info.mounts, dir);
      if (guest === undefined) {
        this.log.warn(`${dir} is not shared with sandbox ${info.name}: starting without --add-dir for it`);
      }
      return guest === undefined ? [] : [guest];
    });
    return { defaults: { ...defaults, addDirs }, sandbox: { name: info.name, cwd }, info };
  }

  private startDispatch(entry: SessionEntry, token?: vscode.CancellationToken): Promise<string> {
    const promise = this.dispatchAndBind(entry, token).finally(() => this.inFlight.delete(entry.key));
    this.inFlight.set(entry.key, promise);
    return promise;
  }

  private async dispatchAndBind(entry: SessionEntry, token?: vscode.CancellationToken): Promise<string> {
    const cwd = entry.cwd;
    assertCwdAllowed(cwd, entry.uri);

    const { defaults, sandbox, info } = await this.planFor(entry);
    await this.confirmElevatedMode(defaults.permissionMode);

    const name = sanitiseJobName(entry.label);
    // The clock in a sandbox is not this machine's, so `startedAt` cannot be compared with the dispatch
    // time. What was not there before the dispatch is what it created.
    const before = new Set(info ? (await this.sandboxes.rows(info)).map((row) => row.id) : []);
    const outcome = await this.cli.dispatch(name, cwd, defaults, sandbox);
    if (outcome.result.code !== 0) {
      throw exitFailure(outcome, sandbox !== undefined);
    }

    const row = await this.resolveRow(
      info
        ? async () => (await this.sandboxes.rows(info)).filter((candidate) => !before.has(candidate.id))
        : () => this.cli.agents({ timeoutMs: 15_000 }),
      { name, cwd, dispatchTime: info ? 0 : outcome.dispatchTime },
      sandbox === undefined,
      token,
    );
    if (row.state === 'failed') {
      throw new SessionError(
        'DISPATCH_FAILED',
        'The background session failed immediately after starting.',
        `job ${row.id}\n${outcome.commandLine}`,
        { commandLine: outcome.commandLine, ...(sandbox ? {} : { remedy: { kind: 'jobLogs', cwd, jobId: row.id } }) },
      );
    }

    await this.store.bind(entry.uri, row.id);
    await this.registry.refresh(entry.uri);
    this.log.info(`dispatched "${name}" in ${cwd} → job ${row.id}`);
    return row.id;
  }

  /** R-222. Newest matching row wins; the poll is the only way to learn the id. */
  private async resolveRow(
    list: () => Promise<AgentRow[]>,
    criteria: { name: string; cwd: string; dispatchTime: number },
    onHost: boolean,
    token?: vscode.CancellationToken,
  ): Promise<{ id: string; state?: string }> {
    const deadline = Date.now() + RESOLVE_TIMEOUT_MS;
    let delay = RESOLVE_FIRST_DELAY_MS;

    while (Date.now() < deadline) {
      if (token?.isCancellationRequested) {
        throw new SessionError('CANCELLED', 'Cancelled while identifying the new session.');
      }
      await sleep(delay);
      delay = RESOLVE_INTERVAL_MS;

      let rows;
      try {
        rows = await list();
      } catch (error) {
        // A single failed listing is not a failed dispatch: keep trying until the deadline.
        this.log.debug(`listing failed while resolving a new job: ${String(error)}`);
        continue;
      }

      const row = findDispatchedRow(rows, criteria);
      if (row) {
        return row;
      }
    }

    throw new SessionError(
      'RESOLVE_TIMEOUT',
      'The session started but could not be identified, so nothing was written to the file.',
      `name=${criteria.name} cwd=${criteria.cwd} dispatchTime=${criteria.dispatchTime}`,
      onHost ? { remedy: { kind: 'agentView', cwd: criteria.cwd } } : {},
    );
  }

  /** R-622. An elevated permission default is a real decision; ask once, then remember. */
  private async confirmElevatedMode(mode: string | null | undefined): Promise<void> {
    if (!mode || !ELEVATED_PERMISSION_MODES.includes(mode)) {
      return;
    }
    const key = `sessionFiles.acknowledgedPermissionMode.${mode}`;
    if (this.context.globalState.get<boolean>(key)) {
      return;
    }
    const proceed = await vscode.window.showWarningMessage(
      vscode.l10n.t(
        'New sessions will start with permission mode "{0}", which lets the agent act with fewer prompts. Continue?',
        mode,
      ),
      { modal: true },
      vscode.l10n.t('Use this mode'),
    );
    if (!proceed) {
      throw new SessionError('ELEVATED_DEFAULTS', 'Cancelled: sessionFiles.defaults.permissionMode was not confirmed.');
    }
    await this.context.globalState.update(key, true);
  }
}

/**
 * A non-zero exit from `--bg` is a definite failure from a foreground check (see dispatchFailure.ts).
 * The CLI's own sentence travels with the error so the placeholder can show it, instead of leaving
 * the reason in the output channel only (issue #1).
 */
function exitFailure(outcome: DispatchOutcome, sandboxed: boolean): SessionError {
  const failure = classifyDispatchExit(outcome.result);
  const detail = `${outcome.commandLine}\nexit ${outcome.result.code}\n${outcome.result.stderr || outcome.result.stdout}`.trim();
  const context = { commandLine: outcome.commandLine, output: redactText(failure.output) };

  // The fixes run on this machine, so they are no help for a session in a sandbox.
  if (failure.kind === 'folderNotTrusted' && !sandboxed) {
    return new SessionError(
      'FOLDER_NOT_TRUSTED',
      vscode.l10n.t('Claude Code does not trust {0} yet.', outcome.cwd),
      detail,
      { ...context, remedy: { kind: 'trustFolder', cwd: outcome.cwd } },
    );
  }
  return new SessionError('DISPATCH_FAILED', 'Claude Code could not start a background session.', detail, context);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
