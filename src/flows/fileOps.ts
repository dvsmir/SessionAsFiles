/**
 * File operations on `.session` files (R-140…R-143). These are the paths where the file and the job can
 * drift apart, because the file system is not the authority over either one:
 *
 *  - **Rename / move** (R-140): the id travels with the file, the job does not move. The mismatch is
 *    detected by comparing the *row's own* `cwd` against the file's freshly resolved cwd — no stored
 *    copy of the original path exists anywhere, by design.
 *  - **Delete** (R-142): deleting a file must never silently stop a job. Deleting from the Explorer
 *    reaches this class rather than `Session: Delete Session`, so the `stopOnDelete` policy has to be
 *    applied in both places.
 *  - **Reconciliation** (R-143): `onDidRenameFiles`/`onDidDeleteFiles` fire for user gestures and
 *    workspace edits only — not for changes on disk, and not for the `workspace.fs` API. The registry's
 *    watcher plus its startup scan keep the *model* correct in every case; this class adds only the
 *    *choice*, so a file removed behind VS Code's back (`git clean`, another editor) leaves the job
 *    running without asking. That is the fail-safe direction: the one thing R-142 forbids is stopping a
 *    job nobody asked to stop.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

import { config } from '../config';
import { findRowById, isPathInside, samePath, type AgentRow } from '../core/rows';
import type { ClaudeCli } from '../claude/cli';
import { describe, type Logger } from '../log';
import type { AttachmentManager } from '../attach/attachmentManager';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import type { StatusPoller } from '../poll/statusPoller';
import type { Dispatcher } from './dispatch';
import { reportError } from '../ui/notify';

type Remembered = { id: string; label: string; uri: vscode.Uri };

/**
 * Deletes this extension performed itself. `Session: Delete Session` has already applied the
 * `stopOnDelete` policy before it removes the file, so the same question must not be asked again.
 * Today it cannot be: `workspace.fs.delete` does not raise `onDidDeleteFiles` (that event covers user
 * gestures and workspace edits), so nothing arrives here at all. This claim exists so that stays true
 * if the command ever switches to a `WorkspaceEdit` — the failure mode being guarded against is a
 * second, contradictory prompt about a job the user has already decided about. A time-to-live keeps a
 * claim whose delete never happened from muting a real one later.
 */
const expectedDeletes = new Map<string, number>();
const EXPECTED_DELETE_TTL_MS = 60_000;

/** States that are an ending: there is nothing left to stop, so nothing to ask about. */
const ENDED_STATES = new Set(['stopped', 'failed', 'done']);

export function expectDelete(uri: vscode.Uri, now = Date.now()): void {
  prune(now);
  expectedDeletes.set(uri.toString(), now);
}

function claimExpectedDelete(uri: vscode.Uri, now = Date.now()): boolean {
  prune(now);
  return expectedDeletes.delete(uri.toString());
}

function prune(now: number): void {
  for (const [key, at] of [...expectedDeletes]) {
    if (now - at > EXPECTED_DELETE_TTL_MS) {
      expectedDeletes.delete(key);
    }
  }
}

