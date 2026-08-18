/**
 * Presentation invariants (R-300, R-301, R-303, R-900, R-905). The accessibility rule is only real if
 * something checks it on every state, including states added later: a glyph *and* words, never colour
 * alone, and a badge that fits the two-character API limit.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Derived, DerivedState } from '../../core/derive';
import { comparePriority, PARKED_TOOLTIP, present, presentDerived } from '../../core/presentation';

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
