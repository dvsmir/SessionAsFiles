/**
 * How a derived state looks and reads. Pure, so the accessibility rule is testable: every state has
 * a glyph *and* a colour *and* words (R-300, R-900) — nothing is signalled by colour alone.
 *
 * Colours are theme tokens, never hard-coded hex (R-905). Badges are at most two characters, which
 * is a hard API limit.
 *
 * The table describes every state; how loudly the Explorer *shows* it is a separate question, and
 * `attention` answers it (R-306). Three tiers:
 *
 *  - `question` / `finished` — the session wants the user. Prominent: a coloured badge, and a
 *    notification for a question (R-330).
 *  - `progress` — the session is running and wants nothing. Weak on purpose: a small dot in the
 *    ordinary label colour, so the tree says "still going" without pulling the eye.
 *  - `none` — idle, stopped, gone. Silent unless the user asks for the whole vocabulary.
 */

import type { Derived, DerivedState } from './derive';

/**
 * Why the Explorer would speak up, and how loudly: the session asked something, it ended, it is
 * still running, or none of those (R-306).
 */
export type Attention = 'question' | 'finished' | 'progress' | 'none';

/**
 * How much the Explorer shows. `progress` (the default) badges what wants the user plus a weak dot
 * for work in progress; `attention` drops the dot and speaks only for a question or an ending; `all`
 * restores a badge per state, idle and stopped included.
 */
export type DecorationLevel = 'attention' | 'progress' | 'all';

export const DECORATION_LEVELS: readonly DecorationLevel[] = ['attention', 'progress', 'all'];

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
  /** Whether this state is worth the user's attention, and how much (R-306). */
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
  done: {
    badge: '✓',
    color: 'charts.green',
    icon: 'pass',
    label: 'done',
    priority: 2,
    attention: 'finished',
  },
  working: {
    badge: '●',
    // The ordinary label colour, deliberately: the dot is the signal, and the file name must not
    // change colour while an agent works. Prominence is reserved for the two tiers above (R-306).
    color: 'foreground',
    icon: 'sync~spin',
    label: 'working',
    priority: 3,
    // R-306: running is worth a glance, not an interruption. Weak everywhere it is shown.
    attention: 'progress',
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
  'sandbox-stopped': {
    badge: '–',
    color: 'disabledForeground',
    icon: 'debug-pause',
    label: 'sandbox stopped',
    priority: 7,
    // Expected whenever VS Code was closed (R-656).
    attention: 'none',
  },
  unknown: {
    badge: '?',
    color: 'descriptionForeground',
    icon: 'question',
    label: 'unrecognised state',
    priority: 8,
    attention: 'none',
  },
  dangling: {
    badge: '?',
    color: 'descriptionForeground',
    icon: 'question',
    label: 'job not found',
    priority: 9,
    attention: 'none',
  },
  unbound: {
    icon: 'circle-large-outline',
    label: 'not started',
    priority: 10,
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

/** Why this state would want the user — `none` for every state that is neither running nor asking. */
export function attentionOf(state: DerivedState): Attention {
  return present(state).attention;
}

/** The two tiers that mean "the session wants you": a question, or an ending (R-306). */
export function wantsUser(state: DerivedState): boolean {
  const attention = attentionOf(state);
  return attention === 'question' || attention === 'finished';
}

/**
 * What a consumer needs to decide how loudly to speak: the state, and whether the user has already
 * looked at the session in that state (R-307). `seen` is an extension-side fact — it comes from the
 * user's own actions, never from the CLI.
 */
export type Signal = { state: DerivedState; seen: boolean };

/**
 * R-307: a prominent badge is news, and news that has been read stops being news. Once the user has
 * looked at a session — its terminal was the active one, or they peeked at its logs — a question or
 * an ending drops to `none`. Progress is a fact, not news: the dot is never cleared by looking.
 */
export function effectiveAttention(state: DerivedState, seen: boolean): Attention {
  const attention = attentionOf(state);
  return seen && (attention === 'question' || attention === 'finished') ? 'none' : attention;
}

/**
 * Does a session *file* earn a badge at this level (R-306, R-307)? At `attention`, only an unseen
 * question or ending; at `progress`, those plus the weak dot for work in progress; at `all`,
 * anything the table has a glyph for, seen or not — the ambient view shows state, not news.
 * `unbound` has no glyph either way — a file that never started is not a session yet.
 */
export function badgesFile(state: DerivedState, level: DecorationLevel, seen = false): boolean {
  if (present(state).badge === undefined) {
    return false;
  }
  const attention = effectiveAttention(state, seen);
  switch (level) {
    case 'all':
      return true;
    case 'progress':
      return attention !== 'none';
    case 'attention':
      return attention === 'question' || attention === 'finished';
  }
}

/**
 * Does it earn one on an *ancestor folder* (R-301)? At `attention`, only an unseen question does: a
 * collapsed folder is a to-do list, and neither work in progress nor a finished session belongs on
 * it — the file itself carries those. At `progress` and `all`, folders mirror files and the most
 * urgent state wins, so a collapsed folder still says whether something inside is running, finished
 * or asking.
 */
export function badgesFolder(state: DerivedState, level: DecorationLevel, seen = false): boolean {
  return level === 'attention'
    ? effectiveAttention(state, seen) === 'question'
    : badgesFile(state, level, seen);
}

/**
 * The folder decision, whole: which descendants count at this level, and which of them the folder
 * speaks for. `undefined` means the folder stays clean — nothing inside is worth a badge (R-301,
 * R-306, R-307).
 *
 * Generic over the item so it can be tested without a registry, and so the caller keeps whatever it
 * needs for the tooltip.
 */
export function rollup<T>(
  items: readonly T[],
  signalOf: (item: T) => Signal,
  level: DecorationLevel,
): { winner: T; visible: T[] } | undefined {
  const visible = items.filter((item) => {
    const signal = signalOf(item);
    return badgesFolder(signal.state, level, signal.seen);
  });
  if (visible.length === 0) {
    return undefined;
  }
  const winner = visible.reduce((a, b) =>
    comparePriority(signalOf(a).state, signalOf(b).state) <= 0 ? a : b,
  );
  return { winner, visible };
}
