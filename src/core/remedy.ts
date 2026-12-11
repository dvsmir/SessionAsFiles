/**
 * A fix the user can *run* from an error, not just read about (issue #1 follow-up). An error that knows
 * its remedy carries one of these; the editor placeholder shows the exact command with a Run button,
 * and a notification offers it as a button.
 *
 * The set is closed on purpose. A remedy names a kind plus the extension's own values (the dispatch
 * cwd, a job id that passed {@link assertJobId}), and the argv is built here — never from the CLI's
 * text, never from file content (R-620). That matters twice over because remedies also travel as
 * command arguments, where any caller could hand one in: {@link parseRemedy} re-validates them.
 *
 * Pure, so it is unit-tested without an extension host.
 */

import * as path from 'path';

import { buildAgentViewArgs, buildLogsArgs } from './argv';
import { assertJobId, isShortId } from './ids';

export type Remedy =
  /** FOLDER_NOT_TRUSTED: an interactive `claude` in the folder, whose first run shows the trust prompt. */
  | { kind: 'trustFolder'; cwd: string }
  /** RESOLVE_TIMEOUT: the agent view for the folder, where the unidentified job can be found. */
  | { kind: 'agentView'; cwd: string }
  /** A job that failed right after starting: its own output says why. */
  | { kind: 'jobLogs'; cwd: string; jobId: string };

export type RemedyKind = Remedy['kind'];

/** Arguments after the resolved executable. The trust remedy is the bare interactive CLI. */
export function remedyArgs(remedy: Remedy): string[] {
  switch (remedy.kind) {
    case 'trustFolder':
      return [];
    case 'agentView':
      return buildAgentViewArgs(remedy.cwd);
    case 'jobLogs':
      return buildLogsArgs(assertJobId(remedy.jobId));
  }
}

/**
 * Whether the failed action can be re-attempted automatically while the remedy runs. Only trust: once
 * the prompt is accepted the very same dispatch succeeds, so the placeholder keeps trying and hands
 * over to the session by itself. The other remedies are for reading, and change nothing.
 */
export function remedyUnblocksRetry(remedy: Remedy): boolean {
  return remedy.kind === 'trustFolder';
}

/** A remedy from an untyped source (a command argument), or `undefined` if it is not a valid one. */
export function parseRemedy(value: unknown): Remedy | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const candidate = value as Record<string, unknown>;
  const cwd = candidate.cwd;
  if (typeof cwd !== 'string' || !isAbsoluteAnywhere(cwd) || cwd.startsWith('-')) {
    return undefined;
  }
  switch (candidate.kind) {
    case 'trustFolder':
      return { kind: 'trustFolder', cwd };
    case 'agentView':
      return { kind: 'agentView', cwd };
    case 'jobLogs':
      return typeof candidate.jobId === 'string' && isShortId(candidate.jobId)
        ? { kind: 'jobLogs', cwd, jobId: candidate.jobId }
        : undefined;
    default:
      return undefined;
  }
}

/** Absolute on either platform, so the unit tests mean the same thing on Windows and elsewhere. */
function isAbsoluteAnywhere(p: string): boolean {
  return path.win32.isAbsolute(p) || path.posix.isAbsolute(p);
}
