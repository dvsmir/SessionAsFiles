/**
 * Argument construction — the security-critical layer (R-610…R-621). These tests exist because the
 * spawn site cannot defend itself: by the time an argv array reaches `spawn`, a bad element is already
 * a command.
 *
 * Specs: openspec/specs/security, openspec/specs/session-creation
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildAgentsArgs,
  buildAttachArgs,
  buildDispatchArgs,
  buildRespawnArgs,
  buildStopArgs,
  ELEVATED_PERMISSION_MODES,
  renderCommand,
} from '../../core/argv';

test('a bare dispatch is --bg plus the name, and no prompt (R-103, R-111, R-631)', () => {
  assert.deepEqual(buildDispatchArgs('fix-token-refresh', {}), ['--bg', '--name', 'fix-token-refresh']);
});

test('--name comes before anything that could swallow it (R-610b)', () => {
  const args = buildDispatchArgs('fix', { model: 'claude-opus-5', permissionMode: 'plan' });
  assert.equal(args[0], '--bg');
  assert.equal(args[1], '--name');
  assert.equal(args[2], 'fix');
});

test('settings become flags only when they are usable values', () => {
  assert.deepEqual(buildDispatchArgs('x', { model: 'claude-opus-5' }), [
    '--bg',
    '--name',
    'x',
    '--model',
    'claude-opus-5',
  ]);
  assert.deepEqual(buildDispatchArgs('x', { model: '   ' }), ['--bg', '--name', 'x']);
  assert.deepEqual(buildDispatchArgs('x', { model: null, effort: null, agent: null }), ['--bg', '--name', 'x']);
  // A value that looks like a flag would be parsed as one, and the root command accepts unknown
  // flags silently — so it is dropped rather than passed on (cli-contract §9).
  assert.deepEqual(buildDispatchArgs('x', { model: '--dangerously-skip-permissions' }), ['--bg', '--name', 'x']);
  assert.deepEqual(buildDispatchArgs('x', { agent: '-rf' }), ['--bg', '--name', 'x']);
});

test('--effort is validated here because the CLI does not validate it (S-5)', () => {
  assert.deepEqual(buildDispatchArgs('x', { effort: 'high' }), ['--bg', '--name', 'x', '--effort', 'high']);
  for (const invalid of ['ultra', 'HIGH', 'higher', '0']) {
    assert.deepEqual(buildDispatchArgs('x', { effort: invalid }), ['--bg', '--name', 'x'], invalid);
  }
});

test('the TUI renderer travels as a --settings override, defaulting to nothing (R-125)', () => {
  // `inherit`, and an unset value, add no flag at all: the user's own settings stay in charge.
  assert.deepEqual(buildDispatchArgs('x', {}), ['--bg', '--name', 'x']);
  assert.deepEqual(buildDispatchArgs('x', { tui: 'inherit' }), ['--bg', '--name', 'x']);

  assert.deepEqual(buildDispatchArgs('x', { tui: 'fullscreen' }), [
    '--bg',
    '--name',
    'x',
    '--settings',
    '{"tui":"fullscreen"}',
  ]);
  assert.deepEqual(buildDispatchArgs('x', { tui: 'default' }), [
    '--bg',
    '--name',
    'x',
    '--settings',
    '{"tui":"default"}',
  ]);
});

test('the --settings payload is a closed mapping, never a passthrough (R-620a)', () => {
  // The whole point of the enum: nothing a workspace can write reaches the JSON. If this ever
  // becomes string interpolation, a setting could inject `permissions` or `apiKeyHelper`.
  for (const hostile of ['{"permissions":{"allow":["Bash"]}}', '--dangerously-skip-permissions', '']) {
    const args = buildDispatchArgs('x', { tui: hostile as never });
    assert.deepEqual(args, ['--bg', '--name', 'x'], hostile);
  }
});

test('--settings comes after --name, which must not be swallowed (R-610b)', () => {
  const args = buildDispatchArgs('x', { tui: 'fullscreen', model: 'claude-opus-5' });
  assert.equal(args.indexOf('--name'), 1);
  assert.ok(args.indexOf('--settings') > args.indexOf('claude-opus-5'));
});

test('add-dir entries are repeated, empties dropped', () => {
  assert.deepEqual(buildDispatchArgs('x', { addDirs: ['C:\\a', '  ', 'C:\\b'] }), [
    '--bg',
    '--name',
    'x',
    '--add-dir',
    'C:\\a',
    '--add-dir',
    'C:\\b',
  ]);
});

test('elevated permission modes are named so they can be confirmed, not blocked (R-622)', () => {
  assert.deepEqual(ELEVATED_PERMISSION_MODES, ['auto', 'dontAsk', 'bypassPermissions']);
  // The mode still reaches the CLI — the confirmation lives in the dispatch flow, not here.
  assert.ok(buildDispatchArgs('x', { permissionMode: 'bypassPermissions' }).includes('bypassPermissions'));
});

test('only an id can reach an argv array (R-613)', () => {
  assert.deepEqual(buildAttachArgs('deadbeef'), ['attach', 'deadbeef']);
  assert.deepEqual(buildStopArgs('deadbe'), ['stop', 'deadbe']);
  assert.deepEqual(buildRespawnArgs('deadbeef'), ['respawn', 'deadbeef']);
  for (const hostile of [
    'deadbeef && calc.exe',
    'deadbeef; rm -rf /',
    '$(whoami)',
    '`whoami`',
    '--help',
    'c2f4d2a1-1111-4222-8333-444455556666',
    '',
  ]) {
    assert.throws(() => buildAttachArgs(hostile), /refusing/, `accepted ${JSON.stringify(hostile)}`);
  }
});

test('the listing is always --all: filtering happens in-process (R-803)', () => {
  assert.deepEqual(buildAgentsArgs(), ['agents', '--json', '--all']);
});

test('renderCommand quotes for humans without pretending to be a shell', () => {
  assert.equal(
    renderCommand('C:\\Users\\me\\.local\\bin\\claude.exe', ['--bg', '--name', 'my session']),
    'C:\\Users\\me\\.local\\bin\\claude.exe --bg --name "my session"',
  );
});
