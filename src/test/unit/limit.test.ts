/** Reading many small files must not open them all at once. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mapLimited } from '../../core/limit';

test('runs at most the given number at a time, and keeps the order', async () => {
  let running = 0;
  let most = 0;
  const results = await mapLimited([5, 1, 4, 2, 3], 2, async (ms) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, ms));
    running--;
    return ms * 2;
  });
  assert.deepEqual(results, [10, 2, 8, 4, 6]);
  assert.equal(most, 2);
  assert.deepEqual(await mapLimited([], 2, async () => 1), []);
});
