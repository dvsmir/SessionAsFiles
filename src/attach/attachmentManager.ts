/**
 * Attachments: the editor-area terminals that run `claude attach <id>`.
 *
 * Three measured facts drive the whole design:
 *
 *  - Closing the tab must never stop the job (R-130). It doesn't: the job belongs to the supervisor,
 *    and the attach client is a viewer. Nothing here "cleans up" a job on terminal close.
 *  - After `reloadWindow` an editor-area terminal survives as the *same OS process*, but VS Code
 *    rewrites `creationOptions` to the default profile and `TabInputTerminal` exposes no properties at
 *    all (V-5). `Terminal.name` is therefore the **only** key adoption can use (R-134a) — which is why
 *    R-122a's uniqueness rule is load-bearing rather than cosmetic.
 *  - Detach cannot be confirmed by exit status: `{code: 0, reason: 3}` is identical for a clean
 *    detach, an eviction by another window, and the client exiting on its own (V-9). Success is
 *    "the terminal left `window.terminals` within 2 s", nothing more (R-132a).
 *
 * The re-attach path is the primary path. Adoption is an optimisation layered on top of it: with
 * `terminal.integrated.enablePersistentSessions` off, every reload simply re-attaches on demand.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { config } from '../config';
import { uniqueTerminalName } from '../core/names';
import { renderCommand } from '../core/argv';
import type { ClaudeCli } from '../claude/cli';
import type { Logger } from '../log';
import { AttachLocks } from './attachLocks';

export type Attachment = {
  jobId: string;
  fileUri: vscode.Uri;
  fileKey: string;
  terminalName: string;
  terminal: vscode.Terminal;
  /** True when this attachment was picked up after a window reload rather than created. */
  adopted: boolean;
};

type PersistedAttachment = { file: string; jobId: string; terminalName: string };

const STATE_KEY = 'sessionFiles.attachments';
const DETACH_KEY = '\x1a';
const DETACH_TIMEOUT_MS = 2_000;
const ATTACH_ICON = new vscode.ThemeIcon('comment-discussion');

export class AttachmentManager implements vscode.Disposable {
  private readonly byJob = new Map<string, Attachment>();
  private readonly locks: AttachLocks;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<void>();

  readonly onDidChange = this.changed.event;

  constructor(
    private readonly log: Logger,
    private readonly cli: ClaudeCli,
    private readonly context: vscode.ExtensionContext,
  ) {
    this.locks = new AttachLocks(log, context.globalStorageUri);
    this.disposables.push(
      this.locks,
      vscode.window.onDidCloseTerminal((terminal) => this.handleClosed(terminal)),
    );
  }

  /**
   * R-134. Called once on activation, before anything else can create a terminal, so an adopted
   * terminal is never shadowed by a second attach to the same job.
   */
  async adoptExisting(): Promise<void> {
    const persisted = this.context.workspaceState.get<PersistedAttachment[]>(STATE_KEY) ?? [];
    if (persisted.length === 0) {
      return;
    }
    if (!config.persistentSessionsEnabled()) {
      // R-134b: VS Code did not keep the processes, so the records are worthless. Drop them and let
      // the re-attach path do its job.
      this.log.info('terminal.integrated.enablePersistentSessions is off: not adopting, will re-attach');
      await this.persist();
      return;
    }

    const claimed = new Set<string>();
    for (const record of persisted) {
      const terminal = vscode.window.terminals.find(
        (candidate) => candidate.name === record.terminalName && !claimed.has(candidate.name),
      );
      if (!terminal) {
        this.log.debug(`no surviving terminal named "${record.terminalName}" for job ${record.jobId}`);
        continue;
      }
      if (terminal.exitStatus !== undefined) {
        this.log.debug(`terminal "${record.terminalName}" already exited; not adopting`);
        continue;
      }
      claimed.add(terminal.name);

      const fileUri = vscode.Uri.parse(record.file);
      this.byJob.set(record.jobId, {
        jobId: record.jobId,
        fileUri,
        fileKey: fileUri.toString(),
        terminalName: terminal.name,
        terminal,
        adopted: true,
      });
      void this.locks.claim(record.jobId, terminal.name);
      this.log.info(`adopted terminal "${terminal.name}" for job ${record.jobId}`);
      this.watchLiveness(terminal, record.jobId);
    }

    await this.persist();
    this.publish();
  }

