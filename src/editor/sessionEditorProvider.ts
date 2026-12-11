/**
 * Opening a `.session` file. The file is registered as a custom editor so that a double-click in the
 * Explorer lands here instead of in a text editor (R-115), but the editor itself is a *placeholder*:
 * it exists for the ~1–2 s in which the session is created and identified, then hands its tab over to
 * the attach terminal and disposes itself (R-116…R-119).
 *
 * The placeholder is not decoration. It is the only surface that can show the exact command line
 * (R-118) and the only place a failure can be reported without a modal dialog, and because the
 * hand-off is a *tab replacement*, the view column has to be read from the panel before the terminal
 * is created.
 */

import * as vscode from 'vscode';

import { renderCommand } from '../core/argv';
import { config } from '../config';
import { isSessionError, SessionError } from '../errors';
import { describe, type Logger } from '../log';
import type { ClaudeCli } from '../claude/cli';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import type { AttachmentManager } from '../attach/attachmentManager';
import type { Dispatcher } from '../flows/dispatch';
import { openClaudeInFolder } from '../flows/folderTrust';
import { reportError } from '../ui/notify';

/** Per-panel state the webview's buttons act on. */
type PanelState = {
  /** Set while the panel shows FOLDER_NOT_TRUSTED: the folder its action opens Claude Code in. */
  trustFolder?: string;
};

export class SessionEditorProvider implements vscode.CustomTextEditorProvider {
  static readonly viewType = 'sessionFiles.session';

