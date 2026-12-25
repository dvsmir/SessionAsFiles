/** Specs: openspec/specs/security, openspec/specs/session-file */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  assertJobId,
  idMatches,
  isCanonicalId,
  isShortId,
  isUuid,
  shortIdFromUuid,
} from '../../core/ids';

test('short ids are 6–8 lowercase hex characters', () => {
  assert.ok(isShortId('1a2b3c'));
  assert.ok(isShortId('1a2b3c4d'));
  assert.ok(!isShortId('1a2b3'), 'five characters is too short to be unambiguous');
  assert.ok(!isShortId('1a2b3c4d5'));
  assert.ok(!isShortId('1A2B3C4D'), 'ids are compared lowercased, never case-folded on the fly');
  assert.ok(!isShortId('1a2b3g'));
  assert.ok(!isShortId(''));
});

test('canonical ids are exactly eight hex characters', () => {
  assert.ok(isCanonicalId('deadbeef'));
  assert.ok(!isCanonicalId('deadbee'));
  assert.ok(!isCanonicalId('deadbeef0'));
});

test('a conversation UUID reduces to its first block', () => {
  assert.ok(isUuid('c2f4d2a1-1111-4222-8333-444455556666'));
  assert.equal(shortIdFromUuid('c2f4d2a1-1111-4222-8333-444455556666'), 'c2f4d2a1');
});

test('assertJobId is the only gate between a file and an argv array', () => {
  assert.equal(assertJobId('deadbeef'), 'deadbeef');
  // R-613: anything that is not 6–8 hex must throw rather than reach a spawn.
  for (const hostile of ['', ' ', '--bg', 'deadbeef; rm -rf /', 'dead beef', '$(whoami)', '../../etc']) {
    assert.throws(() => assertJobId(hostile), /refusing/, `accepted ${JSON.stringify(hostile)}`);
  }
});

test('idMatches accepts the prefix form the CLI accepts, and nothing shorter', () => {
  assert.ok(idMatches('deadbeef', 'deadbeef'));
  assert.ok(idMatches('deadbeef', 'deadbe'));
  assert.ok(!idMatches('deadbeef', 'dead'), 'a four-character prefix is ambiguous');
  assert.ok(!idMatches('deadbeef', 'beef'));
});
