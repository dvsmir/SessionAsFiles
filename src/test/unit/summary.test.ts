/**
 * The status bar text (R-320, R-321): hidden at zero, a weak spinner while something runs, and the
 * prominent warning background only for a question.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DerivedState } from '../../core/derive';
import { countStates, sortByUrgency, statusBarModel } from '../../core/summary';

test('unbound files are not tracked sessions', () => {
  assert.deepEqual(countStates(['unbound', 'unbound']), { tracked: 0, working: 0, needsInput: 0, finished: 0 });
  assert.deepEqual(countStates([]), { tracked: 0, working: 0, needsInput: 0, finished: 0 });
});

test('counts by what the status bar shows', () => {
  const counts = countStates(['working', 'working', 'needs-input', 'done', 'failed', 'idle', 'stopped', 'dangling']);
  assert.deepEqual(counts, { tracked: 8, working: 2, needsInput: 1, finished: 2 });
});

test('hidden at zero (R-320)', () => {
  assert.deepEqual(statusBarModel(countStates([]), false), { prominent: false });
  assert.deepEqual(statusBarModel(countStates(['unbound']), false), { prominent: false });
});

test('a tracked but quiet set shows only the count', () => {
  const model = statusBarModel(countStates(['idle', 'done']), false);
  assert.equal(model.text, '$(sparkle) 2');
  assert.equal(model.prominent, false);
});

test('running sessions add a spinner segment — weak, no background (R-320)', () => {
  const model = statusBarModel(countStates(['working', 'working', 'idle']), false);
  assert.equal(model.text, '$(sparkle) 3 · $(sync~spin) 2');
  assert.equal(model.prominent, false, 'progress must not take the warning background');
});

test('a question adds the ! segment and makes the item prominent (R-320)', () => {
  const model = statusBarModel(countStates(['working', 'needs-input', 'needs-input']), false);
  assert.equal(model.text, '$(sparkle) 3 · $(sync~spin) 1 · 2!');
  assert.equal(model.prominent, true);
});

test('a stale poll swaps the sparkle for a warning so the numbers are not read as current (R-321)', () => {
  const model = statusBarModel(countStates(['working']), true);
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