export class FileOperations implements vscode.Disposable {
  /**
   * The binding as it was just before a delete. A deleted file cannot be read, and the registry has
   * usually already forgotten it by the time `onDidDeleteFiles` runs, so the choice offered by R-142
   * needs this snapshot to exist at all.
   */
  private readonly remembered = new Map<string, Remembered>();
  /** `<file key>|<row cwd>` pairs already settled, so the warning is asked once and never re-asked. */
  private readonly homeChecked = new Set<string>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly log: Logger,
    private readonly cli: ClaudeCli,
    private readonly registry: SessionRegistry,
    private readonly attachments: AttachmentManager,
    private readonly dispatcher: Dispatcher,
    private readonly poller: StatusPoller,
  ) {}

  start(): void {
    this.disposables.push(
      vscode.workspace.onDidRenameFiles((event) => void this.handleRenamed(event)),
      vscode.workspace.onDidDeleteFiles((event) => void this.handleDeleted(event)),
      this.registry.onDidChange(() => this.observe()),
    );
    this.observe();
  }

  private observe(): void {
    for (const entry of this.registry.all()) {
      if (entry.id) {
        this.remembered.set(entry.key, { id: entry.id, label: entry.label, uri: entry.uri });
      } else {
        this.remembered.delete(entry.key);
      }
      void this.checkHome(entry);
    }
  }

  /**
   * R-140. A job cannot be re-homed — no CLI surface exists — so the honest response is to say where it
   * is actually running and let the user decide. Warned once per file *and* per job cwd, so switching
   * `cwdStrategy` or moving the file back does not re-nag.
   */
  private async checkHome(entry: SessionEntry): Promise<void> {
    const rowCwd = entry.row?.cwd;
    if (!entry.id || !rowCwd || samePath(rowCwd, entry.cwd)) {
      return;
    }
    const key = `${entry.key}|${rowCwd.toLowerCase()}`;
    if (this.homeChecked.has(key)) {
      return;
    }
    // Claimed before the await: this runs fire-and-forget on every registry change, and two events in
    // flight at once must not stack two identical warnings.
    this.homeChecked.add(key);
    // Windows hands out 8.3 short paths (`DMITRI~1.SMI`) and junctions freely; a textual difference is
    // not yet a moved file. `realpath` is the cheapest way to settle it, and it only runs on a mismatch.
    if (await this.sameRealPath(rowCwd, entry.cwd)) {
      return;
    }
    this.log.info(`${entry.label}: file is in ${entry.cwd}, job ${entry.id} runs in ${rowCwd}`);

    const keep = vscode.l10n.t('Keep it there');
    const recreate = vscode.l10n.t('Recreate here');
    const choice = await vscode.window.showWarningMessage(
      vscode.l10n.t(
        'Session "{0}" is running in {1}, not next to the file. Claude Code cannot move a running session.',
        entry.label,
        rowCwd,
      ),
      keep,
      recreate,
    );
    if (choice !== recreate) {
      return;
    }

    const current = await this.registry.refresh(entry.uri);
    if (!current) {
      return;
    }
    const orphaned = current.id;
    try {
      const id = await this.dispatcher.redispatch(current);
      // The old job keeps working — nothing here stops other people's work implicitly (R-142's spirit).
      this.log.warn(`${current.label} rebound to new session ${id}; ${orphaned ?? 'the old session'} is now unowned`);
      this.poller.trigger('recreate-after-move');
    } catch (error) {
      await reportError(this.log, error, 'sessionFiles.recreateAfterMove');
    }
  }

  private async sameRealPath(a: string, b: string): Promise<boolean> {
    try {
      const [left, right] = await Promise.all([fs.realpath(a), fs.realpath(b)]);
      return samePath(left, right);
    } catch {
      // One of them no longer exists: fall back to the textual comparison already made.
      return false;
    }
  }

  /**
   * R-140. The file moved; its id moved with it because the id lives *in* the file. All that is needed
   * here is to keep the extension's own bookkeeping pointing at the new path — including a folder
   * rename, which reports the folder and not the files inside it.
   */
  private async handleRenamed(event: vscode.FileRenameEvent): Promise<void> {
    let touched = false;
    for (const { oldUri, newUri } of event.files) {
      if (isSessionFile(oldUri)) {
        this.attachments.relocate(oldUri, newUri);
        this.registry.forget(oldUri);
        this.remembered.delete(oldUri.toString());
        await this.registry.refresh(newUri);
        touched = true;
        continue;
      }
      // A folder moved: VS Code reports the folder, not the files in it, so every session file
      // underneath has to be re-based by hand.
      for (const attachment of this.attachments.attachments()) {
        if (isPathInside(oldUri.fsPath, attachment.fileUri.fsPath)) {
          this.attachments.relocate(attachment.fileUri, this.rebase(oldUri, newUri, attachment.fileUri));
          touched = true;
        }
      }
      for (const [key, remembered] of [...this.remembered]) {
        if (!isPathInside(oldUri.fsPath, remembered.uri.fsPath)) {
          continue;
        }
        const moved = this.rebase(oldUri, newUri, remembered.uri);
        this.remembered.delete(key);
        this.remembered.set(moved.toString(), { ...remembered, uri: moved });
        this.registry.forget(remembered.uri);
        touched = true;
      }
    }
    if (touched) {
      await this.registry.discover();
    }
  }

  /** `oldFolder/a/b.session` → `newFolder/a/b.session`. */
  private rebase(oldFolder: vscode.Uri, newFolder: vscode.Uri, file: vscode.Uri): vscode.Uri {
    return vscode.Uri.file(path.join(newFolder.fsPath, path.relative(oldFolder.fsPath, file.fsPath)));
  }

  /** R-142. The Explorer's delete is still a delete: the job outlives it unless the user says otherwise. */
  private async handleDeleted(event: vscode.FileDeleteEvent): Promise<void> {
    const gone: Remembered[] = [];
    for (const uri of event.files) {
      if (isSessionFile(uri)) {
        const remembered = this.remembered.get(uri.toString());
        if (remembered && !claimExpectedDelete(uri)) {
          gone.push(remembered);
        }
        this.remembered.delete(uri.toString());
        this.registry.forget(uri);
        continue;
      }
      // A folder was deleted: every session file it contained went with it.
      for (const key of [...this.remembered.keys()]) {
        const remembered = this.remembered.get(key);
        if (remembered && isPathInside(uri.fsPath, remembered.uri.fsPath)) {
          gone.push(remembered);
          this.remembered.delete(key);
          this.registry.forget(remembered.uri);
        }
      }
    }

    if (gone.length === 0) {
      return;
    }

    const decisions = gone.map((session) => ({ session, policy: config.stopOnDelete(session.uri) }));
    for (const { session, policy } of decisions) {
      if (policy === 'keep') {
        this.log.info(`deleted ${session.uri.fsPath}; session ${session.id} keeps running (stopOnDelete=keep)`);
      }
    }

    const pending = decisions.filter(
      (decision): decision is { session: Remembered; policy: 'ask' | 'stop' } => decision.policy !== 'keep',
    );
    // One listing for the whole batch — a deleted folder can take a dozen sessions with it — and a
    // *fresh* one: the last poll may be minutes old, or may never have happened (polling pauses with
    // the window unfocused), and "no row, so nothing to stop" would then be a guess dressed as a fact.
    const rows = pending.length > 0 ? await this.freshRows(pending.map(({ session }) => session.id)) : undefined;
    for (const { session, policy } of pending) {
      await this.decideStop(session, policy, rows);
    }
    this.poller.trigger('file-deleted');
  }

  private async freshRows(ids: readonly string[]): Promise<readonly AgentRow[] | undefined> {
    try {
      return await this.cli.listingFor(ids);
    } catch (error) {
      this.log.warn(`could not list sessions after a delete: ${describe(error)}`);
      return undefined;
    }
  }

  private async decideStop(
    session: Remembered,
    policy: 'ask' | 'stop',
    rows: readonly AgentRow[] | undefined,
  ): Promise<void> {
    if (rows) {
      const row = findRowById(rows, session.id);
      if (!row || ENDED_STATES.has(row.state ?? '')) {
        this.log.debug(`deleted ${session.uri.fsPath}; session ${session.id} had already ended`);
        return;
      }
    } else if (policy === 'ask') {
      // A question that cannot be phrased truthfully is not asked: without a listing there is no
      // knowing whether the session is still running (R-502). `stop` is a standing instruction and is
      // still carried out below.
      this.log.warn(`deleted ${session.uri.fsPath}; cannot tell whether session ${session.id} is running`);
      return;
    }

    if (policy === 'ask') {
      const stop = vscode.l10n.t('Stop session');
      const choice = await vscode.window.showWarningMessage(
        vscode.l10n.t(
          'Deleted "{0}", but its session {1} is still running. Without the file there is no handle to it.',
          session.label,
          session.id,
        ),
        vscode.l10n.t('Keep it running'),
        stop,
      );
      if (choice !== stop) {
        return;
      }
    }

    try {
      await this.attachments.detach(session.id).catch(() => undefined);
      const result = await this.cli.stop(session.id);
      if (result.code !== 0) {
        this.log.warn(`stop ${session.id} after delete exited ${result.code}: ${result.stderr.trim()}`);
        return;
      }
      this.log.info(`stopped session ${session.id} after its file was deleted`);
      this.poller.trigger('stop-after-delete');
    } catch (error) {
      await reportError(this.log, error, 'sessionFiles.stopAfterDelete');
    }
  }

  dispose(): void {
    for (const disposable of this.disposables.reverse()) {
      disposable.dispose();
    }
  }
}

function isSessionFile(uri: vscode.Uri): boolean {
  return uri.fsPath.toLowerCase().endsWith('.session');
}
