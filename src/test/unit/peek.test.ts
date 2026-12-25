/**
 * The session's words in a notification and in the snapshot (R-331).
 *
 * Specs: openspec/specs/notifications, openspec/specs/session-lifecycle
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clipQuote, MAX_QUOTE, stripTerminal } from '../../core/peek';

test('a short question is quoted whole, on one line', () => {
  assert.equal(clipQuote('  Keep both\n  behind a setting? '), 'Keep both behind a setting?');
});

test('a question of exactly the limit is not cut', () => {
  const text = 'a'.repeat(MAX_QUOTE);
  assert.equal(clipQuote(text), text);
});

test('a long question is cut at a word and ends in …, within the limit', () => {
  const clipped = clipQuote('word '.repeat(60));
  assert.ok([...clipped].length <= MAX_QUOTE);
  assert.match(clipped, /word…$/);
});

test('one very long word is cut inside instead of being dropped', () => {
  const clipped = clipQuote(`See https://example.com/${'x'.repeat(200)}`);
  assert.equal([...clipped].length, MAX_QUOTE);
  assert.match(clipped, /x…$/);
});

test('cutting never splits a surrogate pair', () => {
  const clipped = clipQuote('😀'.repeat(200));
  assert.equal(clipped, `${'😀'.repeat(MAX_QUOTE - 1)}…`);
});

test('colours, cursor moves, titles and links are removed from a snapshot; the text stays', () => {
  const raw =
    '\x1b]0;title\x07\x1b[H\x1b[1;32mWhich one?\x1b[m   \x1b[K\r\n' +
    '\x1b]8;;https://example.com\x1b\\1. Keep\x1b]8;;\x1b\\\r\n\x1b[4;1H\x1b(B2. Drop\r\n\r\n';
  assert.equal(stripTerminal(raw), 'Which one?\n1. Keep\n2. Drop');
});

test('plain text passes through unchanged', () => {
  assert.equal(stripTerminal('a\n  b [m] ↵\n\nc'), 'a\n  b [m] ↵\n\nc');
});
