/**
 * Which tab is which (R-309). A wrong answer sends the user to the wrong session, so each case checks
 * both that the right match is found and that a doubtful one is not made.
 *
 * Spec: openspec/specs/attached-terminal
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { matchTabs, type TabMatch, type TabMatchInput } from '../../core/tabMatch';

const match = (input: Partial<TabMatchInput<string>>): TabMatch<string> =>
  matchTabs({ tabs: [], asked: [], ordered: false, known: new Map(), panel: new Set(), ...input });

const matched = (matches: [number, string][], panel: number[] = []): TabMatch<string> => ({
  kind: 'matched',
  matches,
  panel,
});

test('one new tab and one new number belong together (R-309)', () => {
  assert.deepEqual(match({ tabs: ['a'], asked: [1] }), matched([[1, 'a']]));
  // A panel terminal took number 2 and was never asked about.
  assert.deepEqual(match({ tabs: ['a', 'b'], asked: [1, 3], known: new Map([[1, 'a']]) }), matched([[3, 'b']]));
});

test('several new tabs need the order of a new registration', () => {
  const input = { tabs: ['c', 'a', 'b'], asked: [4, 1, 2] };
  assert.deepEqual(match(input), { kind: 'needs-order' });
  assert.deepEqual(
    match({ ...input, ordered: true }),
    matched([
      [4, 'c'],
      [1, 'a'],
      [2, 'b'],
    ]),
  );
});

test('after a reload the order decides, not the size of the number', () => {
  // Measured after an extension host restart (S-16).
  assert.deepEqual(
    match({ tabs: ['e1', 'e3', 'p1', 'e2'], asked: [1, 4, 3, 2], ordered: true }),
    matched([
      [1, 'e1'],
      [4, 'e3'],
      [3, 'p1'],
      [2, 'e2'],
    ]),
  );
});

test('numbers of the terminal panel are set aside once all tabs are known', () => {
  const known = new Map([[1, 'a']]);
  assert.deepEqual(match({ tabs: ['a'], asked: [1, 3, 2], known }), matched([], [3, 2]));
  // From then on a new tab is found at once, whatever the panel's list asks.
  const panel = new Set([2, 3]);
  assert.deepEqual(match({ tabs: ['a', 'b'], asked: [1, 3, 2, 4], known, panel }), matched([[4, 'b']]));
});

test('a different count means that nobody knows', () => {
  assert.deepEqual(match({ tabs: ['a', 'b'], asked: [1, 2, 3], ordered: true }), { kind: 'unsure' });
  assert.deepEqual(match({ tabs: ['a', 'b'], asked: [1], ordered: true }), { kind: 'unsure' });
  assert.deepEqual(match({ tabs: ['a'], asked: [], ordered: true }), { kind: 'unsure' });
});

test('in a window that was just loaded the numbers of the panel come last', () => {
  const input = { tabs: ['ask', 'work', 'fin'], asked: [1, 2, 3, 5, 4], ordered: true };
  assert.deepEqual(
    match({ ...input, panelLast: 2 }),
    matched(
      [
        [1, 'ask'],
        [2, 'work'],
        [3, 'fin'],
      ],
      [5, 4],
    ),
  );
  // Only when the panel accounts for all of the others, and only in such a window.
  assert.deepEqual(match({ ...input, panelLast: 1 }), { kind: 'unsure' });
  assert.deepEqual(match(input), { kind: 'unsure' });
});

test('an order that contradicts what is known is not used', () => {
  const known = new Map([[1, 'a']]);
  assert.deepEqual(match({ tabs: ['b', 'c', 'a'], asked: [1, 2, 3], ordered: true, known }), { kind: 'unsure' });
});

test('an ambiguous name gets no match and does not disturb the others', () => {
  assert.deepEqual(match({ tabs: [undefined], asked: [1] }), matched([]));
  assert.deepEqual(
    match({ tabs: [undefined, 'b', undefined], asked: [1, 2, 3], ordered: true }),
    matched([[2, 'b']]),
  );
});

test('terminals that move between the panel and the editor area stay known', () => {
  const known = new Map([
    [1, 'a'],
    [2, 'b'],
  ]);
  // b went to the panel, and two others came.
  assert.deepEqual(
    match({ tabs: ['a', 'c', 'd'], asked: [1, 3, 4, 2], ordered: true, known }),
    matched([
      [3, 'c'],
      [4, 'd'],
    ]),
  );
  // A panel terminal came into the editor area.
  assert.deepEqual(
    match({ tabs: ['a', 'p'], asked: [1, 5], ordered: true, known, panel: new Set([5]) }),
    matched([[5, 'p']]),
  );
});
