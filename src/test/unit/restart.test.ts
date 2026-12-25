/**
 * Restart Session's respawn sequence (R-153, #2). The failure this guards against is a quiet one: a
 * refused `respawn` closed the user's terminal and nothing reopened it. Each step is a fake that
 * records its name, so every test states the exact order of what happened and what did not.
 *
 * Spec: openspec/specs/session-lifecycle
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  respawnKeepingViewer,
  type RespawnResult,
  type RestartOutcome,
  type RestartSteps,
} from '../../core/restart';

const OK: RespawnResult = { code: 0, stdout: '', stderr: '' };
const REFUSED: RespawnResult = { code: 1, stdout: '', stderr: '  supervisor refused respawn\n' };

type Options = {
  attached?: boolean;
  respawn?: RespawnResult;
  /** What the fresh listing says; `undefined` (set explicitly) means the listing failed. */
  listed?: boolean | undefined;
  reattachFails?: boolean;
};

function harness(options: Options = {}): { steps: RestartSteps; calls: string[] } {
  const calls: string[] = [];
  const listed = 'listed' in options ? options.listed : true;
  const steps: RestartSteps = {
    isAttached: () => options.attached ?? true,
    detach: async () => {
      calls.push('detach');
    },
    respawn: async () => {
      calls.push('respawn');
      return options.respawn ?? OK;
    },
    refresh: async () => {
      calls.push('refresh');
    },
    stillListed: async () => {
      calls.push('stillListed');
      return listed;
    },
    reattach: async () => {
      calls.push('reattach');
      if (options.reattachFails) {
        throw new Error('attach failed');
      }
    },
  };
  return { steps, calls };
}

/** Narrows to the failure branch, so a test that expected one fails loudly on a success. */
function failed(outcome: RestartOutcome): Extract<RestartOutcome, { kind: 'respawn-failed' }> {
  if (outcome.kind !== 'respawn-failed') {
    throw new Error(`expected a respawn failure, got ${JSON.stringify(outcome)}`);
  }
  return outcome;
}

test('a restart detaches the viewer before respawn and re-attaches it after the refresh', async () => {
  const { steps, calls } = harness();
  const outcome = await respawnKeepingViewer(steps);
  assert.deepEqual(outcome, { kind: 'restarted', wasAttached: true });
  assert.deepEqual(calls, ['detach', 'respawn', 'refresh', 'reattach']);
});

test('a restart without a viewer neither detaches nor opens one', async () => {
  const { steps, calls } = harness({ attached: false });
  const outcome = await respawnKeepingViewer(steps);
  assert.deepEqual(outcome, { kind: 'restarted', wasAttached: false });
  assert.deepEqual(calls, ['respawn', 'refresh']);
});

test('after a successful respawn, a failed re-attach is the error: it is thrown, not swallowed', async () => {
  const { steps } = harness({ reattachFails: true });
  await assert.rejects(respawnKeepingViewer(steps), /attach failed/);
});

test('#2: a failed respawn brings the viewer back when the job is still listed', async () => {
  const { steps, calls } = harness({ respawn: REFUSED, listed: true });
  const outcome = await respawnKeepingViewer(steps);
  assert.deepEqual(outcome, { kind: 'respawn-failed', detail: 'supervisor refused respawn', viewer: 'reattached' });
  assert.deepEqual(calls, ['detach', 'respawn', 'stillListed', 'reattach']);
});

test('a failed respawn does not re-attach to a job the listing no longer has (R-153)', async () => {
  const { steps, calls } = harness({ respawn: REFUSED, listed: false });
  const outcome = await respawnKeepingViewer(steps);
  assert.deepEqual(outcome, { kind: 'respawn-failed', detail: 'supervisor refused respawn', viewer: 'job-gone' });
  assert.deepEqual(calls, ['detach', 'respawn', 'stillListed']);
});

test('a listing that could not be read is not evidence the job is gone (R-502): the viewer comes back', async () => {
  const { steps, calls } = harness({ respawn: REFUSED, listed: undefined });
  const outcome = failed(await respawnKeepingViewer(steps));
  assert.equal(outcome.viewer, 'reattached');
  assert.deepEqual(calls, ['detach', 'respawn', 'stillListed', 'reattach']);
});

test('a failed re-attach after a failed respawn is an outcome, not a second thrown error', async () => {
  const { steps } = harness({ respawn: REFUSED, reattachFails: true });
  const outcome = failed(await respawnKeepingViewer(steps));
  assert.equal(outcome.viewer, 'reattach-failed');
  assert.match(String(outcome.reattachError), /attach failed/);
});

test('a failed respawn without a viewer reads no listing and opens nothing', async () => {
  const { steps, calls } = harness({ attached: false, respawn: REFUSED });
  const outcome = await respawnKeepingViewer(steps);
  assert.deepEqual(outcome, { kind: 'respawn-failed', detail: 'supervisor refused respawn', viewer: 'none' });
  assert.deepEqual(calls, ['respawn']);
});

test('a failed respawn never refreshes as if it had succeeded', async () => {
  for (const listed of [true, false, undefined]) {
    const { steps, calls } = harness({ respawn: REFUSED, listed });
    await respawnKeepingViewer(steps);
    assert.ok(!calls.includes('refresh'), `refresh called with listed=${String(listed)}`);
  }
});

test('a respawn killed by a signal (no exit code) is a failure', async () => {
  const { steps } = harness({ respawn: { code: null, stdout: '', stderr: '' } });
  failed(await respawnKeepingViewer(steps));
});

test('the failure detail is stderr, or stdout when stderr is empty, trimmed', async () => {
  const detailOf = async (respawn: RespawnResult): Promise<string> =>
    failed(await respawnKeepingViewer(harness({ attached: false, respawn }).steps)).detail;
  assert.equal(await detailOf(REFUSED), 'supervisor refused respawn');
  assert.equal(await detailOf({ code: 2, stdout: ' job not found \n', stderr: '' }), 'job not found');
});
