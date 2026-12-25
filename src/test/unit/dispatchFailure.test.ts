/**
 * A non-zero `claude --bg` (issue #1). The fixture is the CLI's stderr as captured from 2.1.345 in a
 * freshly `git init`-ed folder that Claude Code had never been run in.
 *
 * Spec: openspec/specs/errors
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { classifyDispatchExit, summariseOutput } from '../../core/dispatchFailure';

const UNTRUSTED_STDERR =
  'Workspace not trusted. Run `claude` in C:\\Users\\me\\work\\ZedExt once and accept the trust prompt, then retry.\n';

test('the folder-trust refusal is recognised and keeps the CLI sentence (issue #1)', () => {
  const failure = classifyDispatchExit({ stdout: '', stderr: UNTRUSTED_STDERR });
  assert.equal(failure.kind, 'folderNotTrusted');
  assert.equal(failure.output, UNTRUSTED_STDERR.trim());
});

test('either half of the sentence is enough, in any case', () => {
  assert.equal(classifyDispatchExit({ stdout: '', stderr: 'Error: workspace is NOT trusted' }).kind, 'folderNotTrusted');
  assert.equal(
    classifyDispatchExit({ stdout: '', stderr: 'Please accept the trust dialog first.' }).kind,
    'folderNotTrusted',
  );
  assert.equal(classifyDispatchExit({ stdout: UNTRUSTED_STDERR, stderr: '' }).kind, 'folderNotTrusted');
});

test('other failures stay generic but still carry what the CLI said', () => {
  const failure = classifyDispatchExit({ stdout: '', stderr: 'error: unknown option --frobnicate\n' });
  assert.equal(failure.kind, 'other');
  assert.equal(failure.output, 'error: unknown option --frobnicate');
});

test('a mention of trust that is not the refusal does not match', () => {
  assert.equal(classifyDispatchExit({ stdout: '', stderr: 'trusted folders: 3' }).kind, 'other');
  assert.equal(classifyDispatchExit({ stdout: '', stderr: 'untrustworthy input' }).kind, 'other');
});

test('stdout is the fallback when stderr is empty', () => {
  assert.equal(classifyDispatchExit({ stdout: 'something failed\n', stderr: '' }).output, 'something failed');
  assert.equal(classifyDispatchExit({ stdout: '', stderr: '' }).output, '');
});

test('output is stripped of ANSI sequences and blank lines', () => {
  assert.equal(summariseOutput('\x1b[31mError:\x1b[0m bad\r\n\r\n  \nnext\n'), 'Error: bad\nnext');
  assert.equal(summariseOutput('\x1b]8;;https://example.com\x07link\x1b]8;;\x07'), 'link');
});

test('output is bounded in lines and characters', () => {
  const many = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
  const lines = summariseOutput(many).split('\n');
  assert.equal(lines.length, 7);
  assert.equal(lines[6], '…');

  const long = summariseOutput('x'.repeat(5000));
  assert.equal(long.length, 600);
  assert.ok(long.endsWith('…'));
});
