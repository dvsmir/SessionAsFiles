/**
 * The `agents --json --all` parser and the R-222 binding filter. Every assertion here corresponds to
 * something S-10 measured; the three hazards are called out by name because each of them, on its own,
 * silently prevents any dispatch from ever binding.
 *
 * Specs: openspec/specs/session-creation, openspec/specs/claude-code-cli
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  findDispatchedRow,
  findRowById,
  isPathInside,
  normalisePath,
  parseAgentRows,
  rowsWithoutFile,
  samePath,
  type AgentRow,
} from '../../core/rows';

/** A 9-key background row: the shape once a job is a couple of seconds old. */
const SETTLED = {
  id: 'deadbeef',
  sessionId: 'DEADBEEF-1111-4222-8333-444455556666',
  kind: 'background',
  name: 'fix-token-refresh',
  cwd: 'C:\\work\\api',
  startedAt: 1_700_000_000_000,
  state: 'working',
  pid: 4321,
  status: 'running',
};

/** A 7-key row: the shape for the first ~2 s, and permanently for `--exec` jobs (no pid, no status). */
const FRESH = {
  id: 'cafebabe',
  sessionId: 'CAFEBABE-1111-4222-8333-444455556666',
  kind: 'background',
  name: 'fix-token-refresh',
  cwd: 'C:\\work\\api',
  startedAt: 1_700_000_000_500,
  state: 'blocked',
};

