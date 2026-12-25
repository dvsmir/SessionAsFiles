/**
 * Activation. Two rules govern this file:
 *
 *  - Activation spawns nothing by itself. `claude` is resolved and probed on first *use*, so a
 *    workspace that merely contains a `.session` file costs a few milliseconds and no subprocess
 *    (R-410, §11). The one exception is a session that was open when the window closed and whose
 *    terminal VS Code did not bring back: it is attached again (R-134).
 *  - An untrusted workspace gets the read-only half of the extension: no dispatch, no attach, no
 *    process of any kind, because a `.session` file is a file that starts an agent (R-600).
 *
 * Adoption runs before anything can create a terminal, so a reload never ends up with two attach
 * clients for one job (R-134).
 */

import * as vscode from 'vscode';

import { ClaudeCli } from './claude/cli';
import { findRowById, type AgentRow } from './core/rows';
import { registerCommands } from './commands';
import { config, onConfigChange } from './config';
import { describe, Logger } from './log';
import { SessionRegistry } from './model/registry';
import { Tier2 } from './model/tier2';
import { AttachmentManager } from './attach/attachmentManager';
import { Dispatcher } from './flows/dispatch';
import { FileOperations } from './flows/fileOps';
import { Lifecycle } from './flows/lifecycle';
import { SessionEditorProvider } from './editor/sessionEditorProvider';
import { StatusPoller } from './poll/statusPoller';
import { SessionFileStore } from './store/sessionFileStore';
import { SessionDecorationProvider } from './ui/decorations';
import { AttentionTracker } from './ui/attention';
import { SessionStatusBar } from './ui/statusBar';

export function activate(context: vscode.ExtensionContext): void {
  const log = new Logger();
  log.setLevel(config.logLevel());
  context.subscriptions.push(log);
  log.info(`activating on ${process.platform}, VS Code ${vscode.version}`);

  if (vscode.workspace.isTrusted) {
    void activateTrusted(context, log);
    return;
  }

  void vscode.commands.executeCommand('setContext', 'sessionFiles.untrusted', true);
  const limited = activateUntrusted(context, log);
  context.subscriptions.push(
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      log.info('workspace trust granted: enabling sessions');
      for (const disposable of limited) {
        disposable.dispose();
      }
      void vscode.commands.executeCommand('setContext', 'sessionFiles.untrusted', false);
      void activateTrusted(context, log);
    }),
  );
}

async function activateTrusted(context: vscode.ExtensionContext, log: Logger): Promise<void> {
  void vscode.commands.executeCommand('setContext', 'sessionFiles.untrusted', false);

  const cli = new ClaudeCli(log, {
    executablePath: () => config.executablePath(),
    terminalEnv: () => config.terminalEnv(),
  });
  const tier2 = new Tier2(log);
  const store = new SessionFileStore(log);
  const registry = new SessionRegistry(log, store, tier2);
  const attachments = new AttachmentManager(log, cli, context);
  const dispatcher = new Dispatcher(log, cli, store, registry, context);
  const lifecycle = new Lifecycle(log, cli, store, registry, attachments, dispatcher, tier2, context);
  const decorations = new SessionDecorationProvider(registry);
  const attention = new AttentionTracker(log, registry, attachments, context);
  const statusBar = new SessionStatusBar(registry);
  const poller = new StatusPoller(log, cli, registry, tier2, attachments);
  const fileOps = new FileOperations(log, cli, registry, attachments, dispatcher, poller);

  context.subscriptions.push(
    registry,
    attachments,
    decorations,
    attention,
    statusBar,
    poller,
    fileOps,
    vscode.window.registerCustomEditorProvider(
      SessionEditorProvider.viewType,
      new SessionEditorProvider(log, registry, attachments, dispatcher, cli),
      {
        // Two editors on one document would race the same hand-off.
        supportsMultipleEditorsPerDocument: false,
        webviewOptions: { retainContextWhenHidden: false, enableFindWidget: false },
      },
    ),
    ...registerCommands({ log, cli, registry, attachments, dispatcher, lifecycle, poller, context }),
    onConfigChange(() => {
      log.setLevel(config.logLevel());
      cli.reset();
      // R-410: a new decoration level or status-bar toggle must show without a state change, and
      // the poll that follows only repaints files whose state actually changed.
      decorations.refresh(registry.all().map((entry) => entry.uri));
      statusBar.render();
      poller.trigger('settings changed');
    }),
  );

  // Order matters: adopt surviving terminals before any code path can attach again (R-134).
  await attachments.adoptExisting();
  await registry.start();
  // After `start()`, so the first snapshot of bindings sees the files that were just discovered.
  fileOps.start();
  poller.start();

  let listing: Promise<AgentRow[] | undefined> | undefined;
  await attachments.restoreMissing({
    boundJob: async (file) => (await registry.refresh(file))?.id,
    listed: async (jobId) => {
      // One listing answers for every session being restored.
      listing ??= cli.agents().catch((error: unknown) => {
        log.warn(`could not read the listing before restoring sessions: ${describe(error)}`);
        return undefined;
      });
      const rows = await listing;
      return rows && findRowById(rows, jobId) !== undefined;
    },
  });
}

/**
 * Untrusted mode. The custom editor is still registered — otherwise opening a `.session` file shows a
 * broken editor — but it only explains why nothing will happen (R-600, R-601).
 */
function activateUntrusted(context: vscode.ExtensionContext, log: Logger): vscode.Disposable[] {
  log.warn('workspace is not trusted: sessions cannot be started or attached');

  const provider: vscode.CustomTextEditorProvider = {
    resolveCustomTextEditor(document, panel) {
      const trustCommand = 'workbench.trust.manage';
      panel.webview.options = { enableScripts: false };
      panel.webview.html = `<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 2.5rem 3rem; }
  p { max-width: 46rem; line-height: 1.5; }
  code { font-family: var(--vscode-editor-font-family); }
</style>
<h3>${escapeHtml(vscode.l10n.t('This workspace is not trusted'))}</h3>
<p>${escapeHtml(
        vscode.l10n.t(
          'Opening {0} would start a Claude Code agent in this folder, so it is disabled until you trust the workspace.',
          vscode.workspace.asRelativePath(document.uri),
        ),
      )}</p>
<p>${escapeHtml(vscode.l10n.t('Run "Workspaces: Manage Workspace Trust" to change this.'))} <code>${trustCommand}</code></p>`;
    },
  };

  const disposables = [
    vscode.window.registerCustomEditorProvider(SessionEditorProvider.viewType, provider, {
      supportsMultipleEditorsPerDocument: false,
    }),
    vscode.commands.registerCommand('sessionFiles.showOutput', () => log.show()),
    vscode.commands.registerCommand('sessionFiles.editFile', async (arg: unknown) => {
      const uri = arg instanceof vscode.Uri ? arg : undefined;
      if (uri) {
        await vscode.commands.executeCommand('vscode.openWith', uri, 'default');
      }
    }),
  ];
  context.subscriptions.push(...disposables);
  return disposables;
}

export function deactivate(): void {
  // Nothing: jobs must outlive the window (R-130), and every disposable is owned by `context`.
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
