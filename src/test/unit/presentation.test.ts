/**
 * Presentation invariants (R-300, R-301, R-303, R-306, R-900, R-905). The accessibility rule is only
 * real if something checks it on every state, including states added later: a glyph *and* words, never
 * colour alone, and a badge that fits the two-character API limit.
 *
 * The other half is R-306 — *when* the Explorer speaks. A regression there is silent in the worst way:
 * a badge that flickers along with an agent's progress is exactly the distraction the design rejects,
 * and no screenshot review catches it reliably.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Derived, DerivedState } from '../../core/derive';
import {
  attentionOf,
  badgesFile,
  badgesFolder,
  comparePriority,
  PARKED_TOOLTIP,
  present,
  presentDerived,
  rollup,
} from '../../core/presentation';

const ALL_STATES: DerivedState[] = [
  'needs-input',
  'failed',
  'working',
  'done',
  'idle',
  'awaiting-first',
  'stopped',
  'unknown',
  'dangling',
  'unbound',
];

const derived = (state: DerivedState, parked = false): Derived => ({ state, parked, tier1Evidence: false });

test('every state has an icon and words, so nothing depends on colour (R-900)', () => {
  for (const state of ALL_STATES) {
    const p = present(state);
    assert.ok(p.icon.length > 0, `${state} has no icon`);
    assert.ok(p.label.trim().length > 0, `${state} has no label`);
    assert.ok(!/^#/.test(p.color ?? ''), `${state} hard-codes a colour (R-905)`);
  }
});

test('a badge is at most two characters — a hard API limit', () => {
  for (const state of ALL_STATES) {
    const badge = present(state).badge;
    if (badge !== undefined) {
      assert.ok(badge.length >= 1 && badge.length <= 2, `${state} badge ${JSON.stringify(badge)}`);
    }
  }
});

// The table describes every state; whether the Explorer *shows* it is `badgesFile`'s business, below.
test('only "not started" is undecorated: an unbound file is not a status', () => {
  assert.equal(present('unbound').badge, undefined);
  assert.equal(present('unbound').color, undefined);
  for (const state of ALL_STATES.filter((s) => s !== 'unbound')) {
    assert.ok(present(state).badge, `${state} needs a badge`);
    assert.ok(present(state).color, `${state} needs a colour`);
  }
});

test('the yellow warning belongs to exactly one state (R-305)', () => {
  const yellow = ALL_STATES.filter((state) => present(state).color === 'charts.yellow');
  assert.deepEqual(yellow, ['needs-input'], 'nothing else may claim attention');
});

test('priorities are a strict total order, worst-first (R-301)', () => {
  const priorities = ALL_STATES.map((state) => present(state).priority);
  assert.equal(new Set(priorities).size, priorities.length, 'two states share a priority');
  const sorted = [...ALL_STATES].sort(comparePriority);
  assert.deepEqual(sorted, ALL_STATES, 'the table is already listed in aggregation order');
  // The three that matter for a collapsed folder.
  assert.ok(comparePriority('needs-input', 'failed') < 0);
  assert.ok(comparePriority('failed', 'working') < 0);
  assert.ok(comparePriority('working', 'done') < 0);
  assert.ok(comparePriority('done', 'unbound') < 0);
  assert.equal(comparePriority('idle', 'idle'), 0);
});

test('an unrecognised state falls back to neutral rather than throwing (R-713)', () => {
  const fallback = present('surprise' as DerivedState);
  assert.equal(fallback.label, present('unknown').label);
  assert.equal(fallback.badge, '?');
  // A state nobody has classified must not invent a reason to interrupt.
  assert.equal(attentionOf('surprise' as DerivedState), 'none');
});

test('every state says why it would want the user, and progress never does (R-306)', () => {
  for (const state of ALL_STATES) {
    assert.ok(['question', 'finished', 'none'].includes(attentionOf(state)), `${state} is unclassified`);
  }
  assert.deepEqual(
    ALL_STATES.filter((state) => attentionOf(state) === 'question'),
    ['needs-input'],
    'a question is a question — nothing else may pose as one',
  );
  assert.deepEqual(
    ALL_STATES.filter((state) => attentionOf(state) === 'finished'),
    ['failed', 'done'],
    'ended is ended, well or badly',
  );
  // The point of R-306, stated where it can fail: working is progress, and progress is not an event.
  assert.equal(attentionOf('working'), 'none');
});

test('a file badges only when the session wants something (R-306)', () => {
  const badged = ALL_STATES.filter((state) => badgesFile(state, 'attention'));
  assert.deepEqual(badged, ['needs-input', 'failed', 'done'], 'the whole default vocabulary');
  assert.equal(badgesFile('working', 'attention'), false, 'no progress indicator');
  for (const quiet of ['idle', 'awaiting-first', 'stopped', 'unknown', 'dangling', 'unbound'] as DerivedState[]) {
    assert.equal(badgesFile(quiet, 'attention'), false, `${quiet} must stay quiet`);
  }
});

test('level "all" brings back every glyph the table has (R-306)', () => {
  for (const state of ALL_STATES) {
    assert.equal(badgesFile(state, 'all'), present(state).badge !== undefined, state);
  }
  assert.equal(badgesFile('working', 'all'), true, 'the ambient view is still reachable');
  assert.equal(badgesFile('unbound', 'all'), false, 'a file that never started is not a session');
});

test('a folder speaks only for a question, never for work in progress (R-301, R-306)', () => {
  for (const state of ALL_STATES) {
    assert.equal(badgesFolder(state, 'attention'), state === 'needs-input', state);
    assert.equal(badgesFolder(state, 'all'), badgesFile(state, 'all'), `${state} at level all`);
  }
});

test('the rollup keeps a folder clean unless something inside is asking (R-301, R-306)', () => {
  const item = (state: DerivedState): { state: DerivedState } => ({ state });
  const stateOf = (i: { state: DerivedState }): DerivedState => i.state;

  // The distracting case, and the reason for the change: an agent hard at work, plus a finished one.
  const busy = [item('working'), item('done'), item('idle')];
  assert.equal(rollup(busy, stateOf, 'attention'), undefined, 'nothing here needs the user');

  // Add a question and the ancestor lights up — for the question, not for the work.
  const asking = [...busy, item('needs-input')];
  const rolled = rollup(asking, stateOf, 'attention');
  assert.equal(rolled?.winner.state, 'needs-input');
  assert.deepEqual(rolled?.visible.map(stateOf), ['needs-input'], 'the tooltip counts questions only');

  // A failure is worth badging on the file, but it is not a question, so it does not roll up.
  assert.equal(rollup([item('failed'), item('done')], stateOf, 'attention'), undefined);

  // At level all the old behaviour is intact: everything counts and the worst state wins.
  const everything = rollup(asking, stateOf, 'all');
  assert.equal(everything?.winner.state, 'needs-input');
  assert.equal(everything?.visible.length, 4);
  assert.equal(rollup([item('done'), item('working')], stateOf, 'all')?.winner.state, 'working');

  assert.equal(rollup([], stateOf, 'all'), undefined, 'an empty folder is not a status');
  assert.equal(rollup([item('unbound')], stateOf, 'all'), undefined, 'nor is a folder of unstarted files');
});

test('parked keeps the badge and drops the emphasis (R-303, R-136)', () => {
  const working = presentDerived(derived('working', true));
  assert.equal(working.badge, present('working').badge, 'the state is still what it is');
  assert.equal(working.color, 'descriptionForeground', 'but it must not read as an alert');

  // A failure is still a failure whether or not a process is parked… but it is de-emphasised too,
  // because "parked" is the reason there is no process, not a second problem.
  assert.equal(presentDerived(derived('failed', true)).color, 'descriptionForeground');
  assert.equal(presentDerived(derived('failed', false)).color, 'errorForeground');

  // Unbound has no emphasis to lose, and must not gain one.
  assert.equal(presentDerived(derived('unbound', true)).color, undefined);

  // Not parked: untouched.
  for (const state of ALL_STATES) {
    assert.deepEqual(presentDerived(derived(state, false)), present(state), state);
  }
});

test('presentDerived never mutates the shared table', () => {
  presentDerived(derived('needs-input', true));
  assert.equal(present('needs-input').color, 'charts.yellow');
});

test('the parked tooltip explains rather than alarms (R-136)', () => {
  assert.match(PARKED_TOOLTIP, /parked/);
  assert.ok(!/error|dead|crash|fail/i.test(PARKED_TOOLTIP), PARKED_TOOLTIP);
});