test('a row missing pid and status still parses (hazard 2)', () => {
  const rows = parseAgentRows(JSON.stringify([FRESH]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.pid, undefined);
  assert.equal(rows[0]?.status, undefined);
  assert.equal(rows[0]?.state, 'blocked');
});

test('ids and session ids are lowercased so comparisons are stable', () => {
  const rows = parseAgentRows(JSON.stringify([SETTLED]));
  assert.equal(rows[0]?.id, 'deadbeef');
  assert.equal(rows[0]?.sessionId, 'deadbeef-1111-4222-8333-444455556666');
});

test('only background rows survive; interactive rows have no id (I-5)', () => {
  const rows = parseAgentRows(
    JSON.stringify([SETTLED, { kind: 'interactive', cwd: 'C:\\work\\api' }, { ...FRESH, kind: 'interactive' }]),
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['deadbeef'],
  );
});

test('empty and wrapped payloads (cli-contract §5)', () => {
  assert.deepEqual(parseAgentRows(''), []);
  assert.deepEqual(parseAgentRows('   \n'), []);
  assert.deepEqual(parseAgentRows('[]'), []);
  // Nothing assumes the top level is an array without checking.
  assert.equal(parseAgentRows(JSON.stringify({ agents: [SETTLED] })).length, 1);
  assert.throws(() => parseAgentRows('not json'));
  assert.throws(() => parseAgentRows('42'));
  assert.throws(() => parseAgentRows(JSON.stringify({ total: 1 })));
});

test('a row without an id is dropped rather than crashing the poll', () => {
  assert.deepEqual(parseAgentRows(JSON.stringify([{ kind: 'background', name: 'x' }, null, 7, SETTLED])), [
    {
      id: 'deadbeef',
      sessionId: 'deadbeef-1111-4222-8333-444455556666',
      kind: 'background',
      name: 'fix-token-refresh',
      cwd: 'C:\\work\\api',
      startedAt: 1_700_000_000_000,
      state: 'working',
      pid: 4321,
      status: 'running',
      waitingFor: undefined,
    },
  ]);
});

test('startedAt is a number, and a string would fail every comparison (hazard 1)', () => {
  const withIsoString = parseAgentRows(
    JSON.stringify([{ ...FRESH, startedAt: '2023-11-14T22:13:20.500Z' }]),
  );
  assert.equal(withIsoString[0]?.startedAt, undefined, 'a non-numeric startedAt must be dropped, not coerced');
  // …and a dropped startedAt must not match a dispatch, since it cannot be proven to be newer.
  assert.equal(
    findDispatchedRow(withIsoString, { cwd: FRESH.cwd, name: FRESH.name, dispatchTime: 1 }),
    undefined,
  );
});

test('the binding filter matches on kind + cwd + name + startedAt (R-222)', () => {
  const rows = parseAgentRows(JSON.stringify([SETTLED, FRESH]));
  const criteria = { cwd: 'C:\\work\\api', name: 'fix-token-refresh', dispatchTime: 1_700_000_000_400 };

  // Newest first: both rows share cwd and name, but only one started after the dispatch.
  assert.equal(findDispatchedRow(rows, criteria)?.id, 'cafebabe');
  // A job that started before the dispatch is never the job we just created.
  assert.equal(findDispatchedRow([{ ...SETTLED }], criteria), undefined);
  // A different name or cwd never matches, however recent.
  assert.equal(findDispatchedRow(rows, { ...criteria, name: 'other' }), undefined);
  assert.equal(findDispatchedRow(rows, { ...criteria, cwd: 'C:\\work\\web' }), undefined);
});

test('startedAt mutating upward after the row appears still matches (>=, never cached)', () => {
  const criteria = { cwd: 'C:\\work\\api', name: 'fix-token-refresh', dispatchTime: 1_700_000_000_000 };
  const first = findDispatchedRow(parseAgentRows(JSON.stringify([FRESH])), criteria);
  const later = findDispatchedRow(
    parseAgentRows(JSON.stringify([{ ...FRESH, startedAt: FRESH.startedAt + 1289 }])),
    criteria,
  );
  assert.equal(first?.id, 'cafebabe');
  assert.equal(later?.id, 'cafebabe');
});

test('cwd comparison is case-insensitive and separator-agnostic (Windows)', () => {
  assert.ok(samePath('C:\\Work\\API', 'c:/work/api'));
  assert.ok(samePath('C:\\work\\api\\', 'C:\\work\\api'));
  assert.ok(!samePath('C:\\work\\api', 'C:\\work\\apix'));
  assert.ok(!samePath(undefined, 'C:\\work\\api'));
  assert.equal(normalisePath('C:\\Work\\API\\'), 'c:/work/api');
});

test('isPathInside is segment-aware', () => {
  assert.ok(isPathInside('C:\\work', 'C:\\work\\api\\deep'));
  assert.ok(isPathInside('C:\\work', 'C:\\work'));
  assert.ok(!isPathInside('C:\\work', 'C:\\workshop'));
});

test('lookup by id falls back to the ≥6-character prefix form (I-3)', () => {
  const rows = parseAgentRows(JSON.stringify([SETTLED, FRESH]));
  assert.equal(findRowById(rows, 'deadbeef')?.id, 'deadbeef');
  assert.equal(findRowById(rows, 'deadbe')?.id, 'deadbeef');
  assert.equal(findRowById(rows, 'ffffff'), undefined);
  // An ambiguous prefix resolves to nothing rather than to a guess.
  const twins = parseAgentRows(JSON.stringify([SETTLED, { ...FRESH, id: 'deadbe00' }]));
  assert.equal(findRowById(twins, 'deadbe'), undefined);
});

test('sessions without a file are split by workspace, compared by real path (R-312, R-314)', () => {
  const row = (id: string, cwd?: string, state = 'done'): AgentRow => ({ id, cwd, state, kind: 'background' });
  const rows = [
    row('aaaaaaa1', 'C:\\Users\\LONGNA~1\\app\\src'),
    row('aaaaaaa2', '/work/lib'),
    row('aaaaaaa3', 'D:\\else'),
    row('aaaaaaa4'),
    row('aaaaaaa5', 'D:\\app', 'stopped'),
    row('bbbbbbb1', 'D:\\app'),
  ];
  const real = (folder: string): string => folder.replace('C:\\Users\\LONGNA~1\\app', 'D:\\app').replace('/work', '/real');
  const { inside, outside } = rowsWithoutFile(rows, ['bbbbbb', 'cccccccc'], ['D:\\app', '/real/lib'], real);
  // Whatever the state: `done` is also a session that waits at its prompt.
  assert.deepEqual(inside.map(({ id }) => id), ['aaaaaaa1', 'aaaaaaa2', 'aaaaaaa5']);
  assert.deepEqual(outside.map(({ id }) => id), ['aaaaaaa3', 'aaaaaaa4']);
});
