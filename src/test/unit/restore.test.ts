/**
 * Startup restoration (R-134, #8): which tab is our leftover, and which shell is not a client.
 *
 * Spec: openspec/specs/closing-and-restoring
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findReplacements, isPlainShell, parseRecords, type RecordedAttachment, type TabFacts } from '../../core/restore';

const lost = (jobId: string, viewColumn: number, index: number): RecordedAttachment => ({
  file: `file:///${jobId}.session`,
  jobId,
  terminalName: jobId,
  position: { viewColumn, index, groupSize: 1 },
});
const tab = (viewColumn: number, index: number, patch: Partial<TabFacts> = {}): TabFacts => ({
  viewColumn,
  index,
  label: 'powershell',
  groupSize: 1,
  isTerminal: true,
  ...patch,
});
const none = new Set<string>();

test('two same-named shells are told apart by position', () => {
  const first = tab(1, 0);
  const second = tab(2, 0);
  const found = findReplacements([lost('b', 2, 0), lost('a', 1, 0)], [first, second], none);
  assert.equal(found.get('a'), first);
  assert.equal(found.get('b'), second);
});

test('a terminal anywhere else is left alone', () => {
  assert.equal(findReplacements([lost('a', 1, 0)], [tab(1, 1), tab(2, 0)], none).size, 0);
});

test('a file, a shifted tab and an adopted attachment are left alone', () => {
  const records = [lost('a', 1, 0)];
  assert.equal(findReplacements(records, [tab(1, 0, { isTerminal: false })], none).size, 0);
  assert.equal(findReplacements(records, [tab(1, 0, { groupSize: 2 })], none).size, 0);
  assert.equal(findReplacements(records, [tab(1, 0, { label: 'Beta' })], new Set(['Beta'])).size, 0);
});

test('one tab is never claimed twice, and a record without a position claims none', () => {
  assert.equal(findReplacements([lost('a', 1, 0), lost('b', 1, 0)], [tab(1, 0)], none).size, 1);
  assert.equal(findReplacements([{ ...lost('a', 1, 0), position: undefined }], [tab(1, 0)], none).size, 0);
});

test('only a known shell disproves a client; claude, unknown and not-yet-known do not', () => {
  assert.ok(isPlainShell('pwsh'));
  assert.ok(isPlainShell('zsh'));
  for (const shell of ['claude', 'node', 'something-new', undefined]) {
    assert.equal(isPlainShell(shell), false);
  }
});

test('records of 0.2 are read, malformed ones are dropped', () => {
  const old = { file: 'file:///a.session', jobId: 'abcdef12', terminalName: 'a' };
  assert.deepEqual(parseRecords([old, null, { file: 1 }, { ...old, position: { viewColumn: 'x' } }]), [old, old]);
  assert.deepEqual(parseRecords(undefined), []);
});
