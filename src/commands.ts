/**
 * Command wiring. A command resolves its target as argument, then the active tab, then the active
 * terminal, then a quick pick — because the same command is reached from the Explorer context menu and
 * the palette, and only the first of those passes a URI. The terminal's own menu is the exception: its
 * commands ask the terminal first and never the editor tab (`resolveAttachment`).
 *
 * Note the terminal case: `TabInputTerminal` exposes *no* properties (V-5), so an attached tab cannot
 * be mapped back to its file through the tab API at all. `window.activeTerminal` plus the attachment
 * table is the only route, and it is the reason the attachment table exists.
 */

import * as vscode from 'vscode';

import { config } from './config';
import { SessionError } from './errors';
import type { Logger } from './log';
import type { ClaudeCli } from './claude/cli';
import type { Sandboxes } from './claude/sandboxes';
import type { SessionEntry, SessionRegistry, SessionTarget } from './model/registry';
import type { AttachmentManager } from './attach/attachmentManager';
import type { Dispatcher } from './flows/dispatch';
import { openRemedyTerminal, RUN_REMEDY_COMMAND } from './flows/remedy';
import { parseRemedy } from './core/remedy';
import { isCanonicalRef } from './core/sandbox';
import { assertCwdAllowed } from './model/cwd';
import type { Lifecycle } from './flows/lifecycle';
import type { StatusPoller } from './poll/statusPoller';
import { reportError, withProgress } from './ui/notify';
import { stateLabel } from './ui/decorations';
import { isSessionNode, SESSIONS_VIEW } from './ui/sessionTree';
import { present } from './core/presentation';
import { sortByUrgency } from './core/summary';
import { SessionEditorProvider } from './editor/sessionEditorProvider';

export type CommandDeps = {
  log: Logger;
  cli: ClaudeCli;
  registry: SessionRegistry;
  attachments: AttachmentManager;
  dispatcher: Dispatcher;
  lifecycle: Lifecycle;
  poller: StatusPoller;
  sandboxes: Sandboxes;
  context: vscode.ExtensionContext;
};

