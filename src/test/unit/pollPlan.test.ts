/**
 * When the listing is read (R-801, R-805, R-811). Both mistakes are invisible: polling for nobody, and a
 * view that never updates.
 *
 * Spec: openspec/specs/status-polling
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { nextInterval, wantsHostListing, wantsPoll } from '../../core/pollPlan';

const base = {
  sessions: [], viewVisible: false, focused: true, holdsSandbox: false, hasAttachments: false, failures: 0,
  activeMs: 4_000, idleMs: 15_000,
};
const working = [{ state: 'working' as const }];
const idle = [{ state: 'idle' as const }];

test('without a session in a file only the visible view needs a listing (R-811)', () => {
  assert.equal(wantsPoll([], false), false);
  assert.equal(nextInterval(base), undefined);
  assert.equal(wantsPoll([], true), true);
  assert.equal(nextInterval({ ...base, viewVisible: true }), 15_000);
});

test('the view does not make polling faster, and not in an unfocused window (R-801)', () => {
  assert.equal(nextInterval({ ...base, viewVisible: true, sessions: idle }), 15_000);
  assert.equal(nextInterval({ ...base, viewVisible: true, sessions: working }), 4_000);
  assert.equal(nextInterval({ ...base, viewVisible: true, focused: false }), undefined);
});

test('the cadence without the view is as before (R-801, R-805)', () => {
  assert.equal(nextInterval({ ...base, sessions: idle }), 15_000);
  assert.equal(nextInterval({ ...base, sessions: idle, hasAttachments: true }), 4_000);
  assert.equal(nextInterval({ ...base, sessions: [{ state: 'needs-input' }] }), 4_000);
  assert.equal(nextInterval({ ...base, sessions: working, focused: false }), undefined);
  assert.equal(nextInterval({ ...base, sessions: working, focused: false, holdsSandbox: true }), 15_000);
  assert.deepEqual([1, 2, 3, 9].map((failures) => nextInterval({ ...base, sessions: idle, failures })), [2_000, 4_000, 8_000, 60_000]);
});

test('sandboxed sessions alone do not need the listing of the host, the view does', () => {
  const boxed = [{ state: 'working' as const, sandbox: 'box' }];
  assert.equal(wantsHostListing(boxed, false), false);
  assert.equal(wantsHostListing(boxed, true), true);
  assert.equal(wantsHostListing([...boxed, ...idle], false), true);
});
