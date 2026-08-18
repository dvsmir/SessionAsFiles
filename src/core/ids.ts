/**
 * Job and conversation identity. Pure — no `vscode`, no I/O.
 *
 * A job's short id is 8 hex characters (contract I-1); `claude attach` accepts the short id or a
 * prefix of at least 6 characters (I-3) and rejects the full UUID and the name (I-4). The short id
 * equals the first 8 hex characters of the conversation UUID (I-2, 11/11) — used as a recovery hint
 * only, never as identity or state (R-203).
 */

/** The only shape a value read from a file may have before it can reach an argv array (R-613). */
export const SHORT_ID_RE = /^[0-9a-f]{6,8}$/;

/** Canonical persisted form: exactly 8 lowercase hex characters (R-201). */
export const CANONICAL_ID_RE = /^[0-9a-f]{8}$/;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isShortId(value: string): boolean {
  return SHORT_ID_RE.test(value);
}

export function isCanonicalId(value: string): boolean {
  return CANONICAL_ID_RE.test(value);
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/**
 * The recovery hint of R-203, in the one direction it is still used: deriving a lookup prefix for a
 * dangling file. Never call this to decide identity or state — a live row carries `sessionId`
 * outright (R-202).
 */
export function shortIdFromUuid(uuid: string): string {
  return uuid.slice(0, 8);
}

/**
 * Guard for every argv construction site (R-613). Throws rather than returning a boolean so a
 * missing check cannot silently pass a hostile string to the CLI.
 */
export function assertJobId(value: string): string {
  if (!isShortId(value)) {
    throw new Error(`refusing to pass a non-id as an argument: ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * True when two values identify the same job, allowing either one to be the ≥6-character prefix form
 * that `attach` accepts (I-3). Symmetric on purpose: a file may hold a 6- or 7-character id while a
 * row always carries all 8, and callers should not have to remember which side is which.
 */
export function idMatches(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  // Below six characters a prefix is not unique enough to be an identity claim.
  return shorter.length >= 6 && longer.startsWith(shorter);
}
