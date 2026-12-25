/**
 * Naming (R-112, R-122, R-122a, R-141). `sanitiseJobName` guards an argv position; `uniqueTerminalName`
 * guards the *restoration key* — after a window reload the terminal name is the only property left of
 * an attachment (V-5), so a duplicate name is a correctness bug and not a cosmetic one.
 *
 * Specs: openspec/specs/session-creation, openspec/specs/attached-terminal
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { displayNameFromFile, sanitiseJobName, uniqueTerminalName } from '../../core/names';

test('the file name is the name, minus the extension', () => {
  assert.equal(displayNameFromFile('fix-token-refresh.session'), 'fix-token-refresh');
  assert.equal(displayNameFromFile('Fix.SESSION'), 'Fix');
  assert.equal(displayNameFromFile('notes.session.session'), 'notes.session');
  assert.equal(displayNameFromFile('no-extension'), 'no-extension');
  // Only the extension goes: dots inside the stem are part of the name.
  assert.equal(displayNameFromFile('v1.2.session'), 'v1.2');
});

test('sanitiseJobName keeps to the charset --name accepts', () => {
  assert.equal(sanitiseJobName('fix-token-refresh'), 'fix-token-refresh');
  assert.equal(sanitiseJobName('Fix_Token.v2'), 'Fix_Token.v2');
  assert.equal(sanitiseJobName('my session!'), 'my-session');
  assert.equal(sanitiseJobName('日本語のセッション'), 'session', 'an all-replaced name still needs a value');
  assert.equal(sanitiseJobName(''), 'session');
  assert.equal(sanitiseJobName('   '), 'session');
  assert.match(sanitiseJobName('a b  c   d'), /^a-b-c-d$/, 'runs collapse to one separator');
});

test('a sanitised name can never begin with something the CLI reads as a flag (R-610b)', () => {
  assert.equal(sanitiseJobName('--rf'), 'rf');
  assert.equal(sanitiseJobName('-bg'), 'bg');
  assert.equal(sanitiseJobName('.hidden'), 'hidden');
  assert.equal(sanitiseJobName('  --dangerously-skip-permissions  '), 'dangerously-skip-permissions');
  for (const hostile of ['-', '--', '..', '- -', '.-.-.']) {
    const name = sanitiseJobName(hostile);
    assert.ok(!name.startsWith('-') && !name.startsWith('.'), `${hostile} → ${name}`);
    assert.ok(name.length > 0);
  }
});

test('names are clipped to 64 characters, and clipping cannot reintroduce a leading dash', () => {
  assert.equal(sanitiseJobName('a'.repeat(100)).length, 64);
  assert.equal(sanitiseJobName(`--${'b'.repeat(100)}`).length, 64);
  assert.ok(!sanitiseJobName(`--${'b'.repeat(100)}`).startsWith('-'));
  assert.match(sanitiseJobName('x'.repeat(100)), /^[A-Za-z0-9._-]{1,64}$/);
});

test('every sanitised name satisfies the flag charset, for arbitrary input', () => {
  const inputs = [
    'plain',
    'with spaces',
    'tabs\there',
    'new\nline',
    'quote"and\'quote',
    'semi;colon && pipe|',
    '$(whoami)',
    '..\\..\\etc\\passwd',
    'C:\\work\\api',
    '🙂 emoji',
    '\u0000nul',
  ];
  for (const input of inputs) {
    assert.match(sanitiseJobName(input), /^[A-Za-z0-9._][A-Za-z0-9._-]{0,63}$/, JSON.stringify(input));
  }
});

test('uniqueTerminalName: basename, then parent folder, then a counter (R-122a)', () => {
  assert.equal(uniqueTerminalName('review', 'api', new Set()), 'review');
  assert.equal(uniqueTerminalName('review', 'api', new Set(['review'])), 'review (api)');
  assert.equal(uniqueTerminalName('review', 'api', new Set(['review', 'review (api)'])), 'review (2)');
  assert.equal(
    uniqueTerminalName('review', 'api', new Set(['review', 'review (api)', 'review (2)'])),
    'review (3)',
  );
  // No parent folder to disambiguate with (a file at a root, or an unknown folder).
  assert.equal(uniqueTerminalName('review', undefined, new Set(['review'])), 'review (2)');
});

test('uniqueTerminalName never returns a name already taken', () => {
  const taken = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const name = uniqueTerminalName('review', i % 2 === 0 ? 'api' : undefined, taken);
    assert.ok(!taken.has(name), `collision on iteration ${i}: ${name}`);
    taken.add(name);
  }
  assert.equal(taken.size, 50);
});
