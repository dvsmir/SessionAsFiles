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
 *
 * A failure that knows its fix shows the fix as a command with a Run button, not as prose (R-504). For
 * Claude Code's folder trust the placeholder then *waits*: it re-attempts the dispatch every couple of
 * seconds while the trust prompt is open, and the moment the folder is trusted the session opens and
 * the helper terminal closes — the user accepts one prompt and is done.
 */

import * as vscode from 'vscode';

import { renderCommand } from '../core/argv';
import { remedyUnblocksRetry } from '../core/remedy';
import { config } from '../config';
import { isSessionError, SessionError } from '../errors';
import { describe, type Logger } from '../log';
import type { ClaudeCli } from '../claude/cli';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import type { AttachmentManager } from '../attach/attachmentManager';
import type { Dispatcher } from '../flows/dispatch';
import { openRemedyTerminal, remedyCommandLine, remedyExplanation } from '../flows/remedy';
import { reportError } from '../ui/notify';

/** How often the dispatch is re-attempted while the trust prompt is open. A refusal costs ~1 s. */
const WAIT_INTERVAL_MS = 2_000;
/** After this the placeholder stops trying and shows the error again, fix still on offer. */
const WAIT_LIMIT_MINUTES = 5;

/**
 * What one attempt came to. `blocked` exists only for quiet attempts: the folder is still untrusted,
 * which is the expected answer while the user reads the trust prompt, so nothing is rendered.
 */
type Outcome = 'opened' | 'blocked' | 'failed';

type RunOptions = {
  /** The user pressed a button: start even when `openAction` is `peek` (R-117). */
  userAsked?: boolean;
  /** A re-attempt while waiting: no progress flicker, and a trust refusal is not rendered. */
  quiet?: boolean;
};

