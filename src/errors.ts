/**
 * The error taxonomy (spec §5.11, architecture §8). Every failure has a code, a message, a primary
 * action and a defined degraded behaviour — never a raw stderr dump in a notification (R-500).
 *
 * Its dual matters as much: no code path reports failure it has not verified either. Most of the
 * "explicitly not errors" in architecture §8 would otherwise be false alarms, and one of them
 * (eviction) fires every time the user attaches from a second window.
 */

export type ErrorCode =
  | 'UNTRUSTED_WORKSPACE'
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
  | 'CANCELLED';

export class SessionError extends Error {
  readonly code: ErrorCode;
  /** Goes to the output channel, never into a notification body (R-500). */
  readonly detail?: string;

  constructor(code: ErrorCode, message: string, detail?: string) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
    this.detail = detail;
  }
}

export function isSessionError(error: unknown): error is SessionError {
  return error instanceof SessionError;
}

export function isCancellation(error: unknown): boolean {
  return isSessionError(error) && error.code === 'CANCELLED';
}
