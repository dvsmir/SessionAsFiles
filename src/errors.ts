/**
 * The error taxonomy (spec §5.11, architecture §8). Every failure has a code, a message, a primary
 * action and a defined degraded behaviour — never a raw stderr dump in a notification (R-500).
 *
 * Its dual matters as much: no code path reports failure it has not verified either. Most of the
 * "explicitly not errors" in architecture §8 would otherwise be false alarms, and one of them
 * (eviction) fires every time the user attaches from a second window.
 */

import type { Remedy } from './core/remedy';

export type ErrorCode =
  /** VS Code's restricted mode. Not to be confused with `FOLDER_NOT_TRUSTED`. */
  | 'UNTRUSTED_WORKSPACE'
  /** Claude Code's own trust: `claude` has never been run in the folder and refuses `--bg` there. */
  | 'FOLDER_NOT_TRUSTED'
  | 'CLI_NOT_FOUND'
  | 'CLI_TOO_OLD'
  | 'AGENT_VIEW_DISABLED'
  | 'SUPERVISOR_UNREACHABLE'
  | 'SUPERVISOR_ENV_STALE'
  | 'DISPATCH_FAILED'
  | 'RESOLVE_TIMEOUT'
  | 'JOB_MISSING'
  | 'ATTACH_FAILED'
  | 'POLL_FAILED'
  | 'FILE_CONFLICT'
  | 'FILE_UNPARSEABLE'
  | 'ELEVATED_DEFAULTS'
  | 'CWD_INVALID'
  /** `sbx` is not installed, not signed in, or refused. */
  | 'SANDBOX_UNAVAILABLE'
  /** The sandbox a file names was deleted, and its sessions with it. */
  | 'SANDBOX_MISSING'
  | 'CANCELLED';

/** What a failure surface needs beyond the sentence: the editor placeholder shows these, a notification does not. */
export type SessionErrorContext = {
  /** The command line that actually ran, as `renderCommand` prints it (R-118). */
  commandLine?: string;
  /**
   * What the CLI said, bounded and redacted. Shown verbatim in the editor placeholder (spec §5.11:
   * "verbatim output + Retry"), never in a notification body (R-500).
   */
  output?: string;
  /** A command that fixes or explains the failure, which the surfaces offer to run (R-504). */
  remedy?: Remedy;
};

export class SessionError extends Error {
  readonly code: ErrorCode;
  /** Goes to the output channel, never into a notification body (R-500). */
  readonly detail?: string;
  readonly context: SessionErrorContext;

  constructor(code: ErrorCode, message: string, detail?: string, context: SessionErrorContext = {}) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
    this.detail = detail;
    this.context = context;
  }
}

export function isSessionError(error: unknown): error is SessionError {
  return error instanceof SessionError;
}

export function isCancellation(error: unknown): boolean {
  return isSessionError(error) && error.code === 'CANCELLED';
}