/** Per-panel state the webview's buttons act on. */
type PanelState = {
  disposed: boolean;
  /** The error on screen, kept so it can be shown again when a wait ends without success. */
  error?: SessionError;
  /** Set while the panel waits for a remedy to take effect. */
  waiting?: { terminal: vscode.Terminal; stop(): void };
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

    const state: PanelState = { disposed: false };
    panel.onDidDispose(() => {
      state.disposed = true;
      state.waiting?.stop();
    });

    panel.webview.onDidReceiveMessage((message: { type?: string }) => {
      switch (message?.type) {
        case 'retry':
          void this.run(document, panel, token, state, { userAsked: true });
          return;
        case 'runFix':
          void this.runFix(document, panel, token, state);
          return;
        case 'showTerminal':
          state.waiting?.terminal.show(false);
          return;
        case 'stopWaiting':
          this.stopWaiting(panel, state);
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

    await this.run(document, panel, token, state, {});
  }

  private async run(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    token: vscode.CancellationToken,
    state: PanelState,
    options: RunOptions,
  ): Promise<Outcome> {
    // The column is captured *before* anything async: the terminal must land where the tab is.
    const viewColumn = panel.viewColumn ?? vscode.ViewColumn.Active;
    if (!options.quiet) {
      // A fresh attempt forgets the last error, so its fix cannot be run against a different one. A
      // quiet attempt keeps it: that is what the screen goes back to if the wait ends.
      state.error = undefined;
    }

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
        return 'failed';
      }

      // Already attached: reveal what exists and give the tab back (R-121).
      const existing = this.attachments.attachmentForFile(document.uri);
      if (existing) {
        existing.terminal.show(false);
        panel.dispose();
        return 'opened';
      }

      if (!entry.id && !options.userAsked && config.openAction(document.uri) === 'peek') {
        // R-117's opt-out: the user does not want *opening* a file to start an agent. Its button is
        // the explicit request, so it passes `userAsked` and gets past this check.
        this.fail(panel, vscode.l10n.t('This session has not started yet.'), {
          retryLabel: vscode.l10n.t('Start session'),
        });
        return 'failed';
      }

      const preview = await this.previewCommand(entry);
      if (!options.quiet) {
        this.update(panel, {
          status: entry.id
            ? vscode.l10n.t('Attaching to session {0}…', entry.id)
            : vscode.l10n.t('Starting a new session in {0}…', entry.cwd),
          command: preview,
        });
      }

      const jobId = await this.dispatcher.ensureBound(entry, token);
      if (token.isCancellationRequested) {
        return 'failed';
      }

      this.update(panel, { status: vscode.l10n.t('Attaching to session {0}…', jobId), command: preview });
      const refreshed = this.registry.get(document.uri) ?? entry;
      await this.attachments.open(
        { uri: document.uri, jobId, label: refreshed.label },
        { viewColumn },
      );

      // The hand-off: the terminal now owns this tab position.
      panel.dispose();
      return 'opened';
    } catch (error) {
      if (error instanceof vscode.CancellationError) {
        panel.dispose();
        return 'failed';
      }
      if (options.quiet && isSessionError(error) && error.code === 'FOLDER_NOT_TRUSTED') {
        this.log.debug(`still waiting for Claude Code to trust ${error.context.remedy?.cwd ?? 'the folder'}`);
        return 'blocked';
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
        return 'failed';
      }
      await this.showError(panel, state, error);
      return 'failed';
    }
  }

  /**
   * The command that actually ran, what the CLI said about it (issue #1), and — when the error knows
   * one — the command that fixes it, ready to run (R-504).
   */
  private async showError(panel: vscode.WebviewPanel, state: PanelState, error: SessionError, note?: string): Promise<void> {
    state.error = error;
    const remedy = error.context.remedy;
    const fix = remedy
      ? {
          explanation: remedyExplanation(remedy, remedyUnblocksRetry(remedy)),
          command: await remedyCommandLine(this.cli, remedy),
          where: vscode.l10n.t('in {0}', remedy.cwd),
          label: vscode.l10n.t('Run in terminal'),
        }
      : undefined;
    this.fail(panel, error.message, {
      showOpenAsText: true,
      command: error.context.commandLine,
      output: error.context.output,
      fix,
      detail: [note, error.code].filter(Boolean).join('\n'),
    });
  }

  /** The Run button: the remedy in a terminal, then — for trust — wait for it to take effect. */
  private async runFix(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    token: vscode.CancellationToken,
    state: PanelState,
  ): Promise<void> {
    const remedy = state.error?.context.remedy;
    if (!remedy || state.waiting) {
      return;
    }
    const waits = remedyUnblocksRetry(remedy);

    let terminal: vscode.Terminal;
    try {
      terminal = await openRemedyTerminal(
        this.cli,
        this.log,
        remedy,
        waits
          ? vscode.l10n.t('Accept the trust prompt. The session opens by itself once the folder is trusted.')
          : undefined,
      );
    } catch (error) {
      await reportError(this.log, error, 'runRemedy');
      return;
    }

    if (waits) {
      await this.waitForTrust(document, panel, token, state, terminal, remedy.cwd);
    }
  }

  /**
   * Re-attempt the dispatch until the folder is trusted. Each refusal is a ~1 s foreground exit that
   * creates nothing (cli-contract §3), so trying is the cheapest and only reliable check — the
   * extension does not read Claude Code's trust store (R-602).
   */
  private async waitForTrust(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    token: vscode.CancellationToken,
    state: PanelState,
    terminal: vscode.Terminal,
    cwd: string,
  ): Promise<void> {
    let stopped = false;
    const waiting = { terminal, stop: () => (stopped = true) };
    state.waiting = waiting;
    void panel.webview.postMessage({
      type: 'waiting',
      status: vscode.l10n.t('Waiting for you to accept the trust prompt in the terminal…'),
      detail: vscode.l10n.t('This session starts by itself once Claude Code trusts {0}.', cwd),
    });

    const deadline = Date.now() + WAIT_LIMIT_MINUTES * 60_000;
    let note: string | undefined;
    try {
      for (;;) {
        await sleep(WAIT_INTERVAL_MS);
        if (stopped || state.disposed) {
          return;
        }
        // Read before the attempt: a terminal that ended earlier gets one last try, not a verdict.
        const terminalEnded = terminal.exitStatus !== undefined;
        const outcome = await this.run(document, panel, token, state, { userAsked: true, quiet: true });
        if (outcome === 'opened') {
          // The helper did its one job. Left open it would be an idle interactive session that looks
          // like the user's own, so it goes — unless the user already closed it.
          if (terminal.exitStatus === undefined) {
            terminal.dispose();
          }
          return;
        }
        if (outcome === 'failed' || stopped || state.disposed) {
          // A different failure is already on screen, or the user stopped waiting.
          return;
        }
        if (terminalEnded) {
          note = vscode.l10n.t('The terminal closed before the folder was trusted.');
          break;
        }
        if (Date.now() >= deadline) {
          note = vscode.l10n.t('Stopped waiting after {0} minutes.', WAIT_LIMIT_MINUTES);
          break;
        }
      }
    } finally {
      if (state.waiting === waiting) {
        state.waiting = undefined;
      }
    }

    if (state.error && !state.disposed) {
      await this.showError(panel, state, state.error, note);
    }
  }

  private stopWaiting(panel: vscode.WebviewPanel, state: PanelState): void {
    if (!state.waiting) {
      return;
    }
    state.waiting.stop();
    state.waiting = undefined;
    if (state.error) {
      void this.showError(panel, state, state.error);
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
      /** The fix, as a runnable command. Its button is primary, and Try again becomes secondary. */
      fix?: { explanation: string; command: string; where: string; label: string };
    } = {},
  ): void {
    void panel.webview.postMessage({
      type: 'error',
      message,
      detail: options.detail,
      command: options.command,
      output: options.output,
      fix: options.fix,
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
  h2 { font-size: .95rem; font-weight: 600; margin: 0 0 .35rem; }
  .path { color: var(--vscode-descriptionForeground); font-size: .9rem; margin-bottom: 1.5rem; }
  .status { margin: 0 0 1rem; }
  .command { font-family: var(--vscode-editor-font-family); font-size: .85rem;
             color: var(--vscode-descriptionForeground); white-space: pre-wrap; word-break: break-all;
             border-left: 2px solid var(--vscode-panel-border); padding-left: .75rem; margin: 1rem 0; }
  .error { color: var(--vscode-errorForeground); }
  .output { font-family: var(--vscode-editor-font-family); font-size: .85rem; white-space: pre-wrap;
            word-break: break-word; border-left: 2px solid var(--vscode-errorForeground);
            padding-left: .75rem; margin: 1rem 0; }
  .fix { margin: 1.5rem 0; padding: .9rem 1rem; border-left: 3px solid var(--vscode-button-background);
         background: var(--vscode-textBlockQuote-background); }
  .fix p { margin: 0 0 .6rem; }
  .fix-command { font-family: var(--vscode-editor-font-family); font-size: .9rem; white-space: pre-wrap;
                 word-break: break-all; }
  .fix-where { color: var(--vscode-descriptionForeground); font-size: .85rem; margin-bottom: .75rem; }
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
<section class="fix" id="fix" hidden>
  <h2>${escapeHtml(vscode.l10n.t('Fix'))}</h2>
  <p id="fixText"></p>
  <div class="fix-command" id="fixCommand"></div>
  <div class="fix-where" id="fixWhere"></div>
  <button id="fixRun"></button>
</section>
<p class="detail" id="detail" hidden></p>
<div class="actions" id="actions" hidden>
  <button id="retry"></button>
  <button id="openAsText" class="secondary" hidden>${escapeHtml(vscode.l10n.t('Open as text'))}</button>
  <button id="showOutput" class="secondary">${escapeHtml(vscode.l10n.t('Show log'))}</button>
</div>
<div class="actions" id="waitActions" hidden>
  <button id="showTerminal">${escapeHtml(vscode.l10n.t('Show terminal'))}</button>
  <button id="stopWaiting" class="secondary">${escapeHtml(vscode.l10n.t('Stop waiting'))}</button>
</div>
<script nonce="${nonce}">
  const vscodeApi = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const status = $('status');
  const command = $('command');
  const output = $('output');
  const fix = $('fix');
  const detail = $('detail');
  const actions = $('actions');
  const waitActions = $('waitActions');
  const retry = $('retry');
  const openAsText = $('openAsText');
  const post = (type) => vscodeApi.postMessage({ type });

  retry.addEventListener('click', () => {
    actions.hidden = true;
    status.className = 'status';
    post('retry');
  });
  $('fixRun').addEventListener('click', () => post('runFix'));
  $('showTerminal').addEventListener('click', () => post('showTerminal'));
  $('stopWaiting').addEventListener('click', () => post('stopWaiting'));
  openAsText.addEventListener('click', () => post('openAsText'));
  $('showOutput').addEventListener('click', () => post('showOutput'));

  function showDetail(text) {
    detail.textContent = text || '';
    detail.hidden = !text;
  }

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (message.type === 'status') {
      status.textContent = message.status;
      status.className = 'status';
      output.hidden = true;
      fix.hidden = true;
      showDetail('');
      actions.hidden = true;
      waitActions.hidden = true;
      command.textContent = message.command || '';
      command.hidden = !message.command;
      return;
    }
    if (message.type === 'waiting') {
      status.textContent = message.status;
      status.className = 'status';
      output.hidden = true;
      fix.hidden = true;
      showDetail(message.detail);
      actions.hidden = true;
      waitActions.hidden = false;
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
      if (message.fix) {
        $('fixText').textContent = message.fix.explanation;
        $('fixCommand').textContent = message.fix.command;
        $('fixWhere').textContent = message.fix.where;
        $('fixRun').textContent = message.fix.label;
      }
      fix.hidden = !message.fix;
      showDetail(message.detail);
      retry.textContent = message.retryLabel;
      retry.className = message.fix ? 'secondary' : '';
      openAsText.hidden = !message.showOpenAsText;
      waitActions.hidden = true;
      actions.hidden = false;
    }
  });
</script>`;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