export function registerCommands(deps: CommandDeps): vscode.Disposable[] {
  const { log, cli, attachments, lifecycle, poller } = deps;

  const register = (id: string, handler: (...args: unknown[]) => Promise<void> | void): vscode.Disposable =>
    vscode.commands.registerCommand(id, async (...args: unknown[]) => {
      try {
        await handler(...args);
      } catch (error) {
        await reportError(log, error, id);
      }
    });

  const restart = async (entry: SessionEntry | undefined): Promise<void> => {
    if (!entry) {
      return;
    }
    try {
      await lifecycle.restart(entry);
    } finally {
      // Also after a failure: a respawn that lost the job should show on the file as dangling.
      poller.trigger('restart');
    }
  };

  return [
    // Internal (not in the manifest): a notification's remedy button (R-504). The argument is
    // re-validated, because any caller can execute a command — and its folder is held to the same
    // rule as a dispatch's (R-117), since the trust fix opens an interactive `claude` there.
    register(RUN_REMEDY_COMMAND, async (arg) => {
      const remedy = parseRemedy(arg);
      if (!remedy) {
        throw new SessionError('CWD_INVALID', vscode.l10n.t('That fix cannot be run here.'), JSON.stringify(arg));
      }
      assertCwdAllowed(remedy.cwd, vscode.Uri.file(remedy.cwd));
      // A notification does not re-attempt what failed, so the terminal says to try again.
      await openRemedyTerminal(cli, log, remedy, { retriesByItself: false });
    }),

    register('sessionFiles.newInFolder', async (arg) => {
      const folder = await folderFrom(arg);
      if (folder) {
        await lifecycle.createFile(folder);
      }
    }),

    register('sessionFiles.newSibling', async (arg) => {
      const uri = asUri(arg);
      const folder = uri ? vscode.Uri.joinPath(uri, '..') : await folderFrom(undefined);
      if (folder) {
        await lifecycle.createFile(folder);
      }
    }),

    // The other kind of session (R-652). One command for a folder and for a file: `folderFrom` knows both.
    register('sessionFiles.newInSandbox', async (arg) => {
      const folder = await folderFrom(arg);
      if (folder) {
        await lifecycle.createFileInSandbox(folder);
      }
    }),

    register('sessionFiles.open', async (arg) => {
      const entry = await resolveTarget(deps, arg);
      if (entry) {
        await lifecycle.open(entry.uri);
      }
    }),

    register('sessionFiles.detach', async (arg) => {
      const attachment = await resolveAttachment(
        deps,
        arg,
        vscode.l10n.t('Which attached session should be detached?'),
      );
      if (!attachment) {
        return;
      }
      const outcome = await attachments.detach(attachment.jobId);
      log.debug(`detach command for ${attachment.jobId} → ${outcome}`);
      poller.trigger('detach');
    }),

    register('sessionFiles.peekLogs', async (arg) => {
      const entry = await resolveSession(deps, arg);
      if (entry) {
        await lifecycle.peekLogs(entry);
        // Reading the log is looking at the session (R-307).
        if (entry.uri) {
          deps.registry.markSeen(entry.uri);
        }
      }
    }),

    register('sessionFiles.stop', async (arg) => {
      const entry = await resolveSession(deps, arg, { own: true });
      if (entry) {
        await lifecycle.stop(entry);
        poller.trigger('stop');
      }
    }),

    register('sessionFiles.restart', async (arg) => {
      await restart(await resolveTarget(deps, arg));
    }),

    // The terminal menu's Restart. A command of its own because `sessionFiles.restart` asks the active
    // editor tab first, and the terminal that was right-clicked need not be it (#3).
    register('sessionFiles.restartAttached', async (arg) => {
      const attachment = await resolveAttachment(
        deps,
        arg,
        vscode.l10n.t('Which attached session should be restarted?'),
      );
      if (attachment) {
        await restart(await deps.registry.refresh(attachment.fileUri));
      }
    }),

    register('sessionFiles.deleteSession', async (arg) => {
      const entry = await resolveTarget(deps, arg);
      if (entry) {
        await lifecycle.deleteSession(entry);
        poller.trigger('delete');
      }
    }),

    register('sessionFiles.recover', async (arg) => {
      const entry = await resolveTarget(deps, arg);
      if (entry) {
        await lifecycle.recover(entry);
        poller.trigger('recover');
      }
    }),

    register('sessionFiles.editFile', async (arg) => {
      const entry = await resolveTarget(deps, arg);
      if (entry) {
        await vscode.commands.executeCommand('vscode.openWith', entry.uri, 'default');
      }
    }),

    register('sessionFiles.revealFile', async (arg) => {
      const entry = await resolveTarget(deps, arg);
      if (entry) {
        await vscode.commands.executeCommand('revealInExplorer', entry.uri);
      }
    }),

    register('sessionFiles.copyJobId', async (arg) => {
      const entry = await resolveSession(deps, arg);
      if (!entry) {
        return;
      }
      if (!entry.id) {
        throw new SessionError('JOB_MISSING', vscode.l10n.t('{0} has not started a session yet.', entry.label));
      }
      await vscode.env.clipboard.writeText(entry.id);
      void vscode.window.setStatusBarMessage(vscode.l10n.t('Copied {0}', entry.id), 3000);
    }),

    register('sessionFiles.copyConversationId', async (arg) => {
      const entry = await resolveSession(deps, arg);
      if (!entry) {
        return;
      }
      const uuid = await lifecycle.conversationId(entry);
      if (!uuid) {
        throw new SessionError(
          'JOB_MISSING',
          vscode.l10n.t('No conversation id is known for {0} yet.', entry.label),
        );
      }
      await vscode.env.clipboard.writeText(uuid);
      void vscode.window.setStatusBarMessage(vscode.l10n.t('Copied {0}', uuid), 3000);
    }),

    register('sessionFiles.toggleSessionOrder', async () => {
      await config.setTreeSortBy(config.treeSortBy() === 'recent' ? 'name' : 'recent');
    }),

    // Only from a row of the sessions view (R-312).
    register('sessionFiles.importSession', async (arg) => {
      if (!isSessionNode(arg)) {
        return;
      }
      const target = await resolveSession(deps, arg, { own: true });
      if (target) {
        await lifecycle.importSession(target);
        poller.trigger('import');
      }
    }),

    register('sessionFiles.daemonStatus', async () => {
      const result = await withProgress(vscode.l10n.t('Asking the Claude Code supervisor…'), () =>
        cli.daemonStatus(),
      );
      const text = (result.stdout || result.stderr).trim();
      log.info(`daemon status:\n${text}`);
      const showLog = vscode.l10n.t('Show log');
      const choice = await vscode.window.showInformationMessage(
        text.split(/\r?\n/)[0] ?? vscode.l10n.t('No output.'),
        showLog,
      );
      if (choice === showLog) {
        log.show();
      }
    }),

    register('sessionFiles.doctor', async () => {
      const report = await buildDoctorReport(deps);
      const document = await vscode.workspace.openTextDocument({ content: report, language: 'markdown' });
      await vscode.window.showTextDocument(document, { preview: false });
    }),

    register('sessionFiles.showOutput', () => {
      log.show();
    }),

    // The status bar's click target and the summary notification's action (R-320, R-332): the view, or
    // without it a pick of every session, most urgent first — even with one, the user asked to look.
    register('sessionFiles.showSessions', async () => {
      if (config.treeEnabled()) {
        await vscode.commands.executeCommand(`${SESSIONS_VIEW}.focus`);
        return;
      }
      const entry = await pickEntry(deps.registry, { always: true });
      if (entry) {
        await lifecycle.open(entry.uri);
      }
    }),
  ];
}

