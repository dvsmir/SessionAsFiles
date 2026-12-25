/**
 * Sessions in Docker sandboxes: what a file may name, and what the listing means (R-650…R-659, #5).
 *
 * Spec: openspec/specs/docker-sandbox
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deriveSandboxed } from '../../core/derive';
import { findRowById, type AgentRow } from '../../core/rows';
import {
  buildSandboxCreateArgs,
  buildSandboxExecArgs,
  buildSandboxHoldArgs,
  isCanonicalRef,
  isSandboxName,
  joinRef,
  parseSandboxes,
  parseSandboxRows,
  splitRef,
  suggestSandboxName,
  toGuestPath,
  toHostPath,
} from '../../core/sandbox';
import { newSessionFileContent, parseSessionText, replaceFirstLineText } from '../../core/sessionFile';

const WINDOWS = [{ host: 'D:\\Projects\\App', guest: '/d/Projects/App' }];
const UNIX = [{ host: '/Users/me/app', guest: '/Users/me/app' }];
const FACTS = { hasTranscript: true, everPrompted: false };

test('a sandbox name is what sbx accepts, and can never be a flag or a path (R-613)', () => {
  for (const name of ['ab', 'claude-sandbox', 'My.Box-2', 'a'.repeat(63)]) {
    assert.ok(isSandboxName(name), name);
  }
  for (const name of ['', 'a', '-it', '--cloud', 'a-', '.a', 'a..b', 'a b', 'a/b', 'a;b', '$(x)', 'a\nb', 'a'.repeat(64)]) {
    assert.ok(!isSandboxName(name), JSON.stringify(name));
    assert.throws(() => buildSandboxExecArgs(name, ['true']), /refusing/);
    assert.throws(() => buildSandboxHoldArgs(name), /refusing/);
    assert.throws(() => buildSandboxCreateArgs(name, 'D:\\x'), /refusing/);
  }
});

test('command lines', () => {
  assert.deepEqual(buildSandboxExecArgs('box', ['claude', 'attach', 'deadbeef'], { tty: true }), [
    'exec', '-it', 'box', 'claude', 'attach', 'deadbeef',
  ]);
  assert.deepEqual(buildSandboxExecArgs('box', ['claude', '--bg'], { cwd: '/d/x y' }), [
    'exec', '-w', '/d/x y', 'box', 'claude', '--bg',
  ]);
  assert.throws(() => buildSandboxCreateArgs('box', '--privileged'), /refusing/);
});

test('references: a bare id is the host', () => {
  assert.deepEqual(splitRef('deadbeef'), { jobId: 'deadbeef' });
  assert.deepEqual(splitRef('box/deadbeef'), { sandbox: 'box', jobId: 'deadbeef' });
  assert.equal(joinRef(undefined, 'deadbeef'), 'deadbeef');
  assert.ok(isCanonicalRef('deadbeef') && isCanonicalRef('box/deadbeef'));
  for (const bad of ['box/', '/deadbeef', '-x/deadbeef', 'a/b/deadbeef', 'box/DEADBEEF', 'box/deadbee']) {
    assert.ok(!isCanonicalRef(bad), bad);
  }
});

test('the first line may name a sandbox (R-651)', () => {
  assert.deepEqual(parseSessionText('My-Box/deadbeef\nnotes'), {
    kind: 'bound', id: 'My-Box/deadbeef', canonical: true, source: 'short',
  });
  assert.deepEqual(parseSessionText(' id: box/DEADBEEF '), {
    kind: 'bound', id: 'box/deadbeef', canonical: false, source: 'prefixed',
  });
  const uuid = parseSessionText('box/c2f4d2a1-1111-4222-8333-444455556666');
  assert.equal(uuid.kind === 'bound' && uuid.id, 'box/c2f4d2a1');
  assert.deepEqual(parseSessionText('box/\n'), { kind: 'unbound', sandbox: 'box' });
  assert.deepEqual(parseSessionText(''), { kind: 'unbound' });
  for (const bad of ['--cloud/deadbeef', '../deadbeef', 'a/b/deadbeef', 'box/nope', '/deadbeef', 'box/ deadbeef']) {
    assert.equal(parseSessionText(bad).kind, 'unparseable', bad);
  }
});

test('a file for a sandbox session becomes bound by its first line only', () => {
  assert.equal(replaceFirstLineText(newSessionFileContent('box/'), 'box/deadbeef'), 'box/deadbeef\n');
});

test('sbx ls --json: the drive colon is part of the path, read-only shares do not count', () => {
  const [box, ...rest] = parseSandboxes(
    JSON.stringify([
      {
        name: 'box',
        agent: 'claude',
        status: 'stopped',
        mounts: ['D:\\Projects\\App:/d/Projects/App', 'C:\\skills:/home/agent/.claude/skills:ro'],
      },
      { name: '--bad' },
      null,
    ]),
  );
  assert.deepEqual(box, { name: 'box', agent: 'claude', running: false, mounts: WINDOWS });
  assert.equal(rest.length, 0);
  assert.deepEqual(parseSandboxes(''), []);
  assert.throws(() => parseSandboxes('{}'));
});

test('paths translate both ways, and only inside a shared folder', () => {
  assert.equal(toGuestPath(WINDOWS, 'd:\\projects\\app\\src'), '/d/Projects/App/src');
  assert.equal(toGuestPath(WINDOWS, 'D:\\Projects\\App'), '/d/Projects/App');
  assert.equal(toGuestPath(WINDOWS, 'D:\\Projects\\Application'), undefined);
  assert.equal(toGuestPath(UNIX, '/Users/me/app/a b'), '/Users/me/app/a b');
  assert.equal(toHostPath(WINDOWS, '/d/Projects/App/src'), 'D:\\Projects\\App\\src');
  assert.equal(toHostPath(UNIX, '/Users/me/app/x'), '/Users/me/app/x');
  assert.equal(toHostPath(WINDOWS, '/home/agent'), '/home/agent');
});

test('rows read from a sandbox carry its name, host paths and their details', () => {
  const listing = JSON.stringify([
    { id: 'deadbeef', kind: 'background', cwd: '/d/Projects/App', state: 'blocked', pid: 7 },
    { id: 'cafebabe', kind: 'background', cwd: '/tmp', state: 'failed' },
  ]);
  const rows = parseSandboxRows(
    'box',
    WINDOWS,
    `${listing}\n\n#session-files-details\n` +
      '{"id":"deadbeef","needs":"Tea or coffee?","turnEnded":true,"detail":null,"interrupted":false,"ended":null,"updated":"2026-12-25T10:00:05.000Z"}\n' +
      'garbage\n{"id":"cafebabe","needs":null,"detail":"","interrupted":true}\n' +
      '\n#session-files-timelines\n{"id":"deadbeef","at":"2026-12-25T10:00:01.000Z","state":"working"}\n' +
      '{"id":"deadbeef","at":"2026-12-25T10:00:02.000Z","state":"blocked"}\n' +
      '{"id":"0badcafe","at":"2026-12-25T11:00:00.000Z","state":"done"}\n',
  );
  const at = Date.parse('2026-12-25T10:00:02.000Z');
  assert.deepEqual(rows[0]?.times, { endedAt: undefined, updatedAt: at + 3_000, run: { state: 'blocked', since: at, at } });
  assert.equal(rows[1]?.times?.run, undefined);
  assert.equal(rows[0]?.id, 'box/deadbeef');
  assert.equal(rows[0]?.cwd, 'D:\\Projects\\App');
  assert.equal(rows[0]?.needs, 'Tea or coffee?');
  assert.equal(rows[0]?.turnEnded, true);
  assert.equal(rows[1]?.turnEnded, false);
  assert.equal(rows[1]?.interrupted, true);
  assert.equal(findRowById(rows, 'box/deadbeef'), rows[0]);
  assert.equal(findRowById(rows, 'box/deadbe'), rows[0]);
  assert.equal(findRowById(rows, 'deadbeef'), undefined, 'the same id on the host is another session');
  assert.equal(parseSandboxRows('box', WINDOWS, listing).length, 2, 'details are optional');
});

test('a stopped sandbox pauses a session; it does not fail or lose it (R-656)', () => {
  const row = (state: string, extra: Partial<AgentRow> = {}): AgentRow => ({
    id: 'box/deadbeef', kind: 'background', state, pid: 7, ...extra,
  });
  const state = (...args: Parameters<typeof deriveSandboxed>): string => deriveSandboxed(...args).state;

  assert.equal(state(row('working'), FACTS, 'running'), 'working');
  assert.equal(state(row('working'), FACTS, 'stopped'), 'sandbox-stopped');
  assert.equal(state(undefined, FACTS, 'stopped'), 'sandbox-stopped');
  // Afterwards the CLI lists the ended turn as failed. A failure of its own stays one.
  assert.equal(state(row('failed', { interrupted: true }), FACTS, 'running'), 'sandbox-stopped');
  assert.equal(state(row('failed', { interrupted: false }), FACTS, 'running'), 'failed');
  // What the user has not read yet is still news.
  assert.equal(state(row('done'), FACTS, 'stopped'), 'done');
  assert.equal(state(row('blocked'), { ...FACTS, needs: 'Tea or coffee?' }, 'stopped'), 'needs-input');

  assert.equal(state(undefined, FACTS, 'running'), 'dangling');
  assert.equal(state(row('done'), FACTS, 'missing'), 'dangling');
  assert.equal(state(undefined, FACTS, 'unknown'), 'unknown');
  assert.equal(state(undefined, FACTS, undefined), 'unknown', 'before the first poll nothing is known');
});

test('a new sandbox is named after the folder and avoids taken names', () => {
  assert.equal(suggestSandboxName('My App', []), 'sessions-my-app');
  assert.equal(suggestSandboxName('My App', ['Sessions-my-app', 'sessions-my-app-2']), 'sessions-my-app-3');
  assert.equal(suggestSandboxName('日本', []), 'sessions');
  assert.ok(isSandboxName(suggestSandboxName(`${'x'.repeat(39)}-y`, [])));
});
