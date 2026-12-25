/**
 * The status loop (R-800…R-805). One `claude agents --json --all` per tick, never two at once, and
 * never one per session: the listing costs ~430 ms of which ~693 ms is process startup, so per-row
 * subprocesses would turn a status view into a load generator (R-803).
 *
 * Cadence follows attention, not sessions: 4 s while something is working or a terminal is attached,
 * 15 s otherwise, and **nothing at all** while the window is unfocused (R-801) — a background window
 * polling every 4 s is a battery bug. Focus returning polls immediately, so the pause is invisible.
 *
 * Sessions in Docker sandboxes are read alongside, one listing per sandbox that is in use, and this is
 * where a sandbox is kept running or let go (R-655). Their job files cannot be watched, so while a
 * sandbox is held the loop goes on in an unfocused window, at the idle interval.
 *
 * `~/.claude/jobs` is watched purely as a *trigger* (R-802, Tier 2): it makes the common case feel
 * instant without becoming a source of truth, and losing it costs only latency.
 */

import * as vscode from 'vscode';

import { config } from '../config';
import { describe, type Logger } from '../log';
import type { ClaudeCli } from '../claude/cli';
import type { Sandboxes } from '../claude/sandboxes';
import { splitRef } from '../core/sandbox';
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
    private readonly sandboxes: Sandboxes,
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
      this.attachments.onDidChange(() => {
        if (this.sandboxes.isHolding() || this.attachedSandboxes().size > 0) {
          // Taking hold of a sandbox, or letting go, cannot wait for the next tick.
          this.trigger('attachments changed');
        } else {
          this.reschedule();
        }
      }),
    );
    this.trigger('activation');
  }

  /** Coalesced kick: many file events in a burst produce one poll (R-802). */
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
      // R-800: one listing in flight at a time. The next tick will pick up whatever changed.
      return;
    }
    if (this.registry.all().every((entry) => !entry.id)) {
      // Nothing is bound yet: there is no status to read.
      this.reschedule();
      return;
    }

    this.inFlight = true;
    try {
      const bound = this.registry.all().filter((entry) => entry.id);
      const wanted = new Set(bound.flatMap((entry) => entry.sandbox ?? []));
      let failure: string | undefined;
      const [host, snapshot] = await Promise.all([
        bound.some((entry) => entry.sandbox === undefined)
          ? this.cli.agents().catch((error: unknown) => {
              failure = describe(error);
              return undefined;
            })
          : [],
        this.sandboxes.snapshot(wanted, this.attachedSandboxes()),
      ]);
      await this.registry.applyListing({ host, sandboxed: snapshot.rows, sandboxes: snapshot.status });
      await this.keepSandboxes();
      if (failure === undefined) {
        this.failures = 0;
        this.log.trace(`poll (${reason}): ${(host?.length ?? 0) + snapshot.rows.length} background row(s)`);
      } else {
        this.failures++;
        this.log.warn(`poll failed (${this.failures}): ${failure}`);
        this.registry.markPollFailure(failure);
      }
    } catch (error) {
      this.log.warn(`poll (${reason}): ${describe(error)}`);
    } finally {
      this.inFlight = false;
      this.reschedule();
    }
  }

  private attachedSandboxes(): Set<string> {
    return new Set(this.attachments.attachments().flatMap((attachment) => splitRef(attachment.jobId).sandbox ?? []));
  }

  /**
   * R-655. Hold every running sandbox with a session that is attached or working. One that has stopped
   * is let go, because holding it would start it again; one that did not answer stays as it is.
   */
  private async keepSandboxes(): Promise<void> {
    const attached = this.attachedSandboxes();
    const held = this.sandboxes.held();
    const keep = new Set<string>();
    for (const { sandbox, sandboxStatus, derived } of this.registry.all()) {
      if (sandbox === undefined) {
        continue;
      }
      const inUse = attached.has(sandbox) || derived.state === 'working';
      if ((sandboxStatus === 'running' && inUse) || (sandboxStatus === 'unknown' && held.has(sandbox))) {
        keep.add(sandbox);
      }
    }
    if (!this.disposed) {
      await this.sandboxes.holdOnly(keep);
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
      // Exponential backoff with frozen decorations (R-805, R-502): 2 s, 4 s, 8 s … capped at a minute.
      return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (this.failures - 1));
    }
    if (!vscode.window.state.focused) {
      return this.sandboxes.isHolding() ? config.poll().idleIntervalMs : undefined;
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
