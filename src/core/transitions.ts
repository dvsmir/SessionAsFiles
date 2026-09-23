/**
 * When a state change deserves a notification (R-330…R-333). Pure, so the rules that are easy to get
 * subtly wrong — re-announcing after a reload, toasting on the first poll, a burst of ten toasts — are
 * tested without an extension host.
 *
 * The shape: the caller remembers the last *informed* state per session file, feeds each new state
 * through `announces`, batches what comes back, and asks `coalesce` how to show the batch.
 */

import type { DerivedState } from './derive';

export type NotificationLevel = 'needsInput' | 'all' | 'none';

export const NOTIFICATION_LEVELS: readonly NotificationLevel[] = ['needsInput', 'all', 'none'];

/** The three transitions worth a toast. Nothing else is (R-330). */
export type Announceable = 'needs-input' | 'done' | 'failed';

/**
 * States that carry information about a job. Everything else — `unbound`, `dangling` (which every
 * bound file is between activation and the first poll), `unknown` — says nothing about what the job
 * is doing, so it neither counts as a previous state nor gets remembered as one. Without this rule,
 * every window reload would announce every waiting session again (R-333).
 */
export function isInformed(state: DerivedState): boolean {
  switch (state) {
    case 'working':
    case 'needs-input':
    case 'idle':
    case 'awaiting-first':
    case 'done':
    case 'failed':
    case 'stopped':
      return true;
    default:
      return false;
  }
}

/**
 * Should the move `previous → next` be announced at this level? `undefined` means no — including
 * the first informed observation of a session (there is no transition to speak of) and any move the
 * level does not cover.
 */
export function announces(
  previous: DerivedState | undefined,
  next: DerivedState,
  level: NotificationLevel,
): Announceable | undefined {
  if (level === 'none' || previous === undefined || previous === next || !isInformed(previous)) {
    return undefined;
  }
  switch (next) {
    case 'needs-input':
      return 'needs-input';
    case 'done':
    case 'failed':
      return level === 'all' ? next : undefined;
    default:
      return undefined;
  }
}

export type Announcement<T> = { item: T; kind: Announceable };

/**
 * R-332: more than two toasts inside five seconds collapse into one summary. `recentlyShown` is how
 * many individual toasts already appeared in the window; if this batch would push the total past
 * two, the whole batch becomes one summary rather than a wall of toasts.
 */
export function coalesce<T>(
  batch: readonly Announcement<T>[],
  recentlyShown: number,
  limit = 2,
): { individual: Announcement<T>[]; summary?: Announcement<T>[] } {
  if (batch.length === 0) {
    return { individual: [] };
  }
  if (batch.length + recentlyShown <= limit) {
    return { individual: [...batch] };
  }
  return { individual: [], summary: [...batch] };
}

/** Coalescing window, in milliseconds (R-332). */
export const COALESCE_WINDOW_MS = 5_000;

/** Counts per kind, for the summary line. Keys are stable so the caller can pick wording. */
export function countKinds<T>(batch: readonly Announcement<T>[]): Record<Announceable, number> {
  const counts: Record<Announceable, number> = { 'needs-input': 0, done: 0, failed: 0 };
  for (const announcement of batch) {
    counts[announcement.kind]++;
  }
  return counts;
}