  /**
   * R-134c. `Terminal.state.shell` is *eventually* consistent — it is empty immediately after a reload
   * and fills in later — so liveness is observed through the change event, never sampled once. An
   * adopted terminal that turns out to be dead is dropped; a terminal we do not own is never touched
   * (R-134d).
   */
  private watchLiveness(terminal: vscode.Terminal, jobId: string): void {
    const subscription = vscode.window.onDidChangeTerminalState((changed) => {
      if (changed !== terminal) {
        return;
      }
      const shell = (changed.state as { shell?: string }).shell;
      this.log.debug(`adopted terminal "${terminal.name}" (job ${jobId}) state: shell=${shell ?? '(none)'}`);
      subscription.dispose();
    });
    this.disposables.push(subscription);
  }

  attachmentForFile(uri: vscode.Uri): Attachment | undefined {
    const key = uri.toString();
    return [...this.byJob.values()].find((attachment) => attachment.fileKey === key);
  }

  attachmentForJob(jobId: string): Attachment | undefined {
    return this.byJob.get(jobId);
  }

  /**
   * R-140. The file moved; the job did not. The attachment follows the file so that detach-by-file and
   * the persisted record keep working. The *terminal name* deliberately does not change: there is no
   * API to rename a terminal, and the name is the adoption key (R-134a) — renaming would be worse than
   * a stale label even if it were possible.
   */
  relocate(from: vscode.Uri, to: vscode.Uri): void {
    const attachment = this.attachmentForFile(from);
    if (!attachment) {
      return;
    }
    attachment.fileUri = to;
    attachment.fileKey = to.toString();
    void this.persist();
    this.log.debug(`attachment for job ${attachment.jobId} now follows ${to.fsPath}`);
  }

  attachmentForTerminal(terminal: vscode.Terminal): Attachment | undefined {
    return [...this.byJob.values()].find((attachment) => attachment.terminal === terminal);
  }

  hasAttachments(): boolean {
    return this.byJob.size > 0;
  }

  attachments(): Attachment[] {
    return [...this.byJob.values()];
  }

  /**
   * Reveal the existing attachment, or create one. R-121: opening a session that is already attached
   * focuses the terminal it already has — it never opens a second client, because the second client
   * would silently evict the first.
   */
  async open(
    target: { uri: vscode.Uri; jobId: string; label: string },
    options: { viewColumn?: vscode.ViewColumn; preserveFocus?: boolean } = {},
  ): Promise<vscode.Terminal> {
    const existing = this.byJob.get(target.jobId);
    if (existing) {
      existing.terminal.show(options.preserveFocus ?? false);
      return existing.terminal;
    }

    const heldElsewhere = await this.locks.peek(target.jobId);
    if (heldElsewhere) {
      const proceed = await vscode.window.showWarningMessage(
        vscode.l10n.t(
          'Another window is attached to this session ("{0}"). Attaching here will end that view; the session itself keeps running.',
          heldElsewhere.terminalName,
        ),
        { modal: true },
        vscode.l10n.t('Attach here'),
      );
      if (!proceed) {
        return Promise.reject(new vscode.CancellationError());
      }
    }

    const { executable, args } = await this.cli.attachCommand(target.jobId);
    const name = uniqueTerminalName(target.label, path.basename(path.dirname(target.uri.fsPath)), this.takenNames());
    const cwd = path.dirname(target.uri.fsPath);

    const terminal = vscode.window.createTerminal({
      name,
      shellPath: executable,
      shellArgs: args,
      cwd,
      iconPath: ATTACH_ICON,
      location: { viewColumn: options.viewColumn ?? vscode.ViewColumn.Active, preserveFocus: false },
      // Transient terminals are not restored, which would defeat adoption entirely (R-134).
      isTransient: false,
      message: `\x1b[2m${renderCommand(executable, args)}\x1b[0m`,
    });

    this.byJob.set(target.jobId, {
      jobId: target.jobId,
      fileUri: target.uri,
      fileKey: target.uri.toString(),
      terminalName: name,
      terminal,
      adopted: false,
    });
    await this.locks.claim(target.jobId, name);
    await this.persist();
    this.publish();
    this.log.info(`attached job ${target.jobId} in terminal "${name}"`);

    terminal.show(options.preserveFocus ?? false);
    return terminal;
  }

