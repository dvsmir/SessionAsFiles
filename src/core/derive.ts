/**
 * State derivation: `(row, extension-side facts) → derived state`. Pure and total (R-304), so the
 * whole cross-product is unit-testable without an extension host.
 *
 * Two rules here are counter-intuitive and both are forced by measurement (S-10):
 *
 *  - `state: 'blocked'` is **overloaded** across three unrelated situations (an agent awaiting its
 *    first prompt, an `--exec` job whose shell exited, and any job whose internal `tempo` is
 *    blocked) and `--json` exposes nothing that separates them. So `blocked` alone renders neutrally
 *    (R-305) — crying wolf on every idle session is worse than a missed badge.
 *  - `pid` absence is orthogonal to state: it means "parked", never "died" (R-303, R-136). It is
 *    also absent for the first ~2 s of every job and permanently for every `--exec` job.
 */

import type { AgentRow } from './rows';

export type DerivedState =
  | 'working'
  | 'needs-input'
  | 'idle'
  | 'awaiting-first'
  | 'done'
  | 'failed'
  | 'stopped'
  /** Its sandbox is not running. The conversation is kept; opening the file resumes it (R-656). */
  | 'sandbox-stopped'
  | 'dangling'
  | 'unbound'
  | 'unknown';

/** `unknown`: Docker Sandboxes, or the sandbox itself, did not answer. */
export type SandboxStatus = 'running' | 'stopped' | 'missing' | 'unknown';

export type Facts = {
  /** Does a transcript exist for this session yet? A never-prompted session has none (R-152). */
  hasTranscript: boolean;
  /** Has *this extension* ever dispatched a prompt for this file? Nothing in v1 ever does (R-631). */
  everPrompted: boolean;
  /** `state.json`'s advisory `needs` string. Tier 2: may only promote to needs-input (R-305). */
  needs?: string;
  /** The turn is over and `needs` only asks what to do next (`needsAsk` in `state.json`, S-17). */
  turnEnded?: boolean;
};

export type Derived = {
  state: DerivedState;
  /** `pid` absent — render dimmed with a tooltip, never as its own alarming state (R-303). */
  parked: boolean;
  /** What produced a `needs-input`, so the reason can be shown and Tier 1 evidence logged once. */
  evidence?: 'row-status' | 'row-waiting-for' | 'state-json-needs';
  /**
   * True when the row itself carried `status: 'waiting'` or `waitingFor`. The caller logs the first
   * occurrence at debug level (R-305).
   */
  tier1Evidence: boolean;
};

const NO_FACTS: Facts = { hasTranscript: false, everPrompted: false };

/** The `needs` string the CLI uses for "never prompted", which must not raise a warning (R-302). */
const NEEDS_FIRST_PROMPT = /send a prompt to start/i;

export function derive(row: AgentRow | undefined, facts: Facts = NO_FACTS, bound = false): Derived {
  if (!row) {
    // A bound file whose job is absent from `--json --all` is dangling; it renders `?` and waits for
    // the user, because recovery must never run automatically (R-151).
    return { state: bound ? 'dangling' : 'unbound', parked: false, tier1Evidence: false };
  }

  const parked = row.pid == null;

  switch (row.state) {
    case 'working':
      return { state: 'working', parked, tier1Evidence: false };
    case 'done':
      return { state: 'done', parked, tier1Evidence: false };
    case 'failed':
      return { state: 'failed', parked, tier1Evidence: false };
    case 'stopped':
      return { state: 'stopped', parked, tier1Evidence: false };
    case 'blocked':
      return deriveBlocked(row, facts, parked);
    default:
      // Unknown future enum value: neutral, never a crash and never a failure (R-713).
      return { state: 'unknown', parked, tier1Evidence: false };
  }
}

/**
 * The same for a session in a sandbox (R-656). `row` may be the last one read before the sandbox
 * stopped. `status` is undefined until the first poll.
 */
export function deriveSandboxed(
  row: AgentRow | undefined,
  facts: Facts,
  status: SandboxStatus | undefined,
): Derived {
  if (status === 'missing') {
    return derive(undefined, facts, true);
  }
  if (!row) {
    // Only a sandbox that answered can say the session is gone.
    const state = status === 'running' ? 'dangling' : status === 'stopped' ? 'sandbox-stopped' : 'unknown';
    return { state, parked: false, tier1Evidence: false };
  }
  // Stopping the sandbox ends a turn, and an unused prompt; the CLI lists both as `failed` afterwards.
  // That is not a failure of the session. A question or an ending is still what it was.
  const interrupted = row.state === 'failed' && row.interrupted === true;
  const derived = derive(row, facts, true);
  if (interrupted || (status === 'stopped' && (derived.state === 'working' || derived.state === 'awaiting-first'))) {
    return { state: 'sandbox-stopped', parked: false, tier1Evidence: false };
  }
  return derived;
}

/** Whether a `needs` text is the CLI's "never prompted" one. */
export function awaitsFirstPrompt(needs: string | undefined): boolean {
  return needs !== undefined && NEEDS_FIRST_PROMPT.test(needs);
}

function deriveBlocked(row: AgentRow, facts: Facts, parked: boolean): Derived {
  // Tier 1 evidence: a dialog, a permission or a plan is on the screen (S-17).
  if (row.status === 'waiting') {
    return { state: 'needs-input', parked, evidence: 'row-status', tier1Evidence: true };
  }
  if (row.waitingFor && row.waitingFor.trim() !== '') {
    return { state: 'needs-input', parked, evidence: 'row-waiting-for', tier1Evidence: true };
  }

  // Finished work whose last message asks about next steps. Nothing is held up. Before the check for a
  // missing process, because parking does not change a state (R-136).
  if (facts.turnEnded) {
    return { state: 'done', parked, tier1Evidence: false };
  }

  // No `pid` on a blocked row means an `--exec` shell job sitting at a prompt, not an agent that
  // needs anything. In v1 this only ever appears as an orphan row.
  if (parked) {
    return { state: 'idle', parked, tier1Evidence: false };
  }

  const needs = facts.needs?.trim();
  if (needs && !NEEDS_FIRST_PROMPT.test(needs)) {
    // Tier 2 evidence: advisory, tooltip-grade, and only ever a promotion. Losing it degrades to
    // the neutral rendering rather than to a wrong one.
    return { state: 'needs-input', parked, evidence: 'state-json-needs', tier1Evidence: false };
  }

  if (!facts.everPrompted && !facts.hasTranscript) {
    // The discriminator is our own knowledge, corroborated by the absent transcript — `--json` has
    // no field for it (R-302).
    return { state: 'awaiting-first', parked, tier1Evidence: false };
  }

  return { state: 'idle', parked, tier1Evidence: false };
}
