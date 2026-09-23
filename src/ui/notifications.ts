/**
 * Notifications on state transitions (R-330…R-333). The prominent half of the indicator design: the
 * Explorer dot says a session is running, and this says — once, when it happens — that one of them
 * has stopped running because it wants you.
 *
 * Four rules keep it from becoming noise:
 *  - Only a *transition* counts, never a poll result (R-330). The previous informed state per file is
 *    remembered in `workspaceState`, so a window reload does not re-announce a session that was
 *    already waiting (R-333) — and the first poll after activation, which moves every bound file from
 *    "no row yet" to its real state, announces nothing either.
 *  - Not while the user is looking at it: a session whose terminal is the active one in a focused
 *    window is asking on screen already (R-330).
 *  - More than two toasts in five seconds collapse into one summary (R-332).
 *  - Mute is per file and lifts by itself when the file is bound to a different job (R-331).
 */

import * as vscode from 'vscode';

import { config } from '../config';
import type { DerivedState } from '../core/derive';
import {
  announces,
  coalesce,
  COALESCE_WINDOW_MS,
  countKinds,
  isInformed,
  type Announcement,
} from '../core/transitions';
import type { Logger } from '../log';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import type { AttachmentManager } from '../attach/attachmentManager';

const SEEN_KEY = 'sessionFiles.notifications.seen';
const MUTED_KEY = 'sessionFiles.notifications.muted';
/** One poll updates many entries in one event; a short debounce turns that into one batch. */
const FLUSH_DEBOUNCE_MS = 250;

/** What a toast needs to know about a session, captured when the transition happened. */
type Subject = { key: string; uri: vscode.Uri; label: string; id?: string; needs?: string };

export class TransitionNotifier implements vscode.Disposable {
  private seen: Record<string, DerivedState>;
  /** File key → the job id that was muted. A different id on the same file lifts the mute. */
  private muted: Record<string, string>;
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
    this.seen = { ...(context.workspaceState.get<Record<string, DerivedState>>(SEEN_KEY) ?? {}) };
    this.muted = { ...(context.workspaceState.get<Record<string, string>>(MUTED_KEY) ?? {}) };
    this.disposables.push(registry.onDidChange((uris) => this.observe(uris)));
  }

  private observe(uris: readonly vscode.Uri[]): void {
    let dirty = false;
    for (const uri of uris) {
      const key = uri.toString();
      const entry = this.registry.get(uri);
      if (!entry) {
        // The file is gone; so is anything remembered about it.
        if (key in this.seen || key in this.muted) {
          delete this.seen[key];
          delete this.muted[key];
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

      if (this.muted[key] !== undefined && entry.id !== undefined && this.muted[key] !== entry.id) {
        delete this.muted[key];
        dirty = true;
      }

      const previous = this.seen[key];
      const kind = announces(previous, state, config.notifications(uri));
      if (previous !== state) {
        this.seen[key] = state;
        dirty = true;
      }
      if (kind === undefined) {
        continue;
      }
      if (this.muted[key] !== undefined) {
        this.log.debug(`notification for ${entry.label} (${kind}) suppressed: muted`);
        continue;
      }
      if (this.isOnScreen(entry)) {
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
    if (this.pending.length > 0) {
      this.scheduleFlush();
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
    const attach = vscode.l10n.t('Attach');
    const peek = vscode.l10n.t('Peek');
    const mute = vscode.l10n.t('Mute this session');

    let choice: string | undefined;
    switch (kind) {
      case 'needs-input': {
        const message = item.needs
          ? vscode.l10n.t('{0} needs your input: {1}', item.label, item.needs)
          : vscode.l10n.t('{0} needs your input', item.label);
        choice = await vscode.window.showWarningMessage(message, attach, peek, mute);
        break;
      }
      case 'done':
        choice = await vscode.window.showInformationMessage(
          vscode.l10n.t('{0} finished', item.label),
          attach,
          peek,
          mute,
        );
        break;
      case 'failed':
        choice = await vscode.window.showErrorMessage(vscode.l10n.t('{0} failed', item.label), attach, peek, mute);
        break;
    }
    this.log.info(`notified: ${item.label} ${kind}${choice ? ` → ${choice}` : ''}`);

    switch (choice) {
      case attach:
        await vscode.commands.executeCommand('sessionFiles.open', item.uri);
        return;
      case peek:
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
    if (counts['needs-input'] > 0) {
      parts.push(
        counts['needs-input'] === 1
          ? vscode.l10n.t('1 session needs your input')
          : vscode.l10n.t('{0} sessions need your input', counts['needs-input']),
      );
    }
    if (counts.done > 0) {
      parts.push(counts.done === 1 ? vscode.l10n.t('1 finished') : vscode.l10n.t('{0} finished', counts.done));
    }
    if (counts.failed > 0) {
      parts.push(counts.failed === 1 ? vscode.l10n.t('1 failed') : vscode.l10n.t('{0} failed', counts.failed));
    }
    const message = parts.join(' · ');
    const show = vscode.l10n.t('Show sessions');
    this.log.info(`notified (summary): ${message}`);

    const choice =
      counts['needs-input'] > 0
        ? await vscode.window.showWarningMessage(message, show)
        : await vscode.window.showInformationMessage(message, show);
    if (choice === show) {
      await vscode.commands.executeCommand('sessionFiles.showSessions');
    }
  }

  private async mute(item: Subject): Promise<void> {
    this.muted[item.key] = item.id ?? '*';
    await this.persist();
    void vscode.window.setStatusBarMessage(
      vscode.l10n.t('Notifications for {0} are muted until it is bound to a new session.', item.label),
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
      for (const key of Object.keys(this.seen)) {
        if (!live.has(key)) {
          delete this.seen[key];
        }
      }
      for (const key of Object.keys(this.muted)) {
        if (!live.has(key)) {
          delete this.muted[key];
        }
      }
    }
    await this.context.workspaceState.update(SEEN_KEY, this.seen);
    await this.context.workspaceState.update(MUTED_KEY, this.muted);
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
