/**
 * Attention: what the user has and has not seen, and the toasts that follow from it (R-307,
 * R-330…R-333). The prominent half of the indicator design: the Explorer dot says a session is
 * running; this component says — once, when it happens — that one of them has stopped running
 * because it wants you, and then goes quiet again as soon as you have looked.
 *
 * Two facts are kept per session file, both in `workspaceState` so a reload changes nothing:
 *  - the last *informed* state, so a toast fires only on a real transition (R-330, R-333);
 *  - the state the file was in when the user last looked at it, so a badge that has been read stays
 *    read after a reload (R-307).
 *
 * "Looked at" means: the session's terminal became the active one in a focused window (opening it,
 * switching to its tab, or the window regaining focus on it), or the user peeked at its logs. A state
 * change that happens while the terminal is on screen is seen the moment it happens — which is also
 * why it gets no toast (R-330).
 *
 * Toasts keep three more rules: more than two in five seconds collapse into one summary (R-332);
 * mute is per file and lifts by itself when the file is bound to a different job (R-331); and
 * `unbound`, `dangling` and `unknown` are never a previous state, so the first poll after activation
 * announces nothing.
 */

import * as vscode from 'vscode';

import { config } from '../config';
import type { DerivedState } from '../core/derive';
import { clipQuote } from '../core/peek';
import {
  announces,
  coalesce,
  COALESCE_WINDOW_MS,
  countKinds,
  isInformed,
  reconcileViewed,
  type Announcement,
} from '../core/transitions';
import type { Logger } from '../log';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import type { AttachmentManager } from '../attach/attachmentManager';

const LAST_STATE_KEY = 'sessionFiles.notifications.seen';
const MUTED_KEY = 'sessionFiles.notifications.muted';
const VIEWED_KEY = 'sessionFiles.attention.viewed';
/** One poll updates many entries in one event; a short debounce turns that into one batch. */
const FLUSH_DEBOUNCE_MS = 250;

/** What a toast needs to know about a session, captured when the transition happened. */
type Subject = { key: string; uri: vscode.Uri; label: string; id?: string; needs?: string };

