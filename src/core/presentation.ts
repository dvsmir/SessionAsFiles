/**
 * How a derived state looks and reads. Pure, so the accessibility rule is testable: every state has
 * a glyph *and* a colour *and* words (R-300, R-900) — nothing is signalled by colour alone.
 *
 * Colours are theme tokens, never hard-coded hex (R-905). Badges are at most two characters, which
 * is a hard API limit.
 */

import type { Derived, DerivedState } from './derive';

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
};

const TABLE: Record<DerivedState, Presentation> = {
  'needs-input': {
    badge: '!',
    color: 'charts.yellow',
    icon: 'warning',
    label: 'needs input',
    priority: 0,
  },
  failed: {
    badge: '✕',
    color: 'errorForeground',
    icon: 'error',
    label: 'failed',
    priority: 1,
  },
  working: {
    badge: '●',
    color: 'charts.blue',
    icon: 'sync~spin',
    label: 'working',
    priority: 2,
  },
  done: {
    badge: '✓',
    color: 'charts.green',
    icon: 'pass',
    label: 'done',
    priority: 3,
  },
  idle: {
    badge: '○',
    color: 'descriptionForeground',
    icon: 'circle-outline',
    label: 'idle at prompt',
    priority: 4,
  },
  'awaiting-first': {
    badge: '○',
    color: 'descriptionForeground',
    icon: 'circle-outline',
    label: 'awaiting first prompt',
    priority: 5,
  },
  stopped: {
    badge: '–',
    color: 'disabledForeground',
    icon: 'debug-stop',
    label: 'stopped',
    priority: 6,
  },
  unknown: {
    badge: '?',
    color: 'descriptionForeground',
    icon: 'question',
    label: 'unrecognised state',
    priority: 7,
  },
  dangling: {
    badge: '?',
    color: 'descriptionForeground',
    icon: 'question',
    label: 'job not found',
    priority: 8,
  },
  unbound: {
    icon: 'circle-large-outline',
    label: 'not started',
    priority: 9,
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
