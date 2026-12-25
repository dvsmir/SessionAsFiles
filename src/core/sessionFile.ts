/**
 * The whole `.session` file format: a job id on the first line, and nothing else that is parsed
 * (R-200). For a session in a Docker sandbox the line is `<sandbox>/<job id>`, and before it has
 * started, `<sandbox>/` (R-651). Pure — no `vscode`, no I/O, so the property tests run without an extension host.
 *
 * Reading is liberal, writing is strict (R-201). Everything from the first line break onward is
 * inert (R-213) and must survive write-back byte for byte (R-220) — which is why the replacement
 * has a byte-level variant: it never decodes what it is not going to look at.
 */

import { CANONICAL_ID_RE, SHORT_ID_RE, UUID_RE, shortIdFromUuid } from './ids';
import { isSandboxName, joinRef, splitRef } from './sandbox';

export type ParsedSessionFile =
  | {
      kind: 'unbound';
      /** The sandbox the session will start in; absent for the host. */
      sandbox?: string;
    }
  | {
      kind: 'bound';
      /**
       * The session reference: the job id, after `<sandbox>/` when it is in one. The job id is
       * lowercased, and reduced to the short form when the file held a UUID.
       */
      id: string;
      /** False when the first line was not already exactly the canonical 8-hex id. */
      canonical: boolean;
      source: 'short' | 'uuid' | 'prefixed';
    }
  | { kind: 'unparseable'; firstLine: string; reason: string };

const BOM = '﻿';
const BOM_BYTES = [0xef, 0xbb, 0xbf];

/** Index of the first `\r` or `\n`, or -1. Everything from there on is inert. */
function firstBreakIndex(text: string): number {
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' || c === '\r') {
      return i;
    }
  }
  return -1;
}

export function firstLineOf(text: string): string {
  const body = text.startsWith(BOM) ? text.slice(BOM.length) : text;
  const at = firstBreakIndex(body);
  return at === -1 ? body : body.slice(0, at);
}

/**
 * R-201's accepted forms: a bare short id, a bare conversation UUID, an `id: <value>` prefix, and
 * any surrounding whitespace. An empty or whitespace-only first line is a valid *unbound* file
 * (R-210) — that is what makes "New File… → foo.session → open" work. Anything else is a parse
 * failure, which opens as text with a diagnostic and is never dispatched from (R-212).
 */
export function parseSessionText(text: string): ParsedSessionFile {
  const firstLine = firstLineOf(text);
  const trimmed = firstLine.trim();
  if (trimmed === '') {
    return { kind: 'unbound' };
  }

  let value = trimmed;
  let prefixed = false;
  const labelled = /^id\s*:\s*(\S+)\s*$/i.exec(trimmed);
  if (labelled?.[1]) {
    value = labelled[1];
    prefixed = true;
  }
  const { sandbox, jobId } = splitRef(value);
  if (sandbox !== undefined && !isSandboxName(sandbox)) {
    return { kind: 'unparseable', firstLine, reason: 'the part before the slash is not a sandbox name' };
  }
  if (sandbox !== undefined && jobId === '') {
    return { kind: 'unbound', sandbox };
  }
  const lower = jobId.toLowerCase();

  if (UUID_RE.test(lower)) {
    return { kind: 'bound', id: joinRef(sandbox, shortIdFromUuid(lower)), canonical: false, source: 'uuid' };
  }
  if (SHORT_ID_RE.test(lower)) {
    const canonical = !prefixed && firstLine === joinRef(sandbox, lower) && CANONICAL_ID_RE.test(lower);
    return {
      kind: 'bound',
      id: joinRef(sandbox, lower),
      canonical,
      source: prefixed ? 'prefixed' : 'short',
    };
  }
  return {
    kind: 'unparseable',
    firstLine,
    reason:
      value.length > 64
        ? 'the first line is too long to be a job id'
        : 'the first line is neither empty nor a job id (8 hex characters) nor a conversation UUID',
  };
}

/**
 * Replace line 1 and nothing else (R-220). A file with no line break at all and no content is
 * created as `id\n`; every other file keeps its exact bytes from the first break onward, including
 * CRLF, BOM, trailing whitespace and unicode.
 */
export function replaceFirstLineText(text: string, id: string): string {
  const hasBom = text.startsWith(BOM);
  const body = hasBom ? text.slice(BOM.length) : text;
  const at = firstBreakIndex(body);
  const prefix = hasBom ? BOM : '';
  if (at === -1) {
    return body.trim() === '' ? `${prefix}${id}\n` : `${prefix}${id}`;
  }
  return `${prefix}${id}${body.slice(at)}`;
}

function bytesStartWithBom(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 3 &&
    bytes[0] === BOM_BYTES[0] &&
    bytes[1] === BOM_BYTES[1] &&
    bytes[2] === BOM_BYTES[2]
  );
}

/**
 * The byte-level twin of {@link replaceFirstLineText}, used when the file is not open as a
 * `TextDocument`. Operating on bytes is what makes "byte-identical from the first line break
 * onward" literally true — nothing below line 1 is decoded, re-encoded, or normalised.
 */
export function replaceFirstLineBytes(bytes: Uint8Array, id: string): Uint8Array {
  const hasBom = bytesStartWithBom(bytes);
  const start = hasBom ? BOM_BYTES.length : 0;
  let at = -1;
  for (let i = start; i < bytes.length; i++) {
    if (bytes[i] === 0x0a || bytes[i] === 0x0d) {
      at = i;
      break;
    }
  }

  const idBytes = new TextEncoder().encode(id);
  const tail = at === -1 ? new Uint8Array(0) : bytes.subarray(at);
  const onlyWhitespace =
    at === -1 && bytes.subarray(start).every((b) => b === 0x20 || b === 0x09);
  const suffix = at === -1 && onlyWhitespace ? new TextEncoder().encode('\n') : tail;

  const out = new Uint8Array(start + idBytes.length + suffix.length);
  out.set(bytes.subarray(0, start), 0);
  out.set(idBytes, start);
  out.set(suffix, start + idBytes.length);
  return out;
}

/** Decode just enough of a file to parse it — the inert part is never decoded. */
export function firstLineOfBytes(bytes: Uint8Array): string {
  const start = bytesStartWithBom(bytes) ? BOM_BYTES.length : 0;
  let end = bytes.length;
  for (let i = start; i < bytes.length; i++) {
    if (bytes[i] === 0x0a || bytes[i] === 0x0d) {
      end = i;
      break;
    }
  }
  return new TextDecoder('utf-8').decode(bytes.subarray(start, end));
}

export function parseSessionBytes(bytes: Uint8Array): ParsedSessionFile {
  return parseSessionText(firstLineOfBytes(bytes));
}

/** The exact content of a file the extension creates from scratch (R-201, R-651). */
export function newSessionFileContent(firstLine?: string): string {
  return firstLine ? `${firstLine}\n` : '';
}
