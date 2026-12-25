/**
 * Sessions in a Docker sandbox (R-650…R-659, #5): names, references, paths and command lines. Pure.
 *
 * A session in a sandbox is addressed by a *reference*, `<sandbox>/<job id>`; a session on the host by
 * its bare job id. The reference is one string on purpose: it is what the file holds, what the listing
 * rows carry and what attachments and locks are keyed by, so two sandboxes that happen to use the same
 * job id never meet. Only the code that builds a command line takes it apart.
 */

import { CANONICAL_ID_RE } from './ids';
import { lastRun, parseTime } from './lastChange';
import { parseAgentRows, type AgentRow } from './rows';

/**
 * The names `sbx create` accepts: 2–63 letters, digits, hyphens and periods, where each dot-separated
 * part starts and ends with a letter or digit. Such a name can never be read as a flag.
 */
const LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
const SANDBOX_NAME_RE = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`);

export function isSandboxName(value: string): boolean {
  return value.length >= 2 && value.length <= 63 && SANDBOX_NAME_RE.test(value);
}

/** The second and last value a file may contribute to an argv array (R-613), and its only gate. */
export function assertSandboxName(value: string): string {
  if (!isSandboxName(value)) {
    throw new Error(`refusing to pass a non-sandbox-name as an argument: ${JSON.stringify(value)}`);
  }
  return value;
}

export type SessionRef = {
  /** Undefined for a session on the host. */
  sandbox?: string;
  jobId: string;
};

export function splitRef(ref: string): SessionRef {
  const at = ref.indexOf('/');
  return at === -1 ? { jobId: ref } : { sandbox: ref.slice(0, at), jobId: ref.slice(at + 1) };
}

export function joinRef(sandbox: string | undefined, jobId: string): string {
  return sandbox === undefined ? jobId : `${sandbox}/${jobId}`;
}

/** What may be written into a file as a binding (R-201). */
export function isCanonicalRef(ref: string): boolean {
  const { sandbox, jobId } = splitRef(ref);
  return CANONICAL_ID_RE.test(jobId) && (sandbox === undefined || isSandboxName(sandbox));
}

export type Mount = { host: string; guest: string };

export type SandboxInfo = {
  name: string;
  agent: string;
  running: boolean;
  /** Writable folders shared with the host. */
  mounts: Mount[];
};

/** `host:guest[:ro]`. The host side may itself contain a colon (`D:\…`), the guest side may not. */
function parseMount(value: unknown): Mount[] {
  const match = typeof value === 'string' ? /^(.+):(\/[^:]*)(?::(\w+))?$/.exec(value) : null;
  const [, host, guest, mode] = match ?? [];
  return host && guest && mode !== 'ro' ? [{ host, guest }] : [];
}

/** `sbx ls --json`. Throws when it is not a list; an entry that cannot be addressed is dropped. */
export function parseSandboxes(stdout: string): SandboxInfo[] {
  const parsed: unknown = JSON.parse(stdout.trim() || '[]');
  if (!Array.isArray(parsed)) {
    throw new Error(`sbx ls --json returned ${typeof parsed}, expected a list`);
  }
  return parsed.flatMap((item: unknown): SandboxInfo[] => {
    const raw = (item ?? {}) as Record<string, unknown>;
    if (typeof raw.name !== 'string' || !isSandboxName(raw.name)) {
      return [];
    }
    return [
      {
        name: raw.name,
        agent: typeof raw.agent === 'string' ? raw.agent : '',
        running: raw.status === 'running',
        mounts: Array.isArray(raw.mounts) ? raw.mounts.flatMap(parseMount) : [],
      },
    ];
  });
}

const segments = (p: string): string[] => p.split(/[\\/]+/).filter((part) => part !== '');

/** The parts of `p` below `parent`, or undefined when it is not inside. */
function below(parent: string, p: string, sameSegment: (a: string, b: string) => boolean): string[] | undefined {
  const outer = segments(parent);
  const inner = segments(p);
  return inner.length >= outer.length && outer.every((part, i) => sameSegment(part, inner[i] as string))
    ? inner.slice(outer.length)
    : undefined;
}

/** Where a host folder is inside the sandbox; undefined when it is not shared with it. */
export function toGuestPath(mounts: readonly Mount[], hostPath: string): string | undefined {
  for (const mount of mounts) {
    // Host paths differ in case freely, as in `samePath`.
    const rest = below(mount.host, hostPath, (a, b) => a.toLowerCase() === b.toLowerCase());
    if (rest) {
      return [mount.guest.replace(/\/+$/, ''), ...rest].join('/') || '/';
    }
  }
  return undefined;
}

/** The host folder behind a path in the sandbox; the path itself when it is not a shared folder. */
export function toHostPath(mounts: readonly Mount[], guestPath: string): string {
  for (const mount of mounts) {
    const rest = below(mount.guest, guestPath, (a, b) => a === b);
    if (rest) {
      const separator = mount.host.includes('\\') ? '\\' : '/';
      return [mount.host.replace(/[\\/]+$/, ''), ...rest].join(separator) || separator;
    }
  }
  return guestPath;
}

/**
 * One call that reads everything a poll needs: the listing, and for each job the Tier 2 facts the
 * host reads from `~/.claude/jobs` directly. A constant script, run by the sandbox's own shell: nothing
 * is ever interpolated into it (R-610). Without `jq` the details are simply missing.
 */
const DETAILS_MARK = '#session-files-details';
const TIMELINES_MARK = '#session-files-timelines';
export const LISTING_SCRIPT = [
  'claude agents --json --all || exit $?',
  `printf '\\n${DETAILS_MARK}\\n'`,
  `jq -c '{id: .daemonShort, needs, turnEnded: (.needsAsk != null), detail, interrupted: (.reapedMidWorkAt != null), ended: .lastTerminalAt, updated: .updatedAt}' "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/jobs/*/state.json 2>/dev/null`,
  `printf '\\n${TIMELINES_MARK}\\n'`,
  // The end of each timeline, only what `lastRun` reads.
  `for f in "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/jobs/*/timeline.jsonl; do d="\${f%/*}"; tail -n 200 "$f" 2>/dev/null | jq -cR --arg id "\${d##*/}" 'fromjson? | {id: $id, at, state}' 2>/dev/null; done`,
  'exit 0',
].join('; ');

