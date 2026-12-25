/**
 * Session lifecycle: create the file, stop, restart, delete, peek at logs, recover a dangling
 * binding (R-133, R-142, R-150…R-153, R-402).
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
import { stripTerminal } from '../core/peek';
import { respawnKeepingViewer } from '../core/restart';
import { findRowById, type AgentRow } from '../core/rows';
import { splitRef } from '../core/sandbox';
import type { ClaudeCli } from '../claude/cli';
import type { Sandboxes } from '../claude/sandboxes';
import { resolveCwd } from '../model/cwd';
import { describe, type Logger } from '../log';
import type { SessionEntry, SessionRegistry, SessionTarget } from '../model/registry';
import type { Tier2 } from '../model/tier2';
import type { SessionFileStore } from '../store/sessionFileStore';
import type { AttachmentManager } from '../attach/attachmentManager';
import { SessionEditorProvider } from '../editor/sessionEditorProvider';
import { confirmDestructive, withProgress } from '../ui/notify';
import { stateLabel } from '../ui/decorations';
import { offerGitExclude } from './gitExclude';
import { expectDelete } from './fileOps';
import type { Dispatcher } from './dispatch';
import { chooseSandbox, ensureSandbox, type SandboxChoice } from './sandboxChoice';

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
    private readonly sandboxes: Sandboxes,
  ) {}

  /** R-652. {@link createFile} for a session that runs in a Docker sandbox. */
  async createFileInSandbox(folder: vscode.Uri): Promise<vscode.Uri | undefined> {
    // Any file name in the folder gives the same working directory.
    const file = vscode.Uri.joinPath(folder, 'new.session');
    const choice = await chooseSandbox(this.sandboxes, await resolveCwd(file), file);
    return choice && (await this.createFile(folder, choice));
  }

  /** R-115. Create the file and open it; the session itself starts when the editor opens. */
  async createFile(folder: vscode.Uri, sandbox?: SandboxChoice): Promise<vscode.Uri | undefined> {
    const base = await this.askName({
      title: sandbox ? vscode.l10n.t('New session in sandbox {0}', sandbox.name) : vscode.l10n.t('New session'),
      prompt: sandbox
        ? vscode.l10n.t(
            'Name for the session file. The session stops when VS Code closes; open the file again to continue the conversation.',
          )
        : vscode.l10n.t('Name for the session file — it becomes the session name'),
      value: this.suggestName(folder),
    });
    if (base === undefined) {
      return undefined;
    }

    const uri = await this.freeUri(folder, base);
    await this.store.create(uri, { sandbox: sandbox && (await ensureSandbox(this.sandboxes, sandbox)) });
    await this.created(uri);

    if (sanitiseJobName(base) !== base) {
      // The CLI's `--name` charset is narrower than the file system's; say so once, do not rename.
      this.log.info(`session name will be "${sanitiseJobName(base)}" (file name "${base}" contains other characters)`);
    }
    await this.open(uri);
    return uri;
  }

  /**
   * R-312. A file for a session that has none, in the session's folder and already bound. It is not
   * opened: that attaches, and the session may be in use in a terminal.
   */
  async importSession(target: SessionTarget): Promise<vscode.Uri | undefined> {
    const id = this.requireId(target);
    if (target.uri) {
      throw new SessionError(
        'FILE_CONFLICT',
        vscode.l10n.t('This session already has a file: {0}', vscode.workspace.asRelativePath(target.uri)),
      );
    }
    const base = await this.askName({
      title: vscode.l10n.t('Import session {0}', target.label),
      prompt: vscode.l10n.t('Name for the session file'),
      value: sanitiseJobName(target.label),
    });
    if (base === undefined) {
      return undefined;
    }
    const row = findRowById(await this.cli.listingFor([id]), id);
    if (!row) {
      throw new SessionError('JOB_MISSING', vscode.l10n.t('Claude Code no longer lists this session.'), id);
    }
    const uri = await this.freeUri(await this.importFolder(row), base);
    await this.store.create(uri, { id: row.id });
    await this.created(uri);
    return uri;
  }

  /** The folder of the session, or the workspace's when that one is gone. */
  private async importFolder(row: AgentRow): Promise<vscode.Uri> {
    const own = row.cwd === undefined ? undefined : vscode.Uri.file(row.cwd);
    if (own && (await this.store.exists(own))) {
      return own;
    }
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!folder) {
      throw new SessionError('CWD_INVALID', vscode.l10n.t('The folder of this session does not exist any more.'), row.cwd);
    }
    return folder;
  }

  /** The name of a new session file, without the extension. */
  private async askName(texts: { title: string; prompt: string; value: string }): Promise<string | undefined> {
    const name = await vscode.window.showInputBox({
      ...texts,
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
    return name?.trim().replace(/\.session$/i, '');
  }

  private async freeUri(folder: vscode.Uri, base: string): Promise<vscode.Uri> {
    const uri = vscode.Uri.joinPath(folder, `${base}.session`);
    if (await this.store.exists(uri)) {
      throw new SessionError(
        'FILE_CONFLICT',
        vscode.l10n.t('{0} already exists.', vscode.workspace.asRelativePath(uri)),
      );
    }
    return uri;
  }

  /** What follows every new file. */
  private async created(uri: vscode.Uri): Promise<void> {
    await this.registry.refresh(uri);
    // Not awaited: it is a question in a notification, and the session must not wait for the answer.
    offerGitExclude(this.log, this.context, uri).catch((error: unknown) => {
      this.log.warn(`could not offer to exclude session files from git: ${describe(error)}`);
    });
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

  async stop(entry: SessionTarget): Promise<void> {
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
    if (entry.uri) {
      await this.registry.refresh(entry.uri);
    }
  }

  /**
   * `respawn` keeps the id, so the file needs no rewrite — that is why restart is not "stop + new".
   *
   * What a restart re-reads is the reason people reach for it, so the dialog says it plainly: the
   * worker process starts again and reads the settings files afresh, but its *environment* is the
   * supervisor's, frozen when the supervisor started (R-503) — a changed env var needs the
   * supervisor to go idle and self-exit, which this command does not do.
   *
   * An attached viewer is detached first and re-attached afterwards. What `respawn` does to a live
   * attach client has not been observed; detach → respawn → attach uses only verified mechanics
   * (S-3, S-5).
   *
   * A failed respawn re-attaches too, unless the listing no longer has the job; then the error says
   * so and points at Recover (R-153). The sequence lives in `respawnKeepingViewer` (core/restart),
   * where the unit suite drives it; this method supplies the I/O and turns the outcome into errors.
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

    const outcome = await respawnKeepingViewer({
      isAttached: () => this.attachments.attachmentForJob(id) !== undefined,
      detach: async () => {
        const detached = await this.attachments.detach(id);
        this.log.debug(`restart ${id}: viewer ${detached} before respawn`);
      },
      respawn: () => withProgress(vscode.l10n.t('Restarting {0}…', entry.label), () => this.cli.respawn(id)),
      refresh: async () => {
        await this.registry.refresh(entry.uri);
        this.log.info(`restarted ${entry.label} (${id})`);
      },
      stillListed: () => this.stillListed(id),
      reattach: () => this.open(entry.uri),
    });
    if (outcome.kind === 'restarted') {
      return;
    }

    switch (outcome.viewer) {
      case 'job-gone':
        throw new SessionError(
          'JOB_MISSING',
          vscode.l10n.t(
            'Claude Code could not restart this session, and it no longer lists it. Recover Session can bind the file to another session or start a new one.',
          ),
          outcome.detail,
        );
      case 'reattached':
        this.log.info(`restart of ${entry.label} (${id}) failed; viewer re-attached`);
        break;
      case 'reattach-failed':
        this.log.warn(`restart ${id}: could not re-attach after a failed respawn: ${describe(outcome.reattachError)}`);
        break;
      case 'none':
        break;
    }
    throw new SessionError('JOB_MISSING', vscode.l10n.t('Claude Code could not restart this session.'), outcome.detail);
  }

  /**
   * Is the job still in the supervisor's listing? `undefined` when the listing itself failed: that is
   * not evidence the job is gone (R-502), so the caller treats it as still there.
   */
  private async stillListed(id: string): Promise<boolean | undefined> {
    try {
      return findRowById(await this.cli.listingFor([id]), id) !== undefined;
    } catch (error) {
      this.log.warn(`restart ${id}: could not read the listing after a failed respawn: ${describe(error)}`);
      return undefined;
    }
  }

  /**
   * R-402: an explicit, user-initiated read. ~800 ms per call, so it is never on a timer.
   *
   * The newest output is at the end, so that is where the document opens. A waiting session's question
   * is repeated there in full: a notification cuts it, and `claude logs` has nothing to show for a
   * session whose process was parked.
   */
  async peekLogs(entry: SessionTarget): Promise<void> {
    const id = this.requireId(entry);
    const result = await withProgress(vscode.l10n.t('Reading logs for {0}…', entry.label), () =>
      this.cli.logs(id),
    );
    const text = stripTerminal(result.stdout || result.stderr);
    const output =
      text === '' ? vscode.l10n.t('No log output for session {0}.', id) : `# ${entry.label} (${id})\n\n${text}\n`;
    const question = entry.derived.state === 'needs-input' ? entry.facts.needs : undefined;
    const document = await vscode.workspace.openTextDocument({
      content: question ? `${output}\n${vscode.l10n.t('Waiting for your answer:')}\n${question}\n` : output,
      language: 'log',
    });
    const editor = await vscode.window.showTextDocument(document, {
      preview: true,
      viewColumn: vscode.ViewColumn.Beside,
    });
    const end = document.lineAt(document.lineCount - 1).range.end;
    editor.selection = new vscode.Selection(end, end);
    editor.revealRange(new vscode.Range(end, end));
  }

  /**
   * R-142/R-143. Deleting the file is a file operation; the job is a separate decision, and the
   * default is to ask rather than to guess.
   */
  async deleteSession(entry: SessionEntry): Promise<void> {
    const running = entry.id !== undefined && entry.row !== undefined && entry.derived.state !== 'stopped' && entry.sandboxStatus !== 'stopped';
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
    const { sandbox } = splitRef(entry.id);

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
          if (sandbox !== undefined && !(await this.sandboxes.list()).some((info) => info.name === sandbox)) {
            // The sandbox went with its sessions, so the new session needs another one.
            const choice = await chooseSandbox(this.sandboxes, fresh.cwd, fresh.uri);
            if (!choice) {
              return;
            }
            fresh.sandbox = await ensureSandbox(this.sandboxes, choice);
          }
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
  async conversationId(entry: SessionTarget): Promise<string | undefined> {
    if (entry.row?.sessionId) {
      return entry.row.sessionId;
    }
    if (!entry.id || entry.sandbox !== undefined) {
      return undefined;
    }
    const state = await this.tier2.jobState(entry.id);
    return state?.sessionId;
  }

  private requireId(entry: SessionTarget): string {
    if (!entry.id) {
      throw new SessionError(
        'JOB_MISSING',
        vscode.l10n.t('{0} has not started a session yet.', entry.label),
      );
    }
    return entry.id;
  }
}
