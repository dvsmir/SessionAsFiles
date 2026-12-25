/**
 * When a session last changed its state (R-311). The cases are those of S-18; a wrong one only shows as a
 * wrong age and a strange order, which nobody would report.
 *
 * Spec: openspec/specs/sessions-view
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lastChange, lastRun, parseTime, type JobTimes, type Observed } from '../../core/lastChange';
import type { DerivedState } from '../../core/derive';

const T = Date.parse('2026-12-25T10:00:00.000Z');
const line = (minute: number, state: string): string =>
  JSON.stringify({ at: new Date(T + minute * 60_000).toISOString(), state, detail: 'x', text: 'y' });
const at = (minute: number): number => T + minute * 60_000;

test('the last run of one state is found', () => {
  assert.deepEqual(lastRun([line(0, 'working'), line(1, 'blocked')].join('\n')), { state: 'blocked', since: at(1), at: at(1) });
  assert.deepEqual(lastRun([line(0, 'blocked'), line(2, 'working'), line(3, 'working'), line(5, 'working'), ''].join('\n')), {
    state: 'working', since: at(2), at: at(5),
  });
  assert.deepEqual(lastRun([line(1, 'done'), line(2, 'done')].join('\n')), { state: 'done', since: at(1), at: at(2) });
});

test('a cut first line and lines that cannot be read are left out', () => {
  assert.deepEqual(lastRun(['ate":"working"}', line(4, 'done'), 'null', '{}', '{"at":"never","state":"done"}', '7'].join('\n')), {
    state: 'done', since: at(4), at: at(4),
  });
  assert.equal(lastRun(''), undefined);
  assert.equal(lastRun('garbage\n[]'), undefined);
});

test('times are read as numbers or ISO texts', () => {
  assert.equal(parseTime('2026-12-25T10:00:00.000Z'), T);
  assert.equal(parseTime(5), 5);
  for (const value of [null, undefined, '', 'soon', NaN, {}]) {
    assert.equal(parseTime(value), undefined);
  }
});

const change = (state: DerivedState, times: JobTimes, more: { waiting?: boolean; observed?: Observed } = {}): number | undefined =>
  lastChange({ state, waiting: false, times, startedAt: at(0), ...more });
const run = (state: string, since: number, last = since): JobTimes['run'] => ({ state, since: at(since), at: at(last) });

test('an ending has its own time, stops included', () => {
  for (const state of ['done', 'failed', 'stopped'] as const) {
    assert.equal(change(state, { endedAt: at(9), updatedAt: at(30), run: run('blocked', 4) }), at(9));
  }
  assert.equal(change('done', { updatedAt: at(30), run: run('blocked', 4) }), at(4), 'a turn that ended with a question');
  assert.equal(change('failed', { updatedAt: at(8), run: run('working', 4) }), at(8), 'a process that was killed');
});

test('an open question is not in the timeline', () => {
  assert.equal(change('needs-input', { updatedAt: at(8), run: run('blocked', 4) }, { waiting: true }), at(8));
  assert.equal(change('needs-input', { updatedAt: at(8), run: run('working', 4) }), at(8));
  assert.equal(change('needs-input', { updatedAt: at(8), run: run('blocked', 4) }), at(4), 'an older CLI, or a later rewrite');
});

test('a working session does not move with every step', () => {
  assert.equal(change('working', { updatedAt: at(9), run: run('working', 3, 8) }), at(3));
  assert.equal(change('working', { updatedAt: at(9) }), at(0));
  assert.equal(change('working', { updatedAt: at(9), run: run('blocked', 3, 5) }), at(5), 'goes on; seen by nobody');
  assert.equal(change('working', { run: run('blocked', 3) }, { observed: { from: 'idle', at: at(7) } }), at(7));
  assert.equal(change('working', { run: run('working', 3) }, { observed: { from: 'needs-input', at: at(7) } }), at(7), 'answered');
  assert.equal(change('working', { run: run('working', 3) }, { observed: { from: 'idle', at: at(7) } }), at(3), 'seen late');
});

test('at the prompt since the turn ended, or since the restart', () => {
  assert.equal(change('idle', { updatedAt: at(90), run: run('blocked', 4) }), at(4));
  assert.equal(change('idle', { run: run('blocked', 4) }, { observed: { from: 'stopped', at: at(7) } }), at(7), 'restarted');
  assert.equal(change('idle', { run: run('blocked', 4) }, { observed: { from: 'working', at: at(5) } }), at(4), 'seen late');
  assert.equal(change('idle', { updatedAt: at(5) }), at(5));
  assert.equal(change('idle', {}), at(0), 'nothing is recorded');
  assert.equal(change('unbound', {}), undefined);
  assert.equal(change('dangling', { updatedAt: at(5) }), undefined);
});
