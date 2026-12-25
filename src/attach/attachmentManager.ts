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
 * Startup therefore has two halves (R-134). Adoption takes over the terminals VS Code kept, by name.
 * Every recorded session it could not account for is then attached again in its old editor group, and
 * the empty shell VS Code may have left in its tab is closed (#8). With
 * `terminal.integrated.enablePersistentSessions` off, only the second half has anything to do.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { config } from '../config';
import { uniqueTerminalName } from '../core/names';
import { renderCommand } from '../core/argv';
import {
  findReplacements,
  isPlainShell,
  parseRecords,
  type RecordedAttachment,
  type TabFacts,
  type TabPosition,
} from '../core/restore';
import type { ClaudeCli } from '../claude/cli';
import { describe, type Logger } from '../log';
import { AttachLocks } from './attachLocks';

export type Attachment = {
  /** The session reference: `<sandbox>/<id>` for one in a Docker sandbox. The key of everything here. */
  jobId: string;
  fileUri: vscode.Uri;
  fileKey: string;
  terminalName: string;
  terminal: vscode.Terminal;
  /** True when this attachment was picked up after a window reload rather than created. */
  adopted: boolean;
  /** Its editor tab's last known place. Undefined while it is in the panel or has no tab yet. */
  position?: TabPosition;
};

type OpenTarget = { uri: vscode.Uri; jobId: string; label: string };

/** What {@link AttachmentManager.restoreMissing} asks the rest of the extension. */
export type RestoreChecks = {
  /** The job a file is bound to now; undefined when the file is gone or unbound. */
  boundJob(file: vscode.Uri): Promise<string | undefined>;
  /** Whether the supervisor lists the job; undefined when that could not be read (R-502). */
  listed(jobId: string): Promise<boolean | undefined>;
};

const STATE_KEY = 'sessionFiles.attachments';
const DETACH_KEY = '\x1a';
const DETACH_TIMEOUT_MS = 2_000;
/** How long an adopted terminal may take to say which shell it runs. Observed: ≤ 3 s (S-2, S-12). */
const LIVENESS_TIMEOUT_MS = 15_000;
/** VS Code may still be handing over terminals when the extension starts; give it this long. */
const RESTORE_GRACE_MS = 1_500;
const ATTACH_ICON = new vscode.ThemeIcon('comment-discussion');

export class AttachmentManager implements vscode.Disposable {
  private readonly byJob = new Map<string, Attachment>();
  /**
   * Records with no live terminal that must stay in `workspaceState`: sessions still to be restored,
   * and sessions whose terminal closed because the window is closing. The latter are exactly the ones
   * the next start has to bring back.
   */
  private readonly retained = new Map<string, RecordedAttachment>();
  /** Opens in progress, so that a restore and a click on the file never create two clients. */
  private readonly opening = new Map<string, Promise<vscode.Terminal>>();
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
      vscode.window.tabGroups.onDidChangeTabs(() => this.trackPositions()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.trackPositions()),
    );
  }

  /**
   * R-134. Called once on activation, before anything else can create a terminal, so an adopted
   * terminal is never shadowed by a second attach to the same job. What it cannot account for is kept
   * for {@link restoreMissing}.
   */
  async adoptExisting(): Promise<void> {
    const persisted = parseRecords(this.context.workspaceState.get(STATE_KEY));
    if (persisted.length === 0) {
      return;
    }
    if (!config.persistentSessionsEnabled()) {
      // R-134b: VS Code did not keep the processes, so there is nothing to adopt.
      this.log.info('terminal.integrated.enablePersistentSessions is off: not adopting, will re-attach');
      for (const record of persisted) {
        this.retained.set(record.jobId, record);
      }
      return;
    }

    const claimed = new Set<string>();
    for (const record of persisted) {
      const terminal = vscode.window.terminals.find(
        (candidate) => candidate.name === record.terminalName && !claimed.has(candidate.name),
      );
      if (!terminal || terminal.exitStatus !== undefined) {
        this.log.info(`no surviving terminal named "${record.terminalName}" for job ${record.jobId}`);
        this.retained.set(record.jobId, record);
        continue;
      }
      claimed.add(terminal.name);
      this.adopt(record, terminal);
    }

    this.trackPositions();
    await this.persist();
    this.publish();
  }

  private adopt(record: RecordedAttachment, terminal: vscode.Terminal): void {
    const fileUri = vscode.Uri.parse(record.file);
    this.retained.delete(record.jobId);
    this.byJob.set(record.jobId, {
      jobId: record.jobId,
      fileUri,
      fileKey: fileUri.toString(),
      terminalName: terminal.name,
      terminal,
      adopted: true,
      position: record.position,
    });
    void this.locks.claim(record.jobId, terminal.name);
    this.log.info(`adopted terminal "${terminal.name}" for job ${record.jobId}`);
    this.watchLiveness(terminal, record.jobId);
  }

  /**
   * R-134c. `Terminal.state.shell` is *eventually* consistent — it is empty immediately after a reload
   * and fills in later — so liveness is observed through the change event, never sampled once. An
   * adopted terminal that turns out to run a plain shell is VS Code's stand-in under our name: it is
   * replaced by a fresh attach. One that never says is kept, since silence proves nothing.
   */
  private watchLiveness(terminal: vscode.Terminal, jobId: string): void {
    const settled = (): boolean => {
      const { shell } = terminal.state as { shell?: string };
      if (shell === undefined) {
        return false;
      }
      this.log.debug(`adopted terminal "${terminal.name}" (job ${jobId}) runs ${shell}`);
      if (isPlainShell(shell)) {
        void this.replaceStandIn(terminal, jobId);
      }
      return true;
    };
    if (settled()) {
      return;
    }
    const stop = (): void => {
      clearTimeout(timer);
      subscription.dispose();
    };
    const subscription = vscode.window.onDidChangeTerminalState((changed) => {
      if (changed === terminal && settled()) {
        stop();
      }
    });
    const timer = setTimeout(() => {
      this.log.debug(`adopted terminal "${terminal.name}" (job ${jobId}) did not report its shell; keeping it`);
      stop();
    }, LIVENESS_TIMEOUT_MS);
    this.disposables.push({ dispose: stop });
  }

  private async replaceStandIn(terminal: vscode.Terminal, jobId: string): Promise<void> {
    const attachment = this.byJob.get(jobId);
    if (attachment?.terminal !== terminal) {
      return;
    }
    this.log.info(`terminal "${terminal.name}" came back as a plain shell; attaching job ${jobId} again`);
    this.byJob.delete(jobId);
    const record = this.recordOf(attachment);
    this.retained.set(jobId, record);
    try {
      await this.reattach(record, attachment.terminalName);
      terminal.dispose();
    } catch (error) {
      this.log.warn(`could not re-attach job ${jobId}: ${describe(error)}`);
      this.publish();
    }
  }

  /**
   * The second half of R-134: every recorded session without a terminal gets a fresh attach, in the
   * background and in its old editor group. Unlike adoption this starts processes, but only for sessions
   * that were open when the window closed.
   *
   * A record is dropped, not restored, when its file no longer points at the job, when the supervisor
   * no longer lists the job, or when another window has it: restoring must never evict a viewer.
   */
  async restoreMissing(checks: RestoreChecks): Promise<void> {
    if (this.retained.size === 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, RESTORE_GRACE_MS));

    const persistent = config.persistentSessionsEnabled();
    const lost: RecordedAttachment[] = [];
    for (const record of [...this.retained.values()]) {
      const late = persistent
        ? vscode.window.terminals.find(
            (terminal) =>
              terminal.name === record.terminalName &&
              terminal.exitStatus === undefined &&
              !this.attachmentForTerminal(terminal),
          )
        : undefined;
      if (this.byJob.has(record.jobId)) {
        this.retained.delete(record.jobId);
      } else if (late) {
        this.adopt(record, late);
      } else {
        lost.push(record);
      }
    }

    // Matched before anything is opened: every new tab shifts the positions after it.
    const attachedNames = new Set([...this.byJob.values()].map((attachment) => attachment.terminalName));
    const standIns = persistent ? findReplacements(lost, editorTabs(), attachedNames) : new Map<string, never>();

    for (const record of lost) {
      try {
        const reason = await this.whyNotRestore(record, checks);
        if (reason) {
          this.log.info(`not restoring "${record.terminalName}" (job ${record.jobId}): ${reason}`);
          this.retained.delete(record.jobId);
        } else {
          await this.reattach(record);
          this.log.info(`restored job ${record.jobId} in terminal "${record.terminalName}"`);
        }
        // After the attach, so that closing the shell cannot empty and remove the editor group.
        const standIn = standIns.get(record.jobId);
        if (standIn) {
          this.log.info(`closing the empty shell left in place of "${record.terminalName}"`);
          await vscode.window.tabGroups.close(standIn.tab, true);
        }
      } catch (error) {
        // The record stays, so the next start tries again.
        this.log.warn(`could not restore "${record.terminalName}" (job ${record.jobId}): ${describe(error)}`);
      }
    }
    await this.persist();
    this.publish();
  }

  private async whyNotRestore(record: RecordedAttachment, checks: RestoreChecks): Promise<string | undefined> {
    if ((await checks.boundJob(vscode.Uri.parse(record.file))) !== record.jobId) {
      return 'its file is gone or points at another session';
    }
    if ((await checks.listed(record.jobId)) === false) {
      return 'Claude Code no longer lists it';
    }
    if (await this.locks.isHeldElsewhere(record.jobId)) {
      return 'another window is attached to it';
    }
    return undefined;
  }

  private reattach(record: RecordedAttachment, reusableName?: string): Promise<vscode.Terminal> {
    return this.open(
      { uri: vscode.Uri.parse(record.file), jobId: record.jobId, label: record.terminalName },
      { viewColumn: record.position?.viewColumn, preserveFocus: true, reusableName },
    );
  }

  /** Keeps each attachment's recorded place current, so a crash at any moment leaves the right one. */
  private trackPositions(): void {
    const tabs = editorTabs();
    let moved = false;
    for (const attachment of this.byJob.values()) {
      const tab = tabs.find((candidate) => candidate.isTerminal && candidate.label === attachment.terminalName);
      if (!tab) {
        // Not news: it may not exist yet, or the window may be closing.
        continue;
      }
      const { viewColumn, index, groupSize } = tab;
      const old = attachment.position;
      if (viewColumn !== old?.viewColumn || index !== old.index || groupSize !== old.groupSize) {
        attachment.position = { viewColumn, index, groupSize };
        moved = true;
      }
    }
    if (moved) {
      void this.persist();
    }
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
   * Reveal the existing attachment, or create one. R-160: opening a session that is already attached
   * focuses the terminal it already has — it never opens a second client, because the second client
   * would silently evict the first.
   */
  async open(
    target: OpenTarget,
    options: { viewColumn?: vscode.ViewColumn; preserveFocus?: boolean; reusableName?: string } = {},
  ): Promise<vscode.Terminal> {
    // No await before `opening` is set, or two calls in the same tick would both get past this.
    const existing = this.byJob.get(target.jobId)?.terminal ?? this.opening.get(target.jobId);
    if (existing) {
      const terminal = await existing;
      terminal.show(options.preserveFocus ?? false);
      return terminal;
    }
    const opening = this.create(target, options).finally(() => this.opening.delete(target.jobId));
    this.opening.set(target.jobId, opening);
    return opening;
  }

  private async create(
    target: OpenTarget,
    options: { viewColumn?: vscode.ViewColumn; preserveFocus?: boolean; reusableName?: string },
  ): Promise<vscode.Terminal> {
    const preserveFocus = options.preserveFocus ?? false;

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
    const taken = this.takenNames();
    if (options.reusableName !== undefined) {
      // The terminal that has it is about to be closed.
      taken.delete(options.reusableName);
    }
    const name = uniqueTerminalName(target.label, path.basename(path.dirname(target.uri.fsPath)), taken);
    const cwd = path.dirname(target.uri.fsPath);

    const terminal = vscode.window.createTerminal({
      name,
      shellPath: executable,
      shellArgs: args,
      cwd,
      iconPath: ATTACH_ICON,
      location: { viewColumn: options.viewColumn ?? vscode.ViewColumn.Active, preserveFocus },
      // Transient terminals are not restored, which would defeat adoption entirely (R-134).
      isTransient: false,
      message: `\x1b[2m${renderCommand(executable, args)}\x1b[0m`,
    });

    this.retained.delete(target.jobId);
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

    terminal.show(preserveFocus);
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
    const status = terminal.exitStatus;
    this.byJob.delete(attachment.jobId);
    if (status?.reason === vscode.TerminalExitReason.Shutdown) {
      // The window is closing, not the tab. The record is what the next start restores from (#8).
      this.retained.set(attachment.jobId, this.recordOf(attachment));
      this.locks.releaseNow(attachment.jobId);
    } else {
      void this.locks.release(attachment.jobId);
    }
    void this.persist();
    this.publish();

    // The exit status is logged for support and deliberately not interpreted: code 0 / reason 3 means
    // detach, eviction and self-exit alike (V-9).
    this.log.info(
      `terminal "${attachment.terminalName}" closed (code=${status?.code ?? 'n/a'} reason=${status?.reason ?? 'n/a'}); ` +
        `the session of job ${attachment.jobId} is not affected`,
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
    const records = [...this.byJob.values()].map((attachment) => this.recordOf(attachment));
    await this.context.workspaceState.update(STATE_KEY, [...records, ...this.retained.values()]);
  }

  private recordOf(attachment: Attachment): RecordedAttachment {
    return {
      file: attachment.fileKey,
      jobId: attachment.jobId,
      terminalName: attachment.terminalName,
      ...(attachment.position ? { position: attachment.position } : {}),
    };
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

/** Every editor tab, flattened, with the facts {@link findReplacements} decides on. */
function editorTabs(): (TabFacts & { tab: vscode.Tab })[] {
  return vscode.window.tabGroups.all.flatMap((group) =>
    group.tabs.map((tab, index) => ({
      tab,
      viewColumn: group.viewColumn,
      index,
      label: tab.label,
      groupSize: group.tabs.length,
      isTerminal: tab.input instanceof vscode.TabInputTerminal,
    })),
  );
}
