/**
 * Creating a job and binding a file to it (R-110…R-114, R-222).
 *
 * The subtle part is that identity is **discovered, not chosen**: `--bg` ignores `--session-id`, and
 * the command prints nothing the extension can rely on, so the new job's id is found afterwards by
 * matching (kind, cwd, name, startedAt ≥ dispatch time) against the agent listing. Two consequences
 * that are easy to get wrong:
 *
 *  - `--bg` **always exits 0**, even when the job never starts. A zero exit proves nothing; the
 *    resolved row is the only evidence, and its absence is `DISPATCH_FAILED` (S-10).
 *  - `startedAt` is a *number*, and it mutates once shortly after the row appears. A `>=` filter
 *    tolerates that; anything that caches or diffs it does not.
 *
 * Dispatch is idempotent per file: a second request while one is in flight joins the first, so a
 * double-click cannot produce two jobs for one file (R-113).
 */

import * as vscode from 'vscode';

import { ELEVATED_PERMISSION_MODES } from '../core/argv';
import { findDispatchedRow } from '../core/rows';
import { sanitiseJobName } from '../core/names';
import { config } from '../config';
import { SessionError } from '../errors';
import type { ClaudeCli } from '../claude/cli';
import type { Logger } from '../log';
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

  private startDispatch(entry: SessionEntry, token?: vscode.CancellationToken): Promise<string> {
    const promise = this.dispatchAndBind(entry, token).finally(() => this.inFlight.delete(entry.key));
    this.inFlight.set(entry.key, promise);
    return promise;
  }

  private async dispatchAndBind(entry: SessionEntry, token?: vscode.CancellationToken): Promise<string> {
    const cwd = entry.cwd;
    assertCwdAllowed(cwd, entry.uri);

    const defaults = config.defaults(entry.uri);
    await this.confirmElevatedMode(defaults.permissionMode);

    const name = sanitiseJobName(entry.label);
    const outcome = await this.cli.dispatch(name, cwd, defaults);
    if (outcome.result.code !== 0) {
      throw new SessionError(
        'DISPATCH_FAILED',
        'Claude Code could not start a background session.',
        `${outcome.commandLine}\nexit ${outcome.result.code}\n${outcome.result.stderr || outcome.result.stdout}`.trim(),
      );
    }

    const row = await this.resolveRow(outcome.name, cwd, outcome.dispatchTime, token);
    if (row.state === 'failed') {
      throw new SessionError(
        'DISPATCH_FAILED',
        'The background session failed immediately after starting.',
        `job ${row.id}\n${outcome.commandLine}`,
      );
    }

    await this.store.bind(entry.uri, row.id);
    await this.registry.refresh(entry.uri);
    this.log.info(`dispatched "${name}" in ${cwd} → job ${row.id}`);
    return row.id;
  }

  /** R-222. Newest matching row wins; the poll is the only way to learn the id. */
  private async resolveRow(
    name: string,
    cwd: string,
    dispatchTime: number,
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
        rows = await this.cli.agents({ timeoutMs: 15_000 });
      } catch (error) {
        // A single failed listing is not a failed dispatch: keep trying until the deadline.
        this.log.debug(`listing failed while resolving a new job: ${String(error)}`);
        continue;
      }

      const row = findDispatchedRow(rows, { cwd, name, dispatchTime });
      if (row) {
        return row;
      }
    }

    throw new SessionError(
      'RESOLVE_TIMEOUT',
      'The session started but could not be identified, so nothing was written to the file.',
      `name=${name} cwd=${cwd} dispatchTime=${dispatchTime}`,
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