async function folderFrom(arg: unknown): Promise<vscode.Uri | undefined> {
  const uri = asUri(arg);
  if (uri) {
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      return stat.type === vscode.FileType.Directory ? uri : vscode.Uri.joinPath(uri, '..');
    } catch {
      return vscode.Uri.joinPath(uri, '..');
    }
  }

  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 1) {
    return folders[0]?.uri;
  }
  if (folders.length === 0) {
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: vscode.l10n.t('Create session here'),
    });
    return picked?.[0];
  }
  const pick = await vscode.window.showWorkspaceFolderPick({
    placeHolder: vscode.l10n.t('Where should the session file go?'),
  });
  return pick?.uri;
}

function asUri(arg: unknown): vscode.Uri | undefined {
  if (arg instanceof vscode.Uri) {
    return arg;
  }
  if (Array.isArray(arg) && arg[0] instanceof vscode.Uri) {
    return arg[0];
  }
  return undefined;
}

/** The file an argument names: a file, or a row of the sessions view that has one. */
function asSessionUri(arg: unknown): vscode.Uri | undefined {
  const uri = asUri(isSessionNode(arg) ? arg.uri : arg);
  return uri?.fsPath.toLowerCase().endsWith('.session') ? uri : undefined;
}

/**
 * {@link resolveTarget} for the actions that work without a file (R-313). The id is checked and looked up
 * again, because any caller can pass an argument (R-613). `own`: not for a session of another project,
 * which is read-only (R-314).
 */
async function resolveSession(
  deps: CommandDeps,
  arg: unknown,
  options: { own?: boolean } = {},
): Promise<SessionTarget | undefined> {
  if (!isSessionNode(arg) || asSessionUri(arg)) {
    return resolveTarget(deps, arg);
  }
  const { registry } = deps;
  const ref: unknown = arg.session?.ref;
  if (typeof ref !== 'string' || !isCanonicalRef(ref)) {
    throw new SessionError('JOB_MISSING', vscode.l10n.t('This is not a session.'), JSON.stringify(ref));
  }
  const entry = registry.byJobId(ref);
  if (entry) {
    // It got a file since the row was drawn.
    return entry;
  }
  const { inside, outside } = await registry.orphanRows();
  const row = (options.own ? inside : [...inside, ...outside]).find((candidate) => candidate.id === ref);
  if (!row) {
    throw new SessionError(
      'JOB_MISSING',
      vscode.l10n.t('Claude Code does not list this session in this workspace.'),
      ref,
    );
  }
  return registry.describeOrphan(row);
}

