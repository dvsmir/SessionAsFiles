/**
 * How a derived state looks and reads. Pure, so the accessibility rule is testable: every state has
 * a glyph *and* a colour *and* words (R-300, R-900) — nothing is signalled by colour alone.
 *
 * Colours are theme tokens, never hard-coded hex (R-905). Badges are at most two characters, which
 * is a hard API limit.
 *
 * The table describes every state; what the Explorer actually *shows* is a narrower question, and
 * `attention` answers it (R-306). A badge is a request for the user's attention, not a progress
 * report — so `working` is classified `none` and stays silent by default.
 */

import type { Derived, DerivedState } from './derive';

/** Why the Explorer would speak up: the session asked something, it ended, or neither (R-306). */
export type Attention = 'question' | 'finished' | 'none';

/**
 * How much the Explorer shows. `attention` badges only what wants the user; `all` restores a badge
 * per state, including progress, for anyone who wants the old ambient view back.
 */
export type DecorationLevel = 'attention' | 'all';

export type Presentation = {
  /** ≤ 2 characters, or undefined for "no badge at all". */
  badge?: string;
  /** A `ThemeColor` id. */
  color?: string;
  /** A `ThemeIcon` id for tree rows and terminal tabs. */
  icon: string;
  /** Human words for the state — the tooltip's first line and the screen-reader label. */
  label: string;
  /** Folder aggregation order: lower wins (R-301). */
  priority: number;
  /** Whether this state is worth interrupting the user for, and why (R-306). */
  attention: Attention;
};

const TABLE: Record<DerivedState, Presentation> = {
  'needs-input': {
    badge: '!',
    color: 'charts.yellow',
    icon: 'warning',
    label: 'needs input',
    priority: 0,
    attention: 'question',
  },
  failed: {
    badge: '✕',
    color: 'errorForeground',
    icon: 'error',
    label: 'failed',
    priority: 1,
    // Finished, badly. The user still has to come and look.
    attention: 'finished',
  },
  working: {
    badge: '●',
    color: 'charts.blue',
    icon: 'sync~spin',
    label: 'working',
    priority: 2,
    // R-306: progress is not an event. A session getting on with it wants nothing.
    attention: 'none',
  },
  done: {
    badge: '✓',
    color: 'charts.green',
    icon: 'pass',
    label: 'done',
    priority: 3,
    attention: 'finished',
  },
  idle: {
    badge: '○',
    color: 'descriptionForeground',
    icon: 'circle-outline',
    label: 'idle at prompt',
    priority: 4,
    attention: 'none',
  },
  'awaiting-first': {
    badge: '○',
    color: 'descriptionForeground',
    icon: 'circle-outline',
    label: 'awaiting first prompt',
    priority: 5,
    attention: 'none',
  },
  stopped: {
    badge: '–',
    color: 'disabledForeground',
    icon: 'debug-stop',
    label: 'stopped',
    priority: 6,
    // The user stopped it themselves; telling them about it is not news.
    attention: 'none',
  },
  unknown: {
    badge: '?',
    color: 'descriptionForeground',
    icon: 'question',
    label: 'unrecognised state',
    priority: 7,
    attention: 'none',
  },
  dangling: {
    badge: '?',
    color: 'descriptionForeground',
    icon: 'question',
    label: 'job not found',
    priority: 8,
    attention: 'none',
  },
  unbound: {
    icon: 'circle-large-outline',
    label: 'not started',
    priority: 9,
    attention: 'none',
  },
};

export function present(state: DerivedState): Presentation {
  return TABLE[state] ?? TABLE.unknown;
}

/**
 * A parked job (`pid` absent) keeps its badge but loses its colour emphasis, so it reads as
 * "nothing is running right now" instead of "something is wrong" (R-303, R-136).
 */
export function presentDerived(derived: Derived): Presentation {
  const base = present(derived.state);
  if (!derived.parked || derived.state === 'unbound') {
    return base;
  }
  return { ...base, color: 'descriptionForeground' };
}

/** The tooltip line that explains a parked process rather than alarming about it (R-136). */
export const PARKED_TOOLTIP = 'process parked — open to resume';

export function comparePriority(a: DerivedState, b: DerivedState): number {
  return present(a).priority - present(b).priority;
}

/** Why this state would want the user — `none` for every state that is merely making progress. */
export function attentionOf(state: DerivedState): Attention {
  return present(state).attention;
}

/**
 * Does a session *file* earn a badge at this level (R-306)? At `attention`, only a question or an
 * ending; at `all`, anything the table has a glyph for. `unbound` has no glyph either way — a file
 * that never started is not a session yet.
 */
export function badgesFile(state: DerivedState, level: DecorationLevel): boolean {
  if (present(state).badge === undefined) {
    return false;
  }
  return level === 'all' || attentionOf(state) !== 'none';
}

/**
 * Does it earn one on an *ancestor folder* (R-301)? At `attention`, only a question does: a
 * collapsed folder is a to-do list, and neither work in progress nor a finished session belongs on
 * it — the file itself carries those. At `all`, folders mirror files and the worst state wins.
 */
export function badgesFolder(state: DerivedState, level: DecorationLevel): boolean {
  return level === 'all' ? badgesFile(state, level) : attentionOf(state) === 'question';
}

/**
 * The folder decision, whole: which descendants count at this level, and which of them the folder
 * speaks for. `undefined` means the folder stays clean — nothing inside is asking (R-301, R-306).
 *
 * Generic over the item so it can be tested without a registry, and so the caller keeps whatever it
 * needs for the tooltip.
 */
export function rollup<T>(
  items: readonly T[],
  stateOf: (item: T) => DerivedState,
  level: DecorationLevel,
): { winner: T; visible: T[] } | undefined {
  const visible = items.filter((item) => badgesFolder(stateOf(item), level));
  if (visible.length === 0) {
    return undefined;
  }
  const winner = visible.reduce((a, b) => (comparePriority(stateOf(a), stateOf(b)) <= 0 ? a : b));
  return { winner, visible };
}
