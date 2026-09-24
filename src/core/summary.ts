/**
 * The one-line summary of every tracked session — the status bar's text (R-320, R-321). Pure, so the
 * "hidden at zero" and "weak unless something wants you" rules are tested rather than eyeballed.
 *
 * The status bar is the always-visible substitute for a live tab indicator, which VS Code's API does
 * not allow (R-122): it says how many sessions are running with a spinning icon, and switches to the
 * warning background only while a question the user has not yet looked at is open (R-307).
 */

import type { DerivedState } from './derive';
import { comparePriority, type Signal } from './presentation';

export type Counts = {
  /** Bound sessions, whatever their state. */
  tracked: number;
  working: number;
  /** Every session at a question, looked at or not — a fact, shown as the `N!` segment. */
  needsInput: number;
  /** Questions the user has not looked at yet — news, and the only thing that takes the background. */
  unseenNeedsInput: number;
  finished: number;
};

export function countStates(signals: readonly Signal[]): Counts {
  const counts: Counts = { tracked: 0, working: 0, needsInput: 0, unseenNeedsInput: 0, finished: 0 };
  for (const { state, seen } of signals) {
    if (state === 'unbound') {
      continue;
    }
    counts.tracked++;
    if (state === 'working') {
      counts.working++;
    } else if (state === 'needs-input') {
      counts.needsInput++;
      if (!seen) {
        counts.unseenNeedsInput++;
      }
    } else if (state === 'done' || state === 'failed') {
      counts.finished++;
    }
  }
  return counts;
}

export type StatusBarModel = {
  /** Codicon-bearing text, or undefined for "hide the item" (R-320: hidden at zero). */
  text?: string;
  /** True when the item should take the warning background — an unseen question (R-320, R-307). */
  prominent: boolean;
};

/**
 * `$(sparkle) 3 · $(sync~spin) 2 · 1!` — tracked, running, asking. Each segment appears only when it
 * has something to say; the spinner is the weak "still running" cue, the `!` count is a fact, and the
 * background is the news: it lights only while a question is open that the user has not looked at.
 * A stale poll swaps the sparkle for a warning so the numbers are never read as current when they
 * are not (R-321, R-502).
 */
export function statusBarModel(counts: Counts, stale: boolean): StatusBarModel {
  if (counts.tracked === 0) {
    return { prominent: false };
  }
  const parts = [`${stale ? '$(warning)' : '$(sparkle)'} ${counts.tracked}`];
  if (counts.working > 0) {
    parts.push(`$(sync~spin) ${counts.working}`);
  }
  if (counts.needsInput > 0) {
    parts.push(`${counts.needsInput}!`);
  }
  return { text: parts.join(' · '), prominent: counts.unseenNeedsInput > 0 };
}

/** Most urgent first (R-301's order), stable within a state so the list does not shuffle per poll. */
export function sortByUrgency<T>(items: readonly T[], stateOf: (item: T) => DerivedState): T[] {
  return [...items].sort((a, b) => comparePriority(stateOf(a), stateOf(b)));
}
