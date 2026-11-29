/**
 * Session lifecycle: create the file, stop, restart, delete, peek at logs, recover a dangling
 * binding (M1 step 9–10, R-140…R-153).
 *
 * The rule that shapes all of it: the file and the job are separate things with separate lifetimes
 * (R-142, R-143). Deleting the file does not stop the job unless the user says so; stopping the job
 * does not delete the file; and a binding that points at a job the supervisor has forgotten is a
 * question for the user, never something to silently "repair" (R-151).
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { config } from '../config';
import { SessionError } from '../errors';
import { sanitiseJobName } from '../core/names';
import { findRowById, type AgentRow } from '../core/rows';
import type { ClaudeCli } from '../claude/cli';
import { describe, type Logger } from '../log';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import type { Tier2 } from '../model/tier2';
import type { SessionFileStore } from '../store/sessionFileStore';
import type { AttachmentManager } from '../attach/attachmentManager';
import { SessionEditorProvider } from '../editor/sessionEditorProvider';
import { confirmDestructive, withProgress } from '../ui/notify';
import { stateLabel } from '../ui/decorations';
import { offerGitExclude } from './gitExclude';
import { expectDelete } from './fileOps';
import type { Dispatcher } from './dispatch';

export class Lifecycle {
  constructor(
    private readonly log: Logger,
    private readonly cli: ClaudeCli,
    private readonly store: SessionFileStore,
    private readonly registry: SessionRegistry,
    private readonly attachments: AttachmentManager,
    private readonly dispatcher: Dispatcher,
    private readonly tier2: Tier2,
    private readonly context: vscode.ExtensionContext,
  ) {}

  /** R-100/R-101. Create the file and open it; the session itself starts when the editor opens. */
  async createFile(folder: vscode.Uri, suggested?: string): Promise<vscode.Uri | undefined> {
    const name = await vscode.window.showInputBox({
      title: vscode.l10n.t('New session'),
      prompt: vscode.l10n.t('Name for the session file — it becomes the session name'),
      value: suggested ?? this.suggestName(folder),
      valueSelection: undefined,
      validateInput: (value) => {
        const trimmed = value.trim().replace(/\.session$/i, '');
        if (trimmed === '') {
          return vscode.l10n.t('A name is required.');
        }
        if (/[\\/:*?"<>|]/.test(trimmed)) {
          return vscode.l10n.t('A file name cannot contain \\ / : * ? " < > |');
        }
        return undefined;
      },
    });
    if (name === undefined) {
      return undefined;
    }

    const base = name.trim().replace(/\.session$/i, '');
    const uri = vscode.Uri.joinPath(folder, `${base}.session`);
    if (await this.store.exists(uri)) {
      throw new SessionError(
        'FILE_CONFLICT',
        vscode.l10n.t('{0} already exists.', vscode.workspace.asRelativePath(uri)),
      );
    }
    await this.store.create(uri);
    await this.registry.refresh(uri);
    await offerGitExclude(this.log, this.context, uri);

    if (sanitiseJobName(base) !== base) {
      // The CLI's `--name` charset is narrower than the file system's; say so once, do not rename.
      this.log.info(`session name will be "${sanitiseJobName(base)}" (file name "${base}" contains other characters)`);
    }
    await this.open(uri);
    return uri;
  }

  private suggestName(folder: vscode.Uri): string {
    const existing = new Set(
      this.registry
        .inFolder(folder)
        .map((entry) => entry.label.toLowerCase()),
    );
    const base = path.basename(folder.fsPath) || 'session';
    if (!existing.has(base.toLowerCase())) {
      return base;
    }
    for (let n = 2; n < 100; n++) {
      if (!existing.has(`${base}-${n}`.toLowerCase())) {
        return `${base}-${n}`;
      }
    }
    return base;
  }

  /** Opening always goes through the custom editor, which owns the create-and-attach hand-off. */
  async open(uri: vscode.Uri): Promise<void> {
    const attachment = this.attachments.attachmentForFile(uri);
    if (attachment) {
      attachment.terminal.show(false);
      return;
    }
    await vscode.commands.executeCommand('vscode.openWith', uri, SessionEditorProvider.viewType);
  }

  async stop(entry: SessionEntry): Promise<void> {
    const id = this.requireId(entry);
    const confirmed = await confirmDestructive(
      vscode.l10n.t('Stop session "{0}"? It will stop working; the file and its transcript stay.', entry.label),
      vscode.l10n.t('Stop session'),
    );
    if (!confirmed) {
      return;
    }
    const result = await withProgress(vscode.l10n.t('Stopping {0}…', entry.label), () => this.cli.stop(id));
    if (result.code !== 0) {
      throw new SessionError(
        'JOB_MISSING',
        vscode.l10n.t('Claude Code could not stop this session.'),
        `${result.stderr || result.stdout}`.trim(),
      );
    }
    await this.registry.refresh(entry.uri);
  }

  /**
   * `respawn` keeps the id, so the file needs no rewrite — that is why restart is not "stop + new".
   *
   * What a restart re-reads is the reason people reach for it, so the dialog says it plainly: the
   * worker process starts again and reads the settings files afresh, but its *environment* is the
   * supervisor's, frozen when the supervisor started (R-503, R-702) — a changed env var needs the
   * supervisor to go idle and self-exit, which this command does not do.
   *
   * An attached viewer is detached first and re-attached afterwards. What `respawn` does to a live
   * attach client has not been observed; detach → respawn → attach uses only verified mechanics
   * (S-3, S-5).
   *
   * A failed respawn re-attaches too: a refused respawn usually leaves the job exactly as it was, and
   * the viewer the user had open should not vanish because of it. The one exception is a job the
   * listing no longer has — attaching to it would only fail again — and then the error says so and
   * points at Recover (R-151).
   */
  async restart(entry: SessionEntry): Promise<void> {
    const id = this.requireId(entry);

    const busy = entry.derived.state === 'working' || entry.derived.state === 'needs-input';
    const message = busy
      ? vscode.l10n.t(
          'Restart session "{0}"? It is {1} — the current turn is interrupted.',
          entry.label,
          stateLabel(entry.derived.state),
        )
      : vscode.l10n.t('Restart session "{0}"?', entry.label);
    const detail = vscode.l10n.t(
      'The session process starts again with the same id and conversation, and re-reads your Claude settings (settings files, CLAUDE.md, MCP configuration). Environment variables are not re-read: a background session inherits the supervisor\'s environment, which is fixed when the supervisor starts.',
    );
    if (!(await confirmDestructive(message, vscode.l10n.t('Restart'), detail))) {
      return;
    }

    const wasAttached = this.attachments.attachmentForJob(id) !== undefined;
    if (wasAttached) {
      const outcome = await this.attachments.detach(id);
      this.log.debug(`restart ${id}: viewer ${outcome} before respawn`);
    }

    const result = await withProgress(vscode.l10n.t('Restarting {0}…', entry.label), () =>
      this.cli.respawn(id),
    );
    if (result.code !== 0) {
      const detail = `${result.stderr || result.stdout}`.trim();
      if (wasAttached) {
        if ((await this.stillListed(id)) === false) {
          throw new SessionError(
            'JOB_MISSING',
            vscode.l10n.t(
              'Claude Code could not restart this session, and it no longer lists it. Recover Session can bind the file to another session or start a new one.',
            ),
            detail,
          );
        }
        await this.reattachAfterFailure(entry, id);
      }
      throw new SessionError('JOB_MISSING', vscode.l10n.t('Claude Code could not restart this session.'), detail);
    }
    await this.registry.refresh(entry.uri);
    this.log.info(`restarted ${entry.label} (${id})${wasAttached ? ', re-attaching' : ''}`);

    if (wasAttached) {
      await this.open(entry.uri);
    }
  }

  /**
   * Is the job still in the supervisor's listing? `undefined` when the listing itself failed: that is
   * not evidence the job is gone (R-502), so the caller treats it as still there.
   */
  private async stillListed(id: string): Promise<boolean | undefined> {
    try {
      return findRowById(await this.cli.agents(), id) !== undefined;
    } catch (error) {
      this.log.warn(`restart ${id}: could not read the listing after a failed respawn: ${describe(error)}`);
      return undefined;
    }
  }

  /** Best effort: the respawn failure is what gets reported, not a second error on top of it. */
  private async reattachAfterFailure(entry: SessionEntry, id: string): Promise<void> {
    try {
      await this.open(entry.uri);
      this.log.info(`restart of ${entry.label} (${id}) failed; viewer re-attached`);
    } catch (error) {
      this.log.warn(`restart ${id}: could not re-attach after a failed respawn: ${describe(error)}`);
    }
  }

  /** R-402: an explicit, user-initiated read. ~800 ms per call, so it is never on a timer. */
  async peekLogs(entry: SessionEntry): Promise<void> {
    const id = this.requireId(entry);
    const result = await withProgress(vscode.l10n.t('Reading logs for {0}…', entry.label), () =>
      this.cli.logs(id),
    );
    const text = (result.stdout || result.stderr).trim();
    const document = await vscode.workspace.openTextDocument({
      content:
        text === ''
          ? vscode.l10n.t('No log output for session {0}.', id)
          : `# ${entry.label} (${id})\n\n${text}\n`,
      language: 'log',
    });
    await vscode.window.showTextDocument(document, { preview: true, viewColumn: vscode.ViewColumn.Beside });
  }

  /**
   * R-142/R-143. Deleting the file is a file operation; the job is a separate decision, and the
   * default is to ask rather than to guess.
   */
  async deleteSession(entry: SessionEntry): Promise<void> {
    const running = entry.id !== undefined && entry.row !== undefined && entry.derived.state !== 'stopped';
    let stopFirst = false;

    if (running) {
      const policy = config.stopOnDelete(entry.uri);
      if (policy === 'stop') {
        stopFirst = true;
      } else if (policy === 'ask') {
        const stopAndDelete = vscode.l10n.t('Stop and delete');
        const deleteOnly = vscode.l10n.t('Delete file only');
        const choice = await vscode.window.showWarningMessage(
          vscode.l10n.t('Session "{0}" is {1}. What should happen to it?', entry.label, stateLabel(entry.derived.state)),
          { modal: true },
          stopAndDelete,
          deleteOnly,
        );
        if (choice === undefined) {
          return;
        }
        stopFirst = choice === stopAndDelete;
      }
    } else {
      const confirmed = await confirmDestructive(
        vscode.l10n.t('Delete {0}?', vscode.workspace.asRelativePath(entry.uri)),
        vscode.l10n.t('Delete'),
      );
      if (!confirmed) {
        return;
      }
    }

    if (stopFirst && entry.id) {
      const result = await this.cli.stop(entry.id);
      if (result.code !== 0) {
        this.log.warn(`stop failed while deleting ${entry.label}: ${result.stderr.trim()}`);
      }
    }
    if (entry.id) {
      await this.attachments.detach(entry.id).catch(() => undefined);
    }
    // The policy question was just answered; claim the delete so `onDidDeleteFiles` does not re-ask.
    expectDelete(entry.uri);
    await vscode.workspace.fs.delete(entry.uri, { useTrash: true });
    this.registry.forget(entry.uri);
    this.log.info(`deleted ${entry.uri.fsPath}${stopFirst ? ' (session stopped)' : ''}`);
  }

  /**
   * R-151. A bound file whose job is not in the listing. Recovery is a menu, not an action: rebinding
   * to the wrong job would attach the user to someone else's work.
   */
  async recover(entry: SessionEntry): Promise<void> {
    if (!entry.id) {
      await this.open(entry.uri);
      return;
    }

    const candidates = this.registry.candidatesFor(entry);
    const items: (vscode.QuickPickItem & { action: 'bind' | 'new' | 'text'; row?: AgentRow })[] = [];

    for (const row of candidates) {
      items.push({
        label: vscode.l10n.t('Bind to session {0}', row.id),
        description: `${row.state ?? 'unknown'}${row.name ? ` · ${row.name}` : ''}`,
        detail: row.cwd,
        action: 'bind',
        row,
      });
    }
    items.push({
      label: vscode.l10n.t('Start a new session for this file'),
      description: vscode.l10n.t('writes a new id over {0}', entry.id),
      action: 'new',
    });
    items.push({ label: vscode.l10n.t('Open the file as text'), action: 'text' });

    const picked = await vscode.window.showQuickPick(items, {
      title: vscode.l10n.t('Session {0} was not found', entry.id),
      placeHolder: vscode.l10n.t('Claude Code does not list this session any more'),
    });
    if (!picked) {
      return;
    }

    switch (picked.action) {
      case 'bind':
        if (picked.row) {
          await this.store.bind(entry.uri, picked.row.id);
          await this.registry.refresh(entry.uri);
        }
        return;
      case 'new': {
        const fresh = await this.registry.refresh(entry.uri);
        if (fresh) {
          await withProgress(vscode.l10n.t('Starting a new session for {0}…', entry.label), (token) =>
            this.dispatcher.redispatch(fresh, token),
          );
          await this.open(entry.uri);
        }
        return;
      }
      case 'text':
        await vscode.commands.executeCommand('vscode.openWith', entry.uri, 'default');
        return;
    }
  }

  /** The conversation UUID, from the row when possible and from `state.json` when not (Tier 2). */
  async conversationId(entry: SessionEntry): Promise<string | undefined> {
    if (entry.row?.sessionId) {
      return entry.row.sessionId;
    }
    if (!entry.id) {
      return undefined;
    }
    const state = await this.tier2.jobState(entry.id);
    return state?.sessionId;
  }

  private requireId(entry: SessionEntry): string {
    if (!entry.id) {
      throw new SessionError(
        'JOB_MISSING',
        vscode.l10n.t('{0} has not started a session yet.', entry.label),
      );
    }
    return entry.id;
  }
}
