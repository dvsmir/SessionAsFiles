/**
 * The status loop (R-400…R-411). One `claude agents --json --all` per tick, never two at once, and
 * never one per session: the listing costs ~430 ms of which ~693 ms is process startup, so per-row
 * subprocesses would turn a status view into a load generator (R-803).
 *
 * Cadence follows attention, not sessions: 4 s while something is working or a terminal is attached,
 * 15 s otherwise, and **nothing at all** while the window is unfocused (R-401) — a background window
 * polling every 4 s is a battery bug. Focus returning polls immediately, so the pause is invisible.
 *
 * `~/.claude/jobs` is watched purely as a *trigger* (R-403, Tier 2): it makes the common case feel
 * instant without becoming a source of truth, and losing it costs only latency.
 */

import * as vscode from 'vscode';

import { config } from '../config';
import { describe, type Logger } from '../log';
import type { ClaudeCli } from '../claude/cli';
import type { SessionRegistry } from '../model/registry';
import type { Tier2 } from '../model/tier2';
import type { AttachmentManager } from '../attach/attachmentManager';

const TRIGGER_DEBOUNCE_MS = 150;
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;

export class StatusPoller implements vscode.Disposable {
  private timer: NodeJS.Timeout | undefined;
  private triggerTimer: NodeJS.Timeout | undefined;
  private inFlight = false;
  private failures = 0;
  private disposed = false;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly log: Logger,
    private readonly cli: ClaudeCli,
    private readonly registry: SessionRegistry,
    private readonly tier2: Tier2,
    private readonly attachments: AttachmentManager,
  ) {}

  start(): void {
    this.disposables.push(
      this.tier2.watchJobs(() => this.trigger('jobs directory changed')),
      vscode.window.onDidChangeWindowState((state) => {
        if (state.focused) {
          this.trigger('window focused');
        } else {
          this.reschedule();
        }
      }),
      this.attachments.onDidChange(() => this.reschedule()),
    );
    this.trigger('activation');
  }

  /** Coalesced kick: many file events in a burst produce one poll (R-403). */
  trigger(reason: string): void {
    if (this.disposed) {
      return;
    }
    if (this.triggerTimer) {
      clearTimeout(this.triggerTimer);
    }
    this.triggerTimer = setTimeout(() => {
      this.triggerTimer = undefined;
      void this.poll(reason);
    }, TRIGGER_DEBOUNCE_MS);
  }

  private async poll(reason: string): Promise<void> {
    if (this.disposed || this.inFlight) {
      // R-400: one listing in flight at a time. The next tick will pick up whatever changed.
      return;
    }
    if (this.registry.all().every((entry) => !entry.id)) {
      // Nothing is bound yet: there is no status to read.
      this.reschedule();
      return;
    }

    this.inFlight = true;
    try {
      const rows = await this.cli.agents();
      this.failures = 0;
      await this.registry.applyRows(rows);
      this.log.trace(`poll (${reason}): ${rows.length} background row(s)`);
    } catch (error) {
      this.failures++;
      const message = describe(error);
      this.log.warn(`poll failed (${this.failures}): ${message}`);
      this.registry.markPollFailure(message);
    } finally {
      this.inFlight = false;
      this.reschedule();
    }
  }

  private reschedule(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.disposed) {
      return;
    }
    const interval = this.nextInterval();
    if (interval === undefined) {
      this.log.trace('polling paused');
      return;
    }
    this.timer = setTimeout(() => void this.poll('interval'), interval);
  }

  private nextInterval(): number | undefined {
    if (this.failures > 0) {
      // Exponential backoff with frozen decorations (R-502): 2 s, 4 s, 8 s … capped at a minute.
      return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (this.failures - 1));
    }
    if (!vscode.window.state.focused) {
      return undefined;
    }
    const bound = this.registry.all().filter((entry) => entry.id);
    if (bound.length === 0) {
      return undefined;
    }
    const settings = config.poll();
    const busy =
      this.attachments.hasAttachments() ||
      bound.some((entry) => entry.derived.state === 'working' || entry.derived.state === 'needs-input');
    return busy ? settings.activeIntervalMs : settings.idleIntervalMs;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    if (this.triggerTimer) {
      clearTimeout(this.triggerTimer);
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
