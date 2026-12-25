/**
 * Where Claude Code keeps its state (cli-contract §8). Tier 2 throughout: these paths may only
 * trigger a poll, enrich a tooltip, or answer "does a transcript exist yet?" — never determine
 * displayed state or identity. Pure path arithmetic, no I/O.
 *
 * `CLAUDE_CONFIG_DIR` relocates the whole tree and yields a separate supervisor instance, so every
 * derivation goes through one resolver and nothing hard-codes `~/.claude` (R-703).
 */

import * as path from 'path';

export function claudeConfigDir(env: NodeJS.ProcessEnv, home: string): string {
  const override = env.CLAUDE_CONFIG_DIR?.trim();
  return override ? path.resolve(override) : path.join(home, '.claude');
}

export function jobsDir(configDir: string): string {
  return path.join(configDir, 'jobs');
}

export function sessionsDir(configDir: string): string {
  return path.join(configDir, 'sessions');
}

export function jobStatePath(configDir: string, jobId: string): string {
  return path.join(configDir, 'jobs', jobId, 'state.json');
}

/** A line per step of the job, the newest at the end (S-18). */
export function jobTimelinePath(configDir: string, jobId: string): string {
  return path.join(configDir, 'jobs', jobId, 'timeline.jsonl');
}

export function daemonLogPath(configDir: string): string {
  return path.join(configDir, 'daemon.log');
}

export function userSettingsPath(configDir: string): string {
  return path.join(configDir, 'settings.json');
}

/**
 * The transcript directory name for a working directory. Path separators **and dots** become `-`
 * (I-6, corrected in S-4): a separators-only rule silently breaks for any dotted path segment — a
 * `first.last` account name, a `.config` directory, a versioned folder. Implemented as a character
 * class for exactly that reason.
 */
export function mangleCwd(cwd: string): string {
  return cwd.replace(/[\\/:.]/g, '-');
}

export function transcriptDir(configDir: string, cwd: string): string {
  return path.join(configDir, 'projects', mangleCwd(cwd));
}

export function transcriptPath(configDir: string, cwd: string, conversationUuid: string): string {
  return path.join(transcriptDir(configDir, cwd), `${conversationUuid}.jsonl`);
}