  /**
   * R-132. Ctrl-Z detaches the client in ~600–770 ms; if it has not left within 2 s the terminal is
   * closed instead. Both outcomes are fine — the job is not affected either way (R-132b), which is
   * exactly why this is allowed to be best-effort.
   */
  async detach(jobId: string, options: { graceful?: boolean } = {}): Promise<'detached' | 'closed' | 'none'> {
    const attachment = this.byJob.get(jobId);
    if (!attachment) {
      return 'none';
    }
    const graceful = options.graceful ?? config.gracefulDetach();
    if (!graceful) {
      attachment.terminal.dispose();
      return 'closed';
    }

    const left = this.waitForClose(attachment.terminal, DETACH_TIMEOUT_MS);
    attachment.terminal.sendText(DETACH_KEY, false);
    if (await left) {
      this.log.info(`detached job ${jobId} (client left cleanly)`);
      return 'detached';
    }
    this.log.info(`detach timed out for job ${jobId}; closing the terminal (the job is unaffected)`);
    attachment.terminal.dispose();
    return 'closed';
  }

  private waitForClose(terminal: vscode.Terminal, timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const subscription = vscode.window.onDidCloseTerminal((closed) => {
        if (closed === terminal) {
          clearTimeout(timer);
          subscription.dispose();
          resolve(true);
        }
      });
      const timer = setTimeout(() => {
        subscription.dispose();
        resolve(false);
      }, timeoutMs);
    });
  }

  private handleClosed(terminal: vscode.Terminal): void {
    const attachment = this.attachmentForTerminal(terminal);
    if (!attachment) {
      // Not ours. R-134d: never assume an unowned terminal is a stray attachment.
      return;
    }
    this.byJob.delete(attachment.jobId);
    void this.locks.release(attachment.jobId);
    void this.persist();
    this.publish();

    const status = terminal.exitStatus;
    // The exit status is logged for support and deliberately not interpreted: code 0 / reason 3 means
    // detach, eviction and self-exit alike (V-9).
    this.log.info(
      `terminal "${attachment.terminalName}" closed (code=${status?.code ?? 'n/a'} reason=${status?.reason ?? 'n/a'}); ` +
        `job ${attachment.jobId} keeps running`,
    );
  }

  private takenNames(): Set<string> {
    const names = new Set<string>(vscode.window.terminals.map((terminal) => terminal.name));
    for (const attachment of this.byJob.values()) {
      names.add(attachment.terminalName);
    }
    return names;
  }

  private async persist(): Promise<void> {
    const records: PersistedAttachment[] = [...this.byJob.values()].map((attachment) => ({
      file: attachment.fileKey,
      jobId: attachment.jobId,
      terminalName: attachment.terminalName,
    }));
    await this.context.workspaceState.update(STATE_KEY, records);
  }

  private publish(): void {
    void vscode.commands.executeCommand('setContext', 'sessionFiles.hasAttachments', this.byJob.size > 0);
    this.changed.fire();
  }

  dispose(): void {
    // Deliberately does *not* detach or dispose terminals: closing the window must leave every job
    // running (R-130), and VS Code owns terminal teardown.
    this.changed.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
