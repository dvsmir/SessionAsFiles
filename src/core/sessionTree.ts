/**
 * The sessions view as data (R-310, R-311, R-313): groups, order, texts, and which actions a row has.
 * Pure. State, colour and order of urgency come from the same place as the badges, so the view and the
 * Explorer cannot disagree.
 */

import type { DerivedState } from './derive';
import { isPathInside, normalisePath } from './rows';

export type TreeSession = {
  /** The file's URI, or `job:<reference>` without a file. Stable, so selection survives a refresh. */
  key: string;
  name: string;
  state: DerivedState;
  /** Epoch ms. Undefined when the session is not listed. */
  startedAt?: number;
  /** Relative to the workspace, or the whole path outside it. Undefined for the workspace itself. */
  folder?: string;
  /** Claude Code's own summary. Shown, never interpreted (R-311). */
  detail?: string;
  /** The session reference, `<sandbox>/<id>` for one in a Docker sandbox. */
  ref?: string;
  file: boolean;
  attached: boolean;
  /** It works outside the workspace: read-only (R-314). */
  other: boolean;
};

export type GroupId =
  | 'needs-input'
  | 'working'
  | 'idle'
  | 'done'
  | 'failed'
  | 'stopped'
  | 'dangling'
  | 'unbound'
  | 'other-projects';

/** In the order of R-310. */
const GROUPS: readonly GroupId[] = [
  'needs-input',
  'working',
  'idle',
  'done',
  'failed',
  'stopped',
  'dangling',
  'unbound',
  'other-projects',
];

/** They grow, and nothing in them is urgent. */
const COLLAPSED: ReadonlySet<GroupId> = new Set<GroupId>(['done', 'stopped', 'other-projects']);

export type TreeGroup = { id: GroupId; collapsed: boolean; sessions: TreeSession[] };

export function groupOf(state: DerivedState): GroupId {
  switch (state) {
    case 'awaiting-first':
    // Neutral, like its badge (R-713).
    case 'unknown':
      return 'idle';
    case 'sandbox-stopped':
      return 'stopped';
    default:
      return state;
  }
}

/** Groups that have sessions. In a group the newest comes first, then the name. */
export function buildTree(sessions: readonly TreeSession[]): TreeGroup[] {
  const groups = new Map<GroupId, TreeSession[]>();
  for (const session of sessions) {
    const id = session.other ? 'other-projects' : groupOf(session.state);
    groups.set(id, [...(groups.get(id) ?? []), session]);
  }
  return GROUPS.flatMap((id) => {
    const members = groups.get(id);
    return members ? [{ id, collapsed: COLLAPSED.has(id), sessions: members.sort(newestFirst) }] : [];
  });
}

function newestFirst(a: TreeSession, b: TreeSession): number {
  return (b.startedAt ?? 0) - (a.startedAt ?? 0) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
}

/** Whether the heading of the group already says the state. */
export function groupSaysState(session: TreeSession): boolean {
  return !session.other && groupOf(session.state) === session.state;
}

/** A `ThemeColor` id that matches the dot in the Explorer (R-300, R-311). */
export function treeColor(state: DerivedState): string {
  switch (state) {
    case 'needs-input':
      return 'charts.yellow';
    case 'working':
      return 'charts.blue';
    case 'done':
      return 'charts.green';
    case 'failed':
      return 'charts.red';
    default:
      return 'descriptionForeground';
  }
}

/**
 * What the conditions of the menus look for (R-313), as in `file session host attached`. Words, because a
 * value for each combination would grow with every action.
 */
export function contextWords(session: TreeSession): string {
  const { ref, state } = session;
  const words = [session.other ? 'other' : 'own', session.file ? 'file' : 'nofile'];
  if (ref !== undefined) {
    words.push('session', ref.includes('/') ? 'sandbox' : 'host', state === 'dangling' ? 'lost' : 'listed');
    if (state !== 'dangling' && state !== 'stopped' && state !== 'sandbox-stopped') {
      words.push('stoppable');
    }
  }
  if (session.attached) {
    words.push('attached');
  }
  return words.join(' ');
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long ago, in the largest whole unit. A value of 0 means less than a minute. */
export function ageOf(startedAt: number, now: number): { value: number; unit: 'minute' | 'hour' | 'day' } {
  // The clock of a sandbox may be ahead.
  const elapsed = Math.max(0, now - startedAt);
  if (elapsed >= DAY) {
    return { value: Math.floor(elapsed / DAY), unit: 'day' };
  }
  return elapsed >= HOUR
    ? { value: Math.floor(elapsed / HOUR), unit: 'hour' }
    : { value: Math.floor(elapsed / MINUTE), unit: 'minute' };
}

const MAX_DETAIL = 120;

/** One line, whatever Claude Code wrote. */
export function detailLine(detail: string | undefined): string | undefined {
  const line = detail?.replace(/\s+/g, ' ').trim();
  if (!line) {
    return undefined;
  }
  return line.length > MAX_DETAIL ? `${line.slice(0, MAX_DETAIL - 1).trimEnd()}…` : line;
}

export type WorkspaceRoot = { name: string; path: string };

/** The folder of a session as the view shows it. All paths are real paths. */
export function relativeFolder(roots: readonly WorkspaceRoot[], folder: string): string | undefined {
  // The innermost, for a workspace whose folders are inside each other.
  const root = roots
    .filter((candidate) => isPathInside(candidate.path, folder))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (!root) {
    return folder;
  }
  const below = folder
    .replace(/[\\/]+/g, '/')
    .slice(normalisePath(root.path).length)
    .replace(/^\/|\/$/g, '');
  const parts = [...(roots.length > 1 ? [root.name] : []), ...(below ? [below] : [])];
  return parts.length > 0 ? parts.join('/') : undefined;
}