  constructor(
    private readonly log: Logger,
    private readonly registry: SessionRegistry,
    private readonly attachments: AttachmentManager,
    private readonly dispatcher: Dispatcher,
    private readonly cli: ClaudeCli,
  ) {}

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    token: vscode.CancellationToken,
  ): Promise<void> {
    panel.webview.options = { enableScripts: true };
    panel.webview.html = this.render(panel.webview, {
      title: vscode.workspace.asRelativePath(document.uri),
      status: vscode.l10n.t('Opening session…'),
      command: '',
    });

    const state: PanelState = {};

    panel.webview.onDidReceiveMessage((message: { type?: string }) => {
      switch (message?.type) {
        case 'retry':
          void this.run(document, panel, token, state);
          return;
        case 'trustFolder':
          void this.openTrustPrompt(panel, state);
          return;
        case 'openAsText':
          panel.dispose();
          void vscode.commands.executeCommand('vscode.openWith', document.uri, 'default');
          return;
        case 'showOutput':
          this.log.show();
          return;
      }
    });

    await this.run(document, panel, token, state);
  }

  private async run(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    token: vscode.CancellationToken,
    state: PanelState,
  ): Promise<void> {
    // The column is captured *before* anything async: the terminal must land where the tab is.
    const viewColumn = panel.viewColumn ?? vscode.ViewColumn.Active;
    state.trustFolder = undefined;

    try {
      const entry = await this.registry.refresh(document.uri);
      if (!entry) {
        throw new SessionError('FILE_UNPARSEABLE', `${document.uri.fsPath} could not be read.`);
      }

      if (entry.parsed.kind === 'unparseable') {
        this.fail(
          panel,
          vscode.l10n.t('This file does not start with a job id: {0}', entry.parsed.reason),
          { showOpenAsText: true },
        );
        return;
      }

      // Already attached: reveal what exists and give the tab back (R-121).
      const existing = this.attachments.attachmentForFile(document.uri);
      if (existing) {
        existing.terminal.show(false);
        panel.dispose();
        return;
      }

      if (!entry.id && config.openAction(document.uri) === 'peek') {
        // R-117's opt-out: the user does not want opening a file to start an agent.
        this.fail(panel, vscode.l10n.t('This session has not started yet.'), {
          retryLabel: vscode.l10n.t('Start session'),
        });
        return;
      }

      const preview = await this.previewCommand(entry);
      this.update(panel, {
        status: entry.id
          ? vscode.l10n.t('Attaching to session {0}…', entry.id)
          : vscode.l10n.t('Starting a new session in {0}…', entry.cwd),
        command: preview,
      });

      const jobId = await this.dispatcher.ensureBound(entry, token);
      if (token.isCancellationRequested) {
        return;
      }

      this.update(panel, { status: vscode.l10n.t('Attaching to session {0}…', jobId), command: preview });
      const refreshed = this.registry.get(document.uri) ?? entry;
      await this.attachments.open(
        { uri: document.uri, jobId, label: refreshed.label },
        { viewColumn },
      );

      // The hand-off: the terminal now owns this tab position.
      panel.dispose();
    } catch (error) {
      if (error instanceof vscode.CancellationError) {
        panel.dispose();
        return;
      }
      this.log.error(`open failed for ${document.uri.fsPath}`, error);
      if (isSessionError(error) && error.detail) {
        this.log.error(`  ${error.code}: ${error.detail}`);
      }

      if (!isSessionError(error)) {
        this.fail(panel, vscode.l10n.t('Could not open this session.'), {
          showOpenAsText: true,
          detail: describe(error),
        });
        return;
      }

      // The command that actually ran, and what the CLI said about it (issue #1): the cause belongs
      // on the screen the user is looking at, not only in the output channel.
      const shared = {
        showOpenAsText: true,
        command: error.context.commandLine,
        output: error.context.output,
      };
      if (error.code === 'FOLDER_NOT_TRUSTED' && error.context.cwd) {
        state.trustFolder = error.context.cwd;
        this.fail(panel, error.message, {
          ...shared,
          detail: vscode.l10n.t(
            'Claude Code asks once per folder before it works there. Open Claude Code in this folder, accept the trust prompt, then select Try again.',
          ),
          action: { type: 'trustFolder', label: vscode.l10n.t('Open Claude Code in this folder') },
        });
        return;
      }
      this.fail(panel, error.message, { ...shared, detail: error.code });
    }
  }

  /** FOLDER_NOT_TRUSTED's remedy: the interactive `claude` whose first run asks for trust. */
  private async openTrustPrompt(panel: vscode.WebviewPanel, state: PanelState): Promise<void> {
    if (!state.trustFolder) {
      return;
    }
    try {
      await openClaudeInFolder(this.cli, this.log, state.trustFolder);
      void panel.webview.postMessage({
        type: 'detail',
        detail: vscode.l10n.t('Accept the trust prompt in the terminal, then select Try again.'),
      });
    } catch (error) {
      await reportError(this.log, error, 'openClaudeInFolder');
    }
  }

  private async previewCommand(entry: SessionEntry): Promise<string> {
    try {
      if (entry.id) {
        const attach = await this.cli.attachCommand(entry.id);
        return renderCommand(attach.executable, attach.args);
      }
      return await this.dispatcher.commandLineFor(entry);
    } catch {
      // Resolution failure is reported by the caller; the preview is not worth a second error.
      return '';
    }
  }

  private update(panel: vscode.WebviewPanel, patch: { status: string; command: string }): void {
    void panel.webview.postMessage({ type: 'status', ...patch });
  }

  private fail(
    panel: vscode.WebviewPanel,
    message: string,
    options: {
      showOpenAsText?: boolean;
      retryLabel?: string;
      detail?: string;
      /** Replaces the previewed command; leaves it as is when undefined. */
      command?: string;
      /** The CLI's own words, shown verbatim. */
      output?: string;
      /** A primary action ahead of Try again, which then becomes secondary. */
      action?: { type: 'trustFolder'; label: string };
    } = {},
  ): void {
    void panel.webview.postMessage({
      type: 'error',
      message,
      detail: options.detail,
      command: options.command,
      output: options.output,
      action: options.action,
      showOpenAsText: options.showOpenAsText ?? false,
      retryLabel: options.retryLabel ?? vscode.l10n.t('Try again'),
    });
  }

  private render(
    webview: vscode.Webview,
    initial: { title: string; status: string; command: string },
  ): string {
    const nonce = nonceString();
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    return `<!-- placeholder editor: replaced by the attach terminal -->
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground);
         padding: 2.5rem 3rem; line-height: 1.5; }
  h1 { font-size: 1.1rem; font-weight: 600; margin: 0 0 .25rem; }
  .path { color: var(--vscode-descriptionForeground); font-size: .9rem; margin-bottom: 1.5rem; }
  .status { margin: 0 0 1rem; }
  .command { font-family: var(--vscode-editor-font-family); font-size: .85rem;
             color: var(--vscode-descriptionForeground); white-space: pre-wrap; word-break: break-all;
             border-left: 2px solid var(--vscode-panel-border); padding-left: .75rem; margin: 1rem 0; }
  .error { color: var(--vscode-errorForeground); }
  .output { font-family: var(--vscode-editor-font-family); font-size: .85rem; white-space: pre-wrap;
            word-break: break-word; border-left: 2px solid var(--vscode-errorForeground);
            padding-left: .75rem; margin: 1rem 0; }
  .detail { color: var(--vscode-descriptionForeground); font-size: .85rem; white-space: pre-wrap; }
  .actions { margin-top: 1.5rem; display: flex; gap: .5rem; }
  button { font-family: inherit; font-size: .9rem; padding: .35rem 1rem; border: none; cursor: pointer;
           color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button.secondary { color: var(--vscode-button-secondaryForeground);
                     background: var(--vscode-button-secondaryBackground); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  [hidden] { display: none !important; }
</style>
<h1 id="heading">${escapeHtml(vscode.l10n.t('Session'))}</h1>
<div class="path">${escapeHtml(initial.title)}</div>
<p class="status" id="status">${escapeHtml(initial.status)}</p>
<div class="command" id="command" ${initial.command ? '' : 'hidden'}>${escapeHtml(initial.command)}</div>
<div class="output" id="output" hidden></div>
<p class="detail" id="detail" hidden></p>
<div class="actions" id="actions" hidden>
  <button id="action" hidden></button>
  <button id="retry"></button>
  <button id="openAsText" class="secondary" hidden>${escapeHtml(vscode.l10n.t('Open as text'))}</button>
  <button id="showOutput" class="secondary">${escapeHtml(vscode.l10n.t('Show log'))}</button>
</div>
<script nonce="${nonce}">
  const vscodeApi = acquireVsCodeApi();
  const status = document.getElementById('status');
  const command = document.getElementById('command');
  const output = document.getElementById('output');
  const detail = document.getElementById('detail');
  const actions = document.getElementById('actions');
  const action = document.getElementById('action');
  const retry = document.getElementById('retry');
  const openAsText = document.getElementById('openAsText');
  let actionType = '';
  retry.addEventListener('click', () => {
    actions.hidden = true;
    status.className = 'status';
    vscodeApi.postMessage({ type: 'retry' });
  });
  action.addEventListener('click', () => {
    if (actionType) {
      vscodeApi.postMessage({ type: actionType });
    }
  });
  openAsText.addEventListener('click', () => vscodeApi.postMessage({ type: 'openAsText' }));
  document.getElementById('showOutput').addEventListener('click', () => vscodeApi.postMessage({ type: 'showOutput' }));
  window.addEventListener('message', (event) => {
    const message = event.data;
    if (message.type === 'status') {
      status.textContent = message.status;
      status.className = 'status';
      output.hidden = true;
      detail.hidden = true;
      actions.hidden = true;
      command.textContent = message.command || '';
      command.hidden = !message.command;
      return;
    }
    if (message.type === 'detail') {
      detail.textContent = message.detail || '';
      detail.hidden = !message.detail;
      return;
    }
    if (message.type === 'error') {
      status.textContent = message.message;
      status.className = 'status error';
      if (message.command) {
        command.textContent = message.command;
        command.hidden = false;
      }
      output.textContent = message.output || '';
      output.hidden = !message.output;
      detail.textContent = message.detail || '';
      detail.hidden = !message.detail;
      actionType = message.action ? message.action.type : '';
      action.textContent = message.action ? message.action.label : '';
      action.hidden = !message.action;
      retry.textContent = message.retryLabel;
      retry.className = message.action ? 'secondary' : '';
      openAsText.hidden = !message.showOpenAsText;
      actions.hidden = false;
    }
  });
</script>`;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function nonceString(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}
