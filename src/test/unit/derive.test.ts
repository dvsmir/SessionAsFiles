/**
 * The full cross-product of `derive()` (R-304), plus the three rules that measurement forced:
 * `blocked` is overloaded and renders neutrally (R-305), a missing `pid` means parked and never dead
 * (R-303), and "awaiting first prompt" comes from extension-side facts because `--json` has no field
 * for it (R-302).
 *
 * Spec: openspec/specs/session-status
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { derive, type DerivedState, type Facts } from '../../core/derive';
import type { AgentRow } from '../../core/rows';

const base: AgentRow = {
  id: 'deadbeef',
  kind: 'background',
  name: 'fix-token-refresh',
  cwd: 'C:\\work\\api',
  startedAt: 1_700_000_000_000,
  sessionId: 'deadbeef-1111-4222-8333-444455556666',
};

const FACT_SETS: Facts[] = [
  { hasTranscript: false, everPrompted: false },
  { hasTranscript: true, everPrompted: false },
  { hasTranscript: false, everPrompted: true },
  { hasTranscript: true, everPrompted: true },
  { hasTranscript: false, everPrompted: false, needs: 'send a prompt to start' },
  { hasTranscript: false, everPrompted: false, needs: 'approval to run npm install' },
  { hasTranscript: true, everPrompted: true, needs: 'approval to run npm install' },
];

test('no row: bound files dangle, unbound files are simply not started', () => {
  assert.equal(derive(undefined, FACT_SETS[0], true).state, 'dangling');
  assert.equal(derive(undefined, FACT_SETS[0], false).state, 'unbound');
  assert.equal(derive(undefined).state, 'unbound');
});

test('the authoritative states pass straight through, for every fact set', () => {
  const direct: [string, DerivedState][] = [
    ['working', 'working'],
    ['done', 'done'],
    ['failed', 'failed'],
    ['stopped', 'stopped'],
  ];
  for (const [rowState, expected] of direct) {
    for (const facts of FACT_SETS) {
      for (const pid of [undefined, 4321]) {
        const derived = derive({ ...base, state: rowState, pid }, facts, true);
        assert.equal(derived.state, expected, `${rowState} + pid=${pid}`);
        assert.equal(derived.parked, pid === undefined, 'pid absence is parked, nothing else');
      }
    }
  }
});

test('an unrecognised state is neutral, never a failure (R-713)', () => {
  for (const state of ['queued', 'paused', 'SOMETHING_NEW', '']) {
    assert.equal(derive({ ...base, state }, FACT_SETS[0], true).state, 'unknown');
  }
  assert.equal(derive({ ...base, state: undefined }, FACT_SETS[0], true).state, 'unknown');
});

test('blocked + no pid is an --exec job idling at a prompt, not a warning', () => {
  const derived = derive({ ...base, state: 'blocked', pid: undefined }, FACT_SETS[5], true);
  assert.equal(derived.state, 'idle');
  assert.equal(derived.parked, true);
  assert.equal(derived.evidence, undefined, 'a parked blocked row must not consume Tier 2 evidence');
});

test('a question about next steps is an ending, unless something has to be submitted (R-305)', () => {
  const facts: Facts = { hasTranscript: true, everPrompted: false, needs: 'Commit this?', turnEnded: true };
  const row = { ...base, state: 'blocked', pid: 4321 };
  // `busy`: a background task, such as a dev server, still runs.
  for (const status of ['idle', 'busy', undefined]) {
    assert.equal(derive({ ...row, status }, facts, true).state, 'done', status);
  }
  assert.equal(derive({ ...row, pid: undefined }, facts, true).state, 'done', 'parking changes nothing (R-136)');
  for (const waitingFor of ['input needed', 'permission prompt']) {
    assert.equal(derive({ ...row, status: 'waiting', waitingFor }, facts, true).state, 'needs-input');
  }
});

test('blocked + pid: the discriminators, in priority order', () => {
  const row = { ...base, state: 'blocked', pid: 4321 };

  // Tier 1 first: something has to be submitted (S-17).
  const byStatus = derive({ ...row, status: 'waiting' }, FACT_SETS[0], true);
  assert.equal(byStatus.state, 'needs-input');
  assert.equal(byStatus.evidence, 'row-status');
  assert.equal(byStatus.tier1Evidence, true);

  const byWaitingFor = derive({ ...row, waitingFor: 'approval' }, FACT_SETS[0], true);
  assert.equal(byWaitingFor.state, 'needs-input');
  assert.equal(byWaitingFor.evidence, 'row-waiting-for');
  assert.equal(byWaitingFor.tier1Evidence, true);

  // Tier 2 promotes, and only promotes.
  const byNeeds = derive(row, FACT_SETS[5], true);
  assert.equal(byNeeds.state, 'needs-input');
  assert.equal(byNeeds.evidence, 'state-json-needs');
  assert.equal(byNeeds.tier1Evidence, false, 'a file under ~/.claude is never Tier 1 evidence');

  // The CLI's own "never prompted" text must not raise a warning (R-302).
  assert.equal(derive(row, FACT_SETS[4], true).state, 'awaiting-first');

  // No evidence at all: awaiting-first only while our own facts say nothing has happened yet.
  assert.equal(derive(row, FACT_SETS[0], true).state, 'awaiting-first');
  assert.equal(derive(row, FACT_SETS[1], true).state, 'idle', 'a transcript exists, so it is idle');
  assert.equal(derive(row, FACT_SETS[2], true).state, 'idle', 'we prompted it, so it is idle');
  assert.equal(derive(row, FACT_SETS[3], true).state, 'idle');
});

test('derive is total: no combination throws and every result is a known state', () => {
  const known = new Set<DerivedState>([
    'working',
    'needs-input',
    'idle',
    'awaiting-first',
    'done',
    'failed',
    'stopped',
    'dangling',
    'unbound',
    'unknown',
  ]);
  const states = ['working', 'blocked', 'done', 'failed', 'stopped', 'weird', undefined];
  const pids = [undefined, 0, 1234];
  const statuses = [undefined, 'running', 'waiting', ''];
  const waitings = [undefined, '', ' ', 'approval'];

  let combinations = 0;
  for (const state of states) {
    for (const pid of pids) {
      for (const status of statuses) {
        for (const waitingFor of waitings) {
          for (const facts of FACT_SETS) {
            for (const bound of [true, false]) {
              const derived = derive({ ...base, state, pid, status, waitingFor }, facts, bound);
              assert.ok(known.has(derived.state), `unknown state ${derived.state}`);
              assert.equal(typeof derived.parked, 'boolean');
              combinations++;
            }
          }
        }
      }
    }
  }
  assert.ok(combinations > 1000, `expected a real cross-product, ran ${combinations}`);
});

test('pid 0 is a pid: parked means absent, not falsy', () => {
  // `pid == null` is the check; a truthiness test here would call a live job parked.
  assert.equal(derive({ ...base, state: 'working', pid: 0 }, FACT_SETS[0], true).parked, false);
});
