/**
 * `claude agents --json --all` — the status authority (cli-contract §5). Pure parsing, no I/O.
 *
 * The shape recorded here is the one S-10 measured, and the parser is defensive in the three
 * specific ways that spike proved necessary:
 *
 *  1. `startedAt` is a **number** (epoch ms), not an ISO string. Comparing it to a string yields
 *     `NaN >= …` → always false, and no dispatch would ever bind.
 *  2. `pid` and `status` are **absent** for roughly the first two seconds of a job's life — exactly
 *     the window the binding poll runs in — and permanently absent for `--exec` jobs. Requiring
 *     them throws on the first poll.
 *  3. The top level is an array today, but nothing is assumed without checking, and unknown `state`
 *     values map to `unknown` rather than crashing (R-713).
 */

import type { JobTimes } from './lastChange';

export type KnownJobState = 'working' | 'blocked' | 'done' | 'failed' | 'stopped';

export type AgentRow = {
  /** 8 hex; background rows only. Interactive rows carry none and are not attachable (I-5). */
  id: string;
  /** Full conversation UUID. Present on every background row — no reconstruction needed (R-202). */
  sessionId?: string;
  kind: 'background' | 'interactive' | string;
  name?: string;
  cwd?: string;
  /** Epoch milliseconds. A one-shot discovery filter only — never an identity or diff key (R-222). */
  startedAt?: number;
  /** Authoritative. An unrecognised value is rendered neutrally, never as a failure (R-713). */
  state?: KnownJobState | string;
  /** Optional liveness hint, and the only in-band proxy for "real agent session" vs `--exec` job. */
  pid?: number;
  /** Optional, co-present with `pid`. `waiting` while something has to be submitted (S-17). */
  status?: string;
  /**
   * What has to be submitted: `input needed`, `permission prompt` (S-17). Older versions of the CLI do
   * not report it for background sessions (S-10).
   */
  waitingFor?: string;
  /**
   * Not from the listing. A session in a sandbox brings its Tier 2 facts along, because its `state.json`
   * is not on this machine (see core/sandbox). `interrupted`: its process was ended from outside.
   */
  needs?: string;
  turnEnded?: boolean;
  detail?: string;
  interrupted?: boolean;
  times?: JobTimes;
};

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function toRow(value: unknown): AgentRow | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const id = asString(raw.id);
  const kind = asString(raw.kind) ?? 'background';
  if (!id) {
    // Interactive rows have no id (I-5). Nothing in this extension can address them.
    return undefined;
  }
  return {
    id: id.toLowerCase(),
    sessionId: asString(raw.sessionId)?.toLowerCase(),
    kind,
    name: asString(raw.name),
    cwd: asString(raw.cwd),
    startedAt: asNumber(raw.startedAt),
    state: asString(raw.state),
    pid: asNumber(raw.pid),
    status: asString(raw.status),
    waitingFor: asString(raw.waitingFor),
  };
}

/**
 * Parse a `claude agents --json --all` payload into background rows. Throws on output that is not
 * JSON or not a list — the caller maps that to `POLL_FAILED`, which freezes decorations with a
 * "stale since" tooltip rather than showing something wrong (R-502).
 */
export function parseAgentRows(stdout: string): AgentRow[] {
  const text = stdout.trim();
  if (text === '') {
    return [];
  }
  const parsed: unknown = JSON.parse(text);

  let list: unknown[];
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (typeof parsed === 'object' && parsed !== null) {
    // Never assume the top level is an array without checking (contract §5). If a future build
    // wraps the list, take the first array-valued property rather than failing the poll.
    const candidate = Object.values(parsed as Record<string, unknown>).find((v) => Array.isArray(v));
    if (!Array.isArray(candidate)) {
      throw new Error('agents --json returned an object with no list of rows');
    }
    list = candidate;
  } else {
    throw new Error(`agents --json returned ${typeof parsed}, expected a list of rows`);
  }

  const rows: AgentRow[] = [];
  for (const item of list) {
    const row = toRow(item);
    if (row && row.kind === 'background') {
      rows.push(row);
    }
  }
  return rows;
}

/** Case-insensitive, separator-normalised path comparison — Windows cwds differ in case freely. */
export function samePath(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) {
    return false;
  }
  return normalisePath(a) === normalisePath(b);
}

export function normalisePath(p: string): string {
  return p.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** True when `p` is `parent` or below it, segment-aware so `…/Session` never matches `…/SessionX`. */
export function isPathInside(parent: string, p: string): boolean {
  const a = normalisePath(parent);
  const b = normalisePath(p);
  return b === a || b.startsWith(`${a}/`);
}

/**
 * The binding filter of R-222: `kind === 'background'` ∧ `cwd` ∧ `name` ∧
 * `startedAt >= dispatchTime`, newest first. `startedAt` mutates once shortly after the row appears
 * (+1289 ms observed), which a `>=` filter tolerates — but it must never be cached or diffed on.
 */
export function findDispatchedRow(
  rows: readonly AgentRow[],
  criteria: { cwd: string; name: string; dispatchTime: number },
): AgentRow | undefined {
  const candidates = rows.filter(
    (row) =>
      samePath(row.cwd, criteria.cwd) &&
      row.name === criteria.name &&
      typeof row.startedAt === 'number' &&
      row.startedAt >= criteria.dispatchTime,
  );
  candidates.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  return candidates[0];
}

/**
 * Sessions that no file names (R-312), in the workspace and outside it (R-314). `real` gives the real
 * path of a folder, so that a link or a short Windows path is not taken for another project.
 */
export function rowsWithoutFile(
  rows: readonly AgentRow[],
  named: readonly string[],
  roots: readonly string[],
  real: (folder: string) => string,
): { inside: AgentRow[]; outside: AgentRow[] } {
  const taken = new Set(named.flatMap((id) => findRowById(rows, id)?.id ?? []));
  const inside: AgentRow[] = [];
  const outside: AgentRow[] = [];
  for (const row of rows) {
    if (taken.has(row.id)) {
      continue;
    }
    const folder = row.cwd === undefined ? undefined : real(row.cwd);
    (folder !== undefined && roots.some((root) => isPathInside(real(root), folder)) ? inside : outside).push(row);
  }
  return { inside, outside };
}

/** Look a binding up by exact id, else by the ≥6-char prefix form `attach` accepts (I-3). */
export function findRowById(rows: readonly AgentRow[], id: string): AgentRow | undefined {
  const exact = rows.find((row) => row.id === id);
  if (exact) {
    return exact;
  }
  // The job id, without the sandbox a reference may start with.
  const digits = id.length - (id.lastIndexOf('/') + 1);
  if (digits >= 6 && digits < 8) {
    const prefixed = rows.filter((row) => row.id.startsWith(id));
    if (prefixed.length === 1) {
      return prefixed[0];
    }
  }
  return undefined;
}