/** The output of {@link LISTING_SCRIPT} as rows that look like the host's: references and host paths. */
export function parseSandboxRows(sandbox: string, mounts: readonly Mount[], stdout: string): AgentRow[] {
  const [listing = '', rest = ''] = stdout.split(DETAILS_MARK);
  const [details = '', timelines = ''] = rest.split(TIMELINES_MARK);
  const facts = new Map<string, Pick<AgentRow, 'needs' | 'turnEnded' | 'detail' | 'interrupted' | 'times'>>();
  for (const line of details.split('\n')) {
    try {
      const raw = JSON.parse(line) as Record<string, unknown>;
      const text = (value: unknown): string | undefined =>
        typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
      if (typeof raw.id === 'string') {
        facts.set(raw.id, {
          needs: text(raw.needs),
          turnEnded: raw.turnEnded === true,
          detail: text(raw.detail),
          interrupted: raw.interrupted === true,
          times: {
            endedAt: parseTime(raw.ended),
            updatedAt: parseTime(raw.updated),
            run: lastRun(timelines.split('\n').filter((step) => step.startsWith(`{"id":"${raw.id as string}"`)).join('\n')),
          },
        });
      }
    } catch {
      // Tier 2: a line that cannot be read is a detail that is not shown.
    }
  }
  return parseAgentRows(listing).map((row) => ({
    ...row,
    ...facts.get(row.id),
    id: joinRef(sandbox, row.id),
    cwd: row.cwd === undefined ? undefined : toHostPath(mounts, row.cwd),
  }));
}

/** Runs one command in a sandbox. `sbx` starts a stopped sandbox first. */
export function buildSandboxExecArgs(
  sandbox: string,
  command: readonly string[],
  options: { cwd?: string; tty?: boolean } = {},
): string[] {
  return [
    'exec',
    ...(options.tty ? ['-it'] : []),
    ...(options.cwd === undefined ? [] : ['-w', options.cwd]),
    assertSandboxName(sandbox),
    ...command,
  ];
}

/**
 * A client that does nothing but be connected, which is what keeps a sandbox running (S-13). It ends
 * when its input closes, so it cannot outlive the extension host that holds the other end.
 */
export function buildSandboxHoldArgs(sandbox: string): string[] {
  return ['exec', '-i', assertSandboxName(sandbox), 'cat'];
}

export function buildSandboxCreateArgs(sandbox: string, folder: string): string[] {
  if (folder.trim() === '' || folder.startsWith('-')) {
    throw new Error(`refusing to share ${JSON.stringify(folder)} with a sandbox`);
  }
  return ['--no-input', 'create', '--name', assertSandboxName(sandbox), 'claude', folder];
}

export function buildSandboxListArgs(): string[] {
  return ['ls', '--json'];
}

/** A free name for a new sandbox that says which folder it is for. */
export function suggestSandboxName(folderName: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  const slug = folderName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
  const base = slug === '' ? 'sessions' : `sessions-${slug}`;
  let name = base;
  for (let n = 2; used.has(name); n++) {
    name = `${base}-${n}`;
  }
  return name;
}
