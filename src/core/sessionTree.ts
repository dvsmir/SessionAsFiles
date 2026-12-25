/**
 * The sessions view as data (R-310, R-311, R-313, R-315): order, icons, texts, and which actions a row has.
 * Pure. State and signs come from the same place as the badges, so the view and the Explorer cannot
 * disagree.
 */

import type { DerivedState } from './derive';
import { present, type DecorationStyle } from './presentation';
import { isPathInside, normalisePath } from './rows';

export type SessionOrder = 'recent' | 'name';

export const SESSION_ORDERS: readonly SessionOrder[] = ['recent', 'name'];

export type TreeSession = {
  /** The file's URI, or `job:<reference>` without a file. Stable, so selection survives a refresh. */
  key: string;
  name: string;
  state: DerivedState;
  /** When the state last changed, epoch ms. Undefined when the session never started or is gone. */
  changedAt?: number;
  /**
   * Where the file is, or where the session works without one. Relative to the workspace, or the whole
   * path outside it. Undefined for the workspace itself.
   */
  folder?: string;
  /** Set when the session works in another folder than the one its file is in. */
  worksIn?: string;
  /** What it asks, or Claude Code's own summary. Shown in the tooltip, never interpreted (R-311). */
  detail?: string;
  /** The session reference, `<sandbox>/<id>` for one in a Docker sandbox. */
  ref?: string;
  file: boolean;
  attached: boolean;
  /** It works outside the workspace: read-only (R-314). */
  other: boolean;
};

/** The rows in the order they are shown (R-310). Equal ones are ordered too, so that no row moves by itself. */
export function sortSessions(sessions: readonly TreeSession[], order: SessionOrder): TreeSession[] {
  const byName = (a: TreeSession, b: TreeSession): number =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || a.key.localeCompare(b.key);
  // Without a time: gone, and last of all those that never started.
  const time = ({ changedAt, state }: TreeSession): number => changedAt ?? (state === 'unbound' ? -2 : -1);
  return [...sessions].sort((a, b) => (order === 'recent' ? time(b) - time(a) : 0) || byName(a, b));
}

/** R-315. Two files can name one session, which asks only once. */
export function countWaiting(sessions: readonly { ref?: string; state: DerivedState }[]): number {
  return new Set(sessions.filter(({ state }) => state === 'needs-input').map(({ ref }) => ref)).size;
}

/** The title of the view, the only text of it that is visible while it is collapsed (R-315). */
export function viewTitle(name: string, waiting: number, style: DecorationStyle): string {
  return waiting === 0 ? name : `${name} (${present('needs-input').badge?.[style] ?? ''} ${waiting})`;
}

/** A `ThemeIcon` id: a chat, or for `symbols` a shape of its own for each state that has a colour (R-900). */
export function treeIcon(state: DerivedState, style: DecorationStyle): string {
  // A wheel that turns in every working row would be too much.
  return style === 'symbols' && present(state).attention !== 'none'
    ? present(state).icon.replace('~spin', '')
    : 'comment-discussion';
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
export function ageOf(time: number, now: number): { value: number; unit: 'minute' | 'hour' | 'day' } {
  // The clock of a sandbox may be ahead.
  const elapsed = Math.max(0, now - time);
  if (elapsed >= DAY) {
    return { value: Math.floor(elapsed / DAY), unit: 'day' };
  }
  return elapsed >= HOUR
    ? { value: Math.floor(elapsed / HOUR), unit: 'hour' }
    : { value: Math.floor(elapsed / MINUTE), unit: 'minute' };
}

const MAX_DETAIL = 300;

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