/** A terminal passed as a command argument, by identity: only a live `Terminal` of this window counts. */
function asTerminal(arg: unknown): vscode.Terminal | undefined {
  return vscode.window.terminals.find((terminal) => terminal === arg);
}

async function resolveTarget(deps: CommandDeps, arg: unknown): Promise<SessionEntry | undefined> {
  const { registry, attachments } = deps;

  const direct = asSessionUri(arg);
  if (direct) {
    return (await registry.refresh(direct)) ?? undefined;
  }
  if (isSessionNode(arg)) {
    // Never another session than the one the user chose.
    throw new SessionError('JOB_MISSING', vscode.l10n.t('This session has no file. Import it first.'));
  }

  const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (tab instanceof vscode.TabInputCustom && tab.viewType === SessionEditorProvider.viewType) {
    return (await registry.refresh(tab.uri)) ?? undefined;
  }
  if (tab instanceof vscode.TabInputText && tab.uri.fsPath.toLowerCase().endsWith('.session')) {
    return (await registry.refresh(tab.uri)) ?? undefined;
  }

  const terminal = vscode.window.activeTerminal;
  if (terminal) {
    const attachment = attachments.attachmentForTerminal(terminal);
    if (attachment) {
      return (await registry.refresh(attachment.fileUri)) ?? undefined;
    }
  }

  return pickEntry(registry);
}