export class AttentionTracker implements vscode.Disposable {
  /** Last informed state per file — the "previous" side of a transition (R-330). */
  private lastState: Record<string, DerivedState>;
  /** File key → the job id that was muted. A different id on the same file lifts the mute. */
  private muted: Record<string, string>;
  /** File key → the state the file was in when the user last looked at it (R-307). */
  private viewed: Record<string, DerivedState>;
  private pending: Announcement<Subject>[] = [];
  private flushTimer: NodeJS.Timeout | undefined;
  private shownAt: number[] = [];
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly log: Logger,
    private readonly registry: SessionRegistry,
    private readonly attachments: AttachmentManager,
    private readonly context: vscode.ExtensionContext,
  ) {
    this.lastState = { ...(context.workspaceState.get<Record<string, DerivedState>>(LAST_STATE_KEY) ?? {}) };
    this.muted = { ...(context.workspaceState.get<Record<string, string>>(MUTED_KEY) ?? {}) };
    this.viewed = { ...(context.workspaceState.get<Record<string, DerivedState>>(VIEWED_KEY) ?? {}) };
    this.disposables.push(
      registry.onDidChange((uris) => this.observe(uris)),
      vscode.window.onDidChangeActiveTerminal(() => this.markActiveSeen()),
      vscode.window.onDidChangeWindowState((state) => {
        if (state.focused) {
          this.markActiveSeen();
        }
      }),
    );
  }

  private observe(uris: readonly vscode.Uri[]): void {
    let dirty = false;
    const restore: vscode.Uri[] = [];

    for (const uri of uris) {
      const key = uri.toString();
      const entry = this.registry.get(uri);
      if (!entry) {
        // The file is gone; so is anything remembered about it.
        if (key in this.lastState || key in this.muted || key in this.viewed) {
          delete this.lastState[key];
          delete this.muted[key];
          delete this.viewed[key];
          dirty = true;
        }
        continue;
      }

      const state = entry.derived.state;
      if (!isInformed(state)) {
        // `dangling` between activation and the first poll, `unbound`, `unknown`: nothing to learn,
        // and recording it would turn the first real poll into a transition (R-333).
        continue;
      }

      // R-307. On screen counts as seen the moment it happens; a remembered match after a reload
      // restores the flag the reload dropped; a state the user has not looked at forgets the memory.
      const onScreen = this.isOnScreen(entry);
      const outcome = reconcileViewed(this.viewed[key], state, entry.seen || onScreen);
      if (outcome.viewed !== this.viewed[key]) {
        if (outcome.viewed === undefined) {
          delete this.viewed[key];
        } else {
          this.viewed[key] = outcome.viewed;
        }
        dirty = true;
      }
      if (!entry.seen && (outcome.restore || onScreen)) {
        restore.push(uri);
      }

      if (this.muted[key] !== undefined && entry.id !== undefined && this.muted[key] !== entry.id) {
        delete this.muted[key];
        dirty = true;
      }

      const previous = this.lastState[key];
      const kind = announces(previous, state, config.notifications(uri));
      if (previous !== state) {
        this.lastState[key] = state;
        dirty = true;
      }
      if (kind === undefined) {
        continue;
      }
      if (this.muted[key] !== undefined) {
        this.log.debug(`notification for ${entry.label} (${kind}) suppressed: muted`);
        continue;
      }
      if (onScreen) {
        // R-330: the question is already in front of the user.
        this.log.debug(`notification for ${entry.label} (${kind}) suppressed: terminal is active`);
        continue;
      }
      this.pending.push({
        item: { key, uri: entry.uri, label: entry.label, id: entry.id, needs: entry.facts.needs },
        kind,
      });
    }

    if (dirty) {
      void this.persist();
    }
    // After the loop: each call fires a registry change, which re-enters `observe` for that one URI
    // with `seen` already true, so the memory is confirmed and nothing loops.
    for (const uri of restore) {
      this.registry.markSeen(uri);
    }
    if (this.pending.length > 0) {
      this.scheduleFlush();
    }
  }

  /** The session whose terminal the user is looking at right now, if it is one of ours (R-307). */
  private markActiveSeen(): void {
    const terminal = vscode.window.activeTerminal;
    if (!terminal || !vscode.window.state.focused) {
      return;
    }
    const attachment = this.attachments.attachmentForTerminal(terminal);
    if (!attachment) {
      return;
    }
    const entry = this.registry.get(attachment.fileUri);
    if (entry && isInformed(entry.derived.state)) {
      // The registry fires, `observe` sees `seen: true` and records what was looked at.
      this.registry.markSeen(entry.uri);
    }
  }

  private isOnScreen(entry: SessionEntry): boolean {
    if (!entry.id || !vscode.window.state.focused) {
      return false;
    }
    const attachment = this.attachments.attachmentForJob(entry.id);
    return attachment !== undefined && vscode.window.activeTerminal === attachment.terminal;
  }

  private scheduleFlush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flush();
    }, FLUSH_DEBOUNCE_MS);
  }

  private flush(): void {
    const now = Date.now();
    this.shownAt = this.shownAt.filter((at) => now - at < COALESCE_WINDOW_MS);
    const batch = this.pending;
    this.pending = [];

    const plan = coalesce(batch, this.shownAt.length);
    for (const announcement of plan.individual) {
      this.shownAt.push(now);
      void this.toast(announcement);
    }
    if (plan.summary) {
      this.shownAt.push(now);
      void this.summaryToast(plan.summary);
    }
  }

  private async toast({ item, kind }: Announcement<Subject>): Promise<void> {
    // R-331: the message says who is waiting and for what, and each action names what happens. The first
    // one is the primary button: for a failure that is the output, because it says why.
    const mute = vscode.l10n.t("Don't notify for this session");
    let open = vscode.l10n.t('Open');
    let show = vscode.l10n.t('Show output');

    let choice: string | undefined;
    switch (kind) {
      case 'needs-input': {
        open = vscode.l10n.t('Answer');
        show = vscode.l10n.t('Show question');
        // Quoted, so it reads as the session's words. A question is not a fault: no warning icon.
        const message = item.needs
          ? vscode.l10n.t('Claude Code session "{0}" is waiting for your answer: “{1}”', item.label, clipQuote(item.needs))
          : vscode.l10n.t('Claude Code session "{0}" is waiting for your answer.', item.label);
        choice = await vscode.window.showInformationMessage(message, open, show, mute);
        break;
      }
      case 'done':
        choice = await vscode.window.showInformationMessage(
          vscode.l10n.t('Claude Code session "{0}" finished.', item.label),
          open,
          show,
          mute,
        );
        break;
      case 'failed':
        choice = await vscode.window.showErrorMessage(
          vscode.l10n.t('Claude Code session "{0}" failed.', item.label),
          show,
          open,
          mute,
        );
        break;
    }
    this.log.info(`notified: ${item.label} ${kind}${choice ? ` → ${choice}` : ''}`);

    switch (choice) {
      case open:
        // Opening makes its terminal the active one, which marks it seen (R-307).
        await vscode.commands.executeCommand('sessionFiles.open', item.uri);
        return;
      case show:
        await vscode.commands.executeCommand('sessionFiles.peekLogs', item.uri);
        return;
      case mute:
        await this.mute(item);
        return;
    }
  }

  private async summaryToast(batch: Announcement<Subject>[]): Promise<void> {
    const counts = countKinds(batch);
    const parts: string[] = [];
    // The first part names what is counted; the ones after it lean on that.
    if (counts['needs-input'] > 0) {
      parts.push(
        counts['needs-input'] === 1
          ? vscode.l10n.t('1 Claude Code session is waiting for your answer')
          : vscode.l10n.t('{0} Claude Code sessions are waiting for your answer', counts['needs-input']),
      );
    }
    if (counts.done > 0) {
      if (parts.length > 0) {
        parts.push(vscode.l10n.t('{0} finished', counts.done));
      } else {
        parts.push(
          counts.done === 1
            ? vscode.l10n.t('1 Claude Code session finished')
            : vscode.l10n.t('{0} Claude Code sessions finished', counts.done),
        );
      }
    }
    if (counts.failed > 0) {
      if (parts.length > 0) {
        parts.push(vscode.l10n.t('{0} failed', counts.failed));
      } else {
        parts.push(
          counts.failed === 1
            ? vscode.l10n.t('1 Claude Code session failed')
            : vscode.l10n.t('{0} Claude Code sessions failed', counts.failed),
        );
      }
    }
    const message = parts.join(' · ');
    const show = vscode.l10n.t('Show sessions');
    this.log.info(`notified (summary): ${message}`);

    if ((await vscode.window.showInformationMessage(message, show)) === show) {
      await vscode.commands.executeCommand('sessionFiles.showSessions');
    }
  }

  private async mute(item: Subject): Promise<void> {
    this.muted[item.key] = item.id ?? '*';
    await this.persist();
    void vscode.window.setStatusBarMessage(
      vscode.l10n.t('No more notifications for "{0}" until a new session starts from this file.', item.label),
      5000,
    );
  }

  isMuted(entry: SessionEntry): boolean {
    return this.muted[entry.key] !== undefined;
  }

  private async persist(): Promise<void> {
    // Keys the registry no longer knows are dropped here, since `discover()` does not fire for the
    // files it forgets.
    const live = new Set(this.registry.all().map((entry) => entry.key));
    if (live.size > 0) {
      for (const record of [this.lastState, this.muted, this.viewed]) {
        for (const key of Object.keys(record)) {
          if (!live.has(key)) {
            delete record[key];
          }
        }
      }
    }
    await this.context.workspaceState.update(LAST_STATE_KEY, this.lastState);
    await this.context.workspaceState.update(MUTED_KEY, this.muted);
    await this.context.workspaceState.update(VIEWED_KEY, this.viewed);
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
