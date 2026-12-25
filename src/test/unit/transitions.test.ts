/**
 * Notification rules (R-330…R-333). The failure modes are all "too many": a toast on the first poll,
 * a toast after every reload, ten toasts when ten sessions finish together. Each one is a rule here.
 *
 * Specs: openspec/specs/notifications, openspec/specs/explorer-badges
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DerivedState } from '../../core/derive';
import {
  announces,
  coalesce,
  countKinds,
  isInformed,
  NOTIFICATION_LEVELS,
  reconcileViewed,
  type Announcement,
} from '../../core/transitions';

const ALL_STATES: DerivedState[] = [
  'needs-input',
  'failed',
  'done',
  'working',
  'idle',
  'awaiting-first',
  'stopped',
  'unknown',
  'dangling',
  'unbound',
];

test('only states that describe a job are informed; "no row yet" is not (R-333)', () => {
  assert.deepEqual(
    ALL_STATES.filter(isInformed),
    ['needs-input', 'failed', 'done', 'working', 'idle', 'awaiting-first', 'stopped'],
  );
  // Every bound file is `dangling` between activation and the first poll.
  assert.equal(isInformed('dangling'), false);
  assert.equal(isInformed('unbound'), false);
  assert.equal(isInformed('unknown'), false);
});

test('a question is announced on the transition into it, at the default level (R-330)', () => {
  assert.equal(announces('working', 'needs-input', 'needsInput'), 'needs-input');
  assert.equal(announces('idle', 'needs-input', 'needsInput'), 'needs-input');
  assert.equal(announces('awaiting-first', 'needs-input', 'needsInput'), 'needs-input');
});

test('never on a poll that changes nothing (R-330)', () => {
  for (const state of ALL_STATES) {
    for (const level of NOTIFICATION_LEVELS) {
      assert.equal(announces(state, state, level), undefined, `${state} → ${state} at ${level}`);
    }
  }
});

test('the first sighting of a session is not a transition (R-333)', () => {
  // Nothing remembered: fresh file, or a workspace opened for the first time.
  assert.equal(announces(undefined, 'needs-input', 'all'), undefined);
  assert.equal(announces(undefined, 'done', 'all'), undefined);
  // The first poll after activation moves every bound file from `dangling` to its real state.
  assert.equal(announces('dangling', 'needs-input', 'all'), undefined);
  assert.equal(announces('unbound', 'done', 'all'), undefined);
  assert.equal(announces('unknown', 'failed', 'all'), undefined);
});

test('finishing is announced only when asked for (R-331)', () => {
  assert.equal(announces('working', 'done', 'needsInput'), undefined);
  assert.equal(announces('working', 'failed', 'needsInput'), undefined);
  assert.equal(announces('working', 'done', 'all'), 'done');
  assert.equal(announces('working', 'failed', 'all'), 'failed');
});

test('"none" is silent for every transition (R-331)', () => {
  for (const previous of ALL_STATES) {
    for (const next of ALL_STATES) {
      assert.equal(announces(previous, next, 'none'), undefined, `${previous} → ${next}`);
    }
  }
});

test('nothing else is ever a toast: going back to work, idling, stopping (R-330)', () => {
  for (const level of NOTIFICATION_LEVELS) {
    assert.equal(announces('needs-input', 'working', level), undefined, 'answered — the user did that');
    assert.equal(announces('working', 'idle', level), undefined);
    assert.equal(announces('working', 'stopped', level), undefined, 'the user stopped it');
    assert.equal(announces('done', 'working', level), undefined);
    assert.equal(announces('working', 'dangling', level), undefined, 'the job vanished — R-151, not a toast');
  }
});

test('the same question asked twice is announced twice — it is a new transition', () => {
  assert.equal(announces('working', 'needs-input', 'needsInput'), 'needs-input');
  assert.equal(announces('needs-input', 'working', 'needsInput'), undefined);
  assert.equal(announces('working', 'needs-input', 'needsInput'), 'needs-input');
});

const a = (kind: Announcement<string>['kind'], item: string = kind): Announcement<string> => ({ item, kind });

test('up to two toasts show individually; more collapse into one summary (R-332)', () => {
  assert.deepEqual(coalesce([], 0), { individual: [] });
  assert.deepEqual(coalesce([a('needs-input')], 0), { individual: [a('needs-input')] });
  const two = [a('needs-input', 'x'), a('done', 'y')];
  assert.deepEqual(coalesce(two, 0), { individual: two });

  const three = [...two, a('failed', 'z')];
  const plan = coalesce(three, 0);
  assert.deepEqual(plan.individual, []);
  assert.deepEqual(plan.summary, three, 'the whole batch is summarised, not just the overflow');
});

test('toasts already shown in the window count toward the limit (R-332)', () => {
  const one = [a('needs-input')];
  assert.deepEqual(coalesce(one, 1), { individual: one }, 'second toast in five seconds is fine');
  assert.deepEqual(coalesce(one, 2).individual, [], 'a third collapses');
  assert.deepEqual(coalesce(one, 2).summary, one);
});

test('the summary counts by kind', () => {
  const counts = countKinds([a('needs-input', 'p'), a('needs-input', 'q'), a('done', 'r')]);
  assert.deepEqual(counts, { 'needs-input': 2, done: 1, failed: 0 });
});

// R-307: what the tracker remembers about "the user looked at this", and when it restores the flag.

test('looking at a session records the state it was in (R-307)', () => {
  assert.deepEqual(reconcileViewed(undefined, 'done', true), { viewed: 'done', restore: false });
  assert.deepEqual(reconcileViewed('working', 'needs-input', true), { viewed: 'needs-input', restore: false });
});

test('after a reload a remembered match restores the seen flag (R-307)', () => {
  assert.deepEqual(reconcileViewed('done', 'done', false), { viewed: 'done', restore: true });
  assert.deepEqual(reconcileViewed('needs-input', 'needs-input', false), { viewed: 'needs-input', restore: true });
});

test('a state the user has not looked at forgets the memory, so the next ending is news again (R-307)', () => {
  // done, looked at, restarted → working: the memory goes …
  assert.deepEqual(reconcileViewed('done', 'working', false), { viewed: undefined, restore: false });
  // … so when it finishes again there is nothing to match, and the badge comes back.
  assert.deepEqual(reconcileViewed(undefined, 'done', false), { viewed: undefined, restore: false });
});

test('uninformed states neither confirm nor invalidate what was looked at (R-307, R-333)', () => {
  // Every bound file is `dangling` between activation and the first poll; the memory must survive it.
  assert.deepEqual(reconcileViewed('done', 'dangling', false), { viewed: 'done', restore: false });
  assert.deepEqual(reconcileViewed('needs-input', 'unbound', false), { viewed: 'needs-input', restore: false });
  assert.deepEqual(reconcileViewed(undefined, 'unknown', true), { viewed: undefined, restore: false });
});
