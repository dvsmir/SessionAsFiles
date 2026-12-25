/**
 * Every argument list the extension ever spawns. Pure, so the security rules are unit-testable
 * without a process:
 *
 *  - No shell, anywhere: these are argv arrays for `shell: false` against a **native executable**
 *    (R-610, R-701). `spawn('cmd.exe', ['/c', …])` satisfies the letter of "argv array" and is still
 *    injection-vulnerable — a bare `&&` element passes through unquoted and executes (S-9).
 *  - Dispatch flags come only from settings, plus the file's *name* and *folder* — never its
 *    contents (R-200, R-620).
 *  - `--dangerously-skip-permissions` is not constructible from anything (R-621).
 *  - The only file-derived value that can reach an argv array is an id matching `[0-9a-f]{6,8}`
 *    (R-613), enforced by {@link assertJobId}.
 */

import { assertJobId } from './ids';

export type DispatchDefaults = {
  model?: string | null;
  effort?: string | null;
  permissionMode?: string | null;
  agent?: string | null;
  addDirs?: string[];
  tui?: TuiMode;
};

/**
 * Which TUI renderer a dispatched session uses (R-125). `inherit` adds no flag at all, leaving the
 * CLI's own resolution — the user's `~/.claude/settings.json`, `CLAUDE_CODE_NO_FLICKER`, and the
 * auto-off cases (screen reader, tmux control mode, Windows over SSH, post-crash) — untouched.
 */
export type TuiMode = 'fullscreen' | 'default' | 'inherit';

export const TUI_MODES = ['fullscreen', 'default', 'inherit'] as const;

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** Modes that need a confirmation before the first dispatch that uses them (R-622). */
export const ELEVATED_PERMISSION_MODES = ['auto', 'dontAsk', 'bypassPermissions'];

/** Flags the extension must never construct, at any setting (R-621). */
const FORBIDDEN = /^--(allow-)?dangerously-skip-permissions$/i;

function flagValue(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.startsWith('-')) {
    // A value that looks like a flag would be consumed as one. Drop it rather than pass it on: the
    // root command silently accepts unknown flags, so a mistake here would fail *invisibly* (cli-contract §9).
    return undefined;
  }
  return trimmed;
}

/**
 * `claude --bg` with no prompt — the creation path (R-110, R-111). No prompt is ever synthesised
 * (R-103, R-631).
 */
export function buildDispatchArgs(name: string, defaults: DispatchDefaults): string[] {
  const args = ['--bg', '--name', name];

  const model = flagValue(defaults.model);
  if (model) {
    args.push('--model', model);
  }
  const effort = flagValue(defaults.effort);
  if (effort && (EFFORTS as readonly string[]).includes(effort)) {
    // `--effort` does *not* validate its argument (S-5: `--effort ultra` was accepted and ran), so
    // the extension validates it here or a typo silently changes behaviour.
    args.push('--effort', effort);
  }
  const permissionMode = flagValue(defaults.permissionMode);
  if (permissionMode) {
    args.push('--permission-mode', permissionMode);
  }
  const agent = flagValue(defaults.agent);
  if (agent) {
    args.push('--agent', agent);
  }
  for (const dir of defaults.addDirs ?? []) {
    const value = flagValue(dir);
    if (value) {
      args.push('--add-dir', value);
    }
  }

  const settings = buildSettingsOverride(defaults.tui);
  if (settings) {
    args.push('--settings', settings);
  }

  for (const arg of args) {
    if (FORBIDDEN.test(arg)) {
      throw new Error(`refusing to construct ${arg}`);
    }
  }
  return args;
}

/**
 * The `--settings` payload (R-125). Verified (S-11): `claude --bg --settings '{"tui":"fullscreen"}'`
 * reaches the worker's `launch.args` **and** is recorded in the job's `respawnFlags`, so `respawn`
 * — the extension's Restart — keeps the renderer without a second flag.
 *
 * This is a *closed* mapping from an enum to one of two literal strings, never a JSON passthrough.
 * A setting that let a workspace inject arbitrary settings JSON would hand it `permissions`,
 * `apiKeyHelper` and `env` in a single value — the same class of hole R-620 closes for flags.
 */
function buildSettingsOverride(tui: TuiMode | undefined): string | undefined {
  switch (tui) {
    case 'fullscreen':
      return '{"tui":"fullscreen"}';
    case 'default':
      return '{"tui":"default"}';
    default:
      return undefined;
  }
}

/** The attach client: the whole of it (R-120). */
export function buildAttachArgs(jobId: string): string[] {
  return ['attach', assertJobId(jobId)];
}

export function buildAgentsArgs(): string[] {
  // Always `--all`: it is measured free (430 vs 436 ms) and is the only way to get a deterministic
  // row set. Filtering happens in-process (R-803).
  return ['agents', '--json', '--all'];
}

export function buildStopArgs(jobId: string): string[] {
  return ['stop', assertJobId(jobId)];
}

export function buildRemoveArgs(jobId: string): string[] {
  return ['rm', assertJobId(jobId)];
}

/** Restart is a plain `respawn`: identity-preserving, so the binding never needs rewriting (S-5). */
export function buildRespawnArgs(jobId: string): string[] {
  return ['respawn', assertJobId(jobId)];
}

export function buildLogsArgs(jobId: string): string[] {
  return ['logs', assertJobId(jobId)];
}

/**
 * The interactive agent view narrowed to one folder — where a job that could not be identified after
 * dispatch can be found by eye (R-504, `RESOLVE_TIMEOUT`). The folder is the extension's own
 * dispatch cwd, so it is absolute; anything that could read as a flag is refused, not passed.
 */
export function buildAgentViewArgs(cwd: string): string[] {
  if (cwd.trim() === '' || cwd.startsWith('-')) {
    throw new Error(`refusing to pass ${JSON.stringify(cwd)} as --cwd`);
  }
  return ['agents', '--cwd', cwd];
}

export function buildDaemonStatusArgs(): string[] {
  return ['daemon', 'status'];
}

export function buildVersionArgs(): string[] {
  return ['--version'];
}

export function buildDoctorArgs(): string[] {
  return ['doctor'];
}

/** Human-readable rendering of a command line for the placeholder and the log (R-118, R-501). */
export function renderCommand(executable: string, args: readonly string[]): string {
  const parts = [executable, ...args].map((part) => (/\s/.test(part) ? JSON.stringify(part) : part));
  return parts.join(' ');
}
