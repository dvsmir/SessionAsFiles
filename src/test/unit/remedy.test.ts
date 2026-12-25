/**
 * Runnable fixes (R-504). A remedy becomes an argv array for a terminal, and it can arrive as a command
 * argument from any caller, so the builder is a closed set and the parser trusts nothing.
 *
 * Spec: openspec/specs/errors
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildAgentViewArgs } from '../../core/argv';
import { parseRemedy, remedyArgs, remedyUnblocksRetry, type Remedy } from '../../core/remedy';

const FOLDER = 'C:\\work\\ZedExt';

test('the trust remedy is the bare interactive CLI: no prompt, no flags (R-602, R-620)', () => {
  assert.deepEqual(remedyArgs({ kind: 'trustFolder', cwd: FOLDER }), []);
});

test('the agent view is narrowed to the dispatch folder', () => {
  assert.deepEqual(remedyArgs({ kind: 'agentView', cwd: FOLDER }), ['agents', '--cwd', FOLDER]);
});

test('the log remedy names the job, and only a valid job id', () => {
  assert.deepEqual(remedyArgs({ kind: 'jobLogs', cwd: FOLDER, jobId: '7c5dcf5d' }), ['logs', '7c5dcf5d']);
  assert.throws(() => remedyArgs({ kind: 'jobLogs', cwd: FOLDER, jobId: '--all' }));
});

test('a folder that could read as a flag is refused, not passed', () => {
  assert.throws(() => buildAgentViewArgs('--dangerously-skip-permissions'));
  assert.throws(() => buildAgentViewArgs('  '));
});

test('only trust is worth waiting for: the others are for reading', () => {
  assert.equal(remedyUnblocksRetry({ kind: 'trustFolder', cwd: FOLDER }), true);
  assert.equal(remedyUnblocksRetry({ kind: 'agentView', cwd: FOLDER }), false);
  assert.equal(remedyUnblocksRetry({ kind: 'jobLogs', cwd: FOLDER, jobId: '7c5dcf5d' }), false);
});

test('a remedy survives the trip through a command argument', () => {
  const remedies: Remedy[] = [
    { kind: 'trustFolder', cwd: FOLDER },
    { kind: 'agentView', cwd: '/home/me/work' },
    { kind: 'jobLogs', cwd: FOLDER, jobId: '7c5dcf' },
  ];
  for (const remedy of remedies) {
    assert.deepEqual(parseRemedy(JSON.parse(JSON.stringify(remedy))), remedy);
  }
});

test('anything else from a command argument is rejected', () => {
  for (const junk of [
    undefined,
    null,
    'trustFolder',
    {},
    { kind: 'trustFolder' },
    { kind: 'trustFolder', cwd: 'relative\\folder' },
    { kind: 'trustFolder', cwd: '-rf' },
    { kind: 'runAnything', cwd: FOLDER, args: ['--dangerously-skip-permissions'] },
    { kind: 'jobLogs', cwd: FOLDER },
    { kind: 'jobLogs', cwd: FOLDER, jobId: 'not-an-id' },
  ]) {
    assert.equal(parseRemedy(junk), undefined, JSON.stringify(junk));
  }
});

test('extra fields are dropped, never passed along', () => {
  assert.deepEqual(parseRemedy({ kind: 'agentView', cwd: FOLDER, args: ['--all'], jobId: '7c5dcf5d' }), {
    kind: 'agentView',
    cwd: FOLDER,
  });
});
