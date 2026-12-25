/**
 * The status bar text (R-320, R-321, R-307): hidden at zero, a weak spinner while something runs,
 * the `!` count as a fact, and the prominent warning background only for a question the user has
 * not looked at yet.
 *
 * Spec: openspec/specs/status-bar
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DerivedState } from '../../core/derive';
import type { Signal } from '../../core/presentation';
import { countStates, sortByUrgency, statusBarModel } from '../../core/summary';

const unseen = (...states: DerivedState[]): Signal[] => states.map((state) => ({ state, seen: false }));
const seen = (...states: DerivedState[]): Signal[] => states.map((state) => ({ state, seen: true }));

test('unbound files are not tracked sessions', () => {
  assert.deepEqual(countStates(unseen('unbound', 'unbound')), {
    tracked: 0, working: 0, needsInput: 0, unseenNeedsInput: 0, finished: 0,
  });
  assert.deepEqual(countStates([]), { tracked: 0, working: 0, needsInput: 0, unseenNeedsInput: 0, finished: 0 });
});

test('counts by what the status bar shows', () => {
  const counts = countStates(
    unseen('working', 'working', 'needs-input', 'done', 'failed', 'idle', 'stopped', 'dangling'),
  );
  assert.deepEqual(counts, { tracked: 8, working: 2, needsInput: 1, unseenNeedsInput: 1, finished: 2 });
});

test('a question the user has looked at still counts, but not as unseen (R-307)', () => {
  const counts = countStates([...seen('needs-input'), ...unseen('needs-input')]);
  assert.equal(counts.needsInput, 2, 'both are still waiting — a fact');
  assert.equal(counts.unseenNeedsInput, 1, 'only one is news');
});

test('hidden at zero (R-320)', () => {
  assert.deepEqual(statusBarModel(countStates([]), false), { prominent: false });
  assert.deepEqual(statusBarModel(countStates(unseen('unbound')), false), { prominent: false });
});

test('a tracked but quiet set shows only the count', () => {
  const model = statusBarModel(countStates(unseen('idle', 'done')), false);
  assert.equal(model.text, '$(sparkle) 2');
  assert.equal(model.prominent, false);
});

test('running sessions add a spinner segment — weak, no background (R-320)', () => {
  const model = statusBarModel(countStates(unseen('working', 'working', 'idle')), false);
  assert.equal(model.text, '$(sparkle) 3 · $(sync~spin) 2');
  assert.equal(model.prominent, false, 'progress must not take the warning background');
});

test('an unseen question adds the ! segment and makes the item prominent (R-320)', () => {
  const model = statusBarModel(countStates(unseen('working', 'needs-input', 'needs-input')), false);
  assert.equal(model.text, '$(sparkle) 3 · $(sync~spin) 1 · 2!');
  assert.equal(model.prominent, true);
});

test('looking at the question keeps the count and drops the background (R-307)', () => {
  const model = statusBarModel(countStates([...unseen('working'), ...seen('needs-input')]), false);
  assert.equal(model.text, '$(sparkle) 2 · $(sync~spin) 1 · 1!', 'still waiting, still counted');
  assert.equal(model.prominent, false, 'but no longer news');
});

test('a stale poll swaps the sparkle for a warning so the numbers are not read as current (R-321)', () => {
  const model = statusBarModel(countStates(unseen('working')), true);
  assert.equal(model.text, '$(warning) 1 · $(sync~spin) 1');
});

test('sortByUrgency is stable within a state and most urgent first', () => {
  const items: { name: string; state: DerivedState }[] = [
    { name: 'a', state: 'idle' },
    { name: 'b', state: 'working' },
    { name: 'c', state: 'needs-input' },
    { name: 'd', state: 'working' },
    { name: 'e', state: 'done' },
  ];
  const sorted = sortByUrgency(items, (i) => i.state).map((i) => i.name);
  assert.deepEqual(sorted, ['c', 'e', 'b', 'd', 'a']);
  assert.deepEqual(items.map((i) => i.name), ['a', 'b', 'c', 'd', 'e'], 'the input is not mutated');
});