async function pickEntry(
  registry: SessionRegistry,
  options: { always?: boolean } = {},
): Promise<SessionEntry | undefined> {
  const entries = sortByUrgency(registry.all(), (entry) => entry.derived.state);
  if (entries.length === 0) {
    void vscode.window.showInformationMessage(vscode.l10n.t('No session files in this workspace yet.'));
    return undefined;
  }
  if (entries.length === 1 && !options.always) {
    return entries[0];
  }
  const items = entries.map((entry) => ({
    label: `$(${present(entry.derived.state).icon}) ${entry.label}`,
    description: `${stateLabel(entry.derived.state)}${entry.id ? ` · ${entry.id}` : ''}${entry.detail ? ` · ${entry.detail}` : ''}`,
    detail: vscode.workspace.asRelativePath(entry.uri),
    entry,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: vscode.l10n.t('Which session?'),
    matchOnDetail: true,
  });
  return picked?.entry;
}

/**
 * The attached session a terminal-menu command acts on (Detach, Restart): an explicit `.session` URI
 * (a caller passing one), then the terminal the menu was opened on, then the active terminal, then a
 * pick. The active *editor tab* is never consulted: it can show a different session (#3).
 *
 * An explicit target is never allowed to fall through to another one — acting on a session the user
 * did not name would be a silent mis-hit, and a no-op is the safer answer.
 */
async function resolveAttachment(deps: CommandDeps, arg: unknown, pickPrompt: string) {
  const { attachments } = deps;

  const uri = asSessionUri(arg);
  if (uri) {
    return attachments.attachmentForFile(uri);
  }

  // VS Code passes the right-clicked terminal to `terminal/context` commands. That is undocumented, so
  // nothing depends on it: without it the active terminal decides.
  const clicked = asTerminal(arg);
  if (clicked) {
    const attachment = attachments.attachmentForTerminal(clicked);
    if (!attachment) {
      void vscode.window.showInformationMessage(
        vscode.l10n.t('No session is attached in the terminal "{0}".', clicked.name),
      );
    }
    return attachment;
  }

  const terminal = vscode.window.activeTerminal;
  if (terminal) {
    const attachment = attachments.attachmentForTerminal(terminal);
    if (attachment) {
      return attachment;
    }
  }
  return await pickAttachment(attachments, pickPrompt);
}

async function pickAttachment(attachments: AttachmentManager, placeHolder: string) {
  const open = attachments.attachments();
  if (open.length === 0) {
    void vscode.window.showInformationMessage(vscode.l10n.t('No sessions are attached in this window.'));
    return undefined;
  }
  if (open.length === 1) {
    return open[0];
  }
  const picked = await vscode.window.showQuickPick(
    open.map((attachment) => ({
      label: attachment.terminalName,
      description: attachment.jobId,
      attachment,
    })),
    { placeHolder },
  );
  return picked?.attachment;
}

async function buildDoctorReport(deps: CommandDeps): Promise<string> {
  const { cli, registry, attachments, sandboxes } = deps;
  const lines: string[] = ['# Session Files — diagnostics', ''];

  lines.push(`- VS Code: ${vscode.version}`);
  lines.push(`- Platform: ${process.platform} ${process.arch}, Node ${process.versions.node}`);
  lines.push(`- Extension host pid: ${process.pid}`);
  lines.push('');

  lines.push('## Claude Code');
  try {
    const capabilities = await cli.probe(true);
    lines.push(`- Version: \`${capabilities.version}\``);
    lines.push(`- Found: \`${capabilities.found}\` (${capabilities.source})`);
    lines.push(`- Spawned as: \`${capabilities.executable}${capabilities.prefixArgs.length ? ` ${capabilities.prefixArgs.join(' ')}` : ''}\``);
    lines.push(`- \`agents --json\`: ${capabilities.agentsJson ? 'available' : 'unavailable'}`);
  } catch (error) {
    lines.push(`- **Not usable**: ${error instanceof Error ? error.message : String(error)}`);
  }
  lines.push('');

  lines.push('## Docker Sandboxes');
  try {
    lines.push(`- Found: \`${await sandboxes.resolved()}\``);
    for (const info of await sandboxes.list()) {
      const held = sandboxes.held().has(info.name) ? ' · kept running by this window' : '';
      lines.push(`- \`${info.name}\` (${info.agent}) · ${info.running ? 'running' : 'stopped'}${held}`);
    }
  } catch (error) {
    lines.push(`- Not available: ${error instanceof Error ? error.message : String(error)}`);
  }
  lines.push('');

  lines.push('## Settings');
  const poll = config.poll();
  lines.push(`- cwd strategy: \`${config.cwdStrategy()}\``);
  lines.push(`- open action: \`${config.openAction()}\``);
  lines.push(`- poll: ${poll.activeIntervalMs} ms active / ${poll.idleIntervalMs} ms idle`);
  lines.push(`- graceful detach: ${config.gracefulDetach()}`);
  lines.push(`- session renderer: \`${config.tui()}\` (per session; your own settings are untouched)`);
  lines.push(`- terminal.integrated.enablePersistentSessions: ${config.persistentSessionsEnabled()}`);
  lines.push('');

  lines.push('## Sessions in this window');
  const entries = registry.all();
  if (entries.length === 0) {
    lines.push('- none');
  } else {
    for (const entry of entries) {
      const attached = entry.id && attachments.attachmentForJob(entry.id) ? ' · attached' : '';
      lines.push(
        `- \`${vscode.workspace.asRelativePath(entry.uri)}\` → ${entry.id ?? '(unbound)'} · ${stateLabel(entry.derived.state)}${attached}`,
      );
    }
  }
  const status = registry.status;
  lines.push('');
  lines.push(
    `Last successful poll: ${status.lastPollAt ? new Date(status.lastPollAt).toLocaleTimeString() : 'never'}` +
      (status.staleSince ? ` · stale since ${new Date(status.staleSince).toLocaleTimeString()}` : ''),
  );

  lines.push('');
  lines.push('## `claude doctor`');
  try {
    const result = await cli.doctor();
    lines.push('```');
    lines.push((result.stdout || result.stderr).trim() || '(no output)');
    lines.push('```');
  } catch (error) {
    lines.push(`Failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  return `${lines.join('\n')}\n`;
}
