/**
 * When to read the listing, and what of it (R-801, R-805, R-811). Pure; the timers and processes are in
 * `poll/statusPoller`.
 */

import type { DerivedState } from './derive';

/** A file that names a session. */
export type PolledSession = { sandbox?: string; state: DerivedState };

/** The host's listing is for files with a session on the host, and for the view, which shows all (R-312). */
export function wantsHostListing(sessions: readonly PolledSession[], viewVisible: boolean): boolean {
  return viewVisible || sessions.some((session) => session.sandbox === undefined);
}

/** R-811: without a session in a file and without the view there is nothing to read. */
export function wantsPoll(sessions: readonly PolledSession[], viewVisible: boolean): boolean {
  return viewVisible || sessions.length > 0;
}

const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;

/** Milliseconds until the next poll, or undefined for none. */
export function nextInterval(input: {
  sessions: readonly PolledSession[];
  viewVisible: boolean;
  focused: boolean;
  holdsSandbox: boolean;
  hasAttachments: boolean;
  failures: number;
  activeMs: number;
  idleMs: number;
}): number | undefined {
  if (!wantsPoll(input.sessions, input.viewVisible)) {
    return undefined;
  }
  if (input.failures > 0) {
    // Exponential backoff with frozen decorations (R-805, R-502): 2 s, 4 s, 8 s … capped at a minute.
    return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (input.failures - 1));
  }
  if (!input.focused) {
    return input.holdsSandbox ? input.idleMs : undefined;
  }
  const busy =
    input.sessions.length > 0 &&
    (input.hasAttachments ||
      input.sessions.some((session) => session.state === 'working' || session.state === 'needs-input'));
  return busy ? input.activeMs : input.idleMs;
}
