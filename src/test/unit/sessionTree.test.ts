/**
 * The sessions view as data: groups and their order, the texts of a row, and which menu entries apply to
 * which row (R-310, R-311, R-313, R-314). The conditions in package.json are evaluated here against the
 * words of real rows, because a typing error in one of them would only hide an action.
 *
 * Spec: openspec/specs/sessions-view
 */

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

import type { DerivedState } from '../../core/derive';
import { present } from '../../core/presentation';
import {
  ageOf,
  buildTree,
  contextWords,
  detailLine,
  groupOf,
  groupSaysState,
  relativeFolder,
  treeColor,
  type TreeSession,
} from '../../core/sessionTree';

const STATES: DerivedState[] = [
  'needs-input', 'failed', 'done', 'working', 'idle', 'awaiting-first', 'stopped', 'sandbox-stopped', 'unknown',
  'dangling', 'unbound',
];

const session = (name: string, state: DerivedState, extra: Partial<TreeSession> = {}): TreeSession => ({
  key: name,
  name,
  state,
  ref: state === 'unbound' ? undefined : 'deadbeef',
  file: true,
  attached: false,
  other: false,
  ...extra,
});

test('groups come in the specified order, and empty ones are left out (R-310)', () => {
  const tree = buildTree(STATES.map((state) => session(state, state)));
  assert.deepEqual(
    tree.map((group) => group.id),
    ['needs-input', 'working', 'idle', 'done', 'failed', 'stopped', 'dangling', 'unbound'],
  );
  assert.deepEqual(tree.find((group) => group.id === 'idle')?.sessions.map((s) => s.name), ['awaiting-first', 'idle', 'unknown']);
  assert.deepEqual(buildTree([]), []);
  assert.equal(buildTree([session('a', 'idle'), session('q', 'needs-input')])[0]?.sessions[0]?.name, 'q');
});

test('the newest comes first, then the name (R-310)', () => {
  const [group] = buildTree([
    session('old', 'idle', { startedAt: 1 }),
    session('b', 'idle', { startedAt: 5 }),
    session('a', 'idle', { startedAt: 5 }),
    session('unlisted', 'idle'),
  ]);
  assert.deepEqual(group?.sessions.map((s) => s.name), ['a', 'b', 'old', 'unlisted']);
});

test('sessions of other projects are one group at the end, whatever their state (R-314)', () => {
  const tree = buildTree([session('x', 'needs-input', { other: true, file: false }), session('y', 'done')]);
  assert.deepEqual(tree.map((group) => [group.id, group.collapsed]), [['done', true], ['other-projects', true]]);
});

test('the state is always in words: in the heading or in the row (R-311, R-900)', () => {
  for (const state of STATES) {
    assert.equal(groupSaysState(session('s', state)), groupOf(state) === state, state);
    assert.equal(groupSaysState(session('s', state, { other: true })), false, state);
  }
});

test('each state has the colour of its dot (R-311, R-300)', () => {
  const colorOf: Record<string, string> = {
    '🟡': 'charts.yellow', '🔵': 'charts.blue', '🟢': 'charts.green', '🔴': 'charts.red',
  };
  for (const state of STATES) {
    assert.equal(treeColor(state), colorOf[present(state).badge?.dots ?? ''] ?? 'descriptionForeground', state);
  }
});

test('the age is in the largest whole unit', () => {
  const now = 1_000_000_000;
  const ago = (minutes: number): unknown => ageOf(now - minutes * 60_000, now);
  assert.deepEqual(ago(0.5), { value: 0, unit: 'minute' });
  assert.deepEqual(ago(59), { value: 59, unit: 'minute' });
  assert.deepEqual(ago(60), { value: 1, unit: 'hour' });
  assert.deepEqual(ago(60 * 49), { value: 2, unit: 'day' });
  assert.deepEqual(ago(-5), { value: 0, unit: 'minute' }, 'a clock that is ahead');
});

test('the detail is one line, and a missing one is no error (R-311)', () => {
  assert.equal(detailLine(undefined), undefined);
  assert.equal(detailLine(' \n '), undefined);
  assert.equal(detailLine('two\n  lines'), 'two lines');
  assert.equal(detailLine('x'.repeat(500))?.length, 120);
});

test('folders are shown relative to the workspace (R-311)', () => {
  const one = [{ name: 'App', path: 'D:\\Projects\\App' }];
  assert.equal(relativeFolder(one, 'd:\\projects\\app'), undefined, 'the workspace itself');
  assert.equal(relativeFolder(one, 'D:\\Projects\\App\\src\\Api'), 'src/Api');
  assert.equal(relativeFolder(one, 'D:\\Projects\\AppX'), 'D:\\Projects\\AppX');
  const two = [...one, { name: 'Lib', path: '/work/lib' }];
  assert.equal(relativeFolder(two, '/work/lib'), 'Lib');
  assert.equal(relativeFolder(two, '/work/lib/a'), 'Lib/a');
});

type Entry = { command: string; when?: string };
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')) as {
  contributes: { menus: Record<string, Entry[]> };
};

/** Evaluates the only form of condition the view's menus use. */
function offered(row: TreeSession): string[] {
  const words = contextWords(row);
  const actions = (manifest.contributes.menus['view/item/context'] ?? []).filter(({ when }) =>
    (when ?? '').split(' && ').every((term) => {
      if (term === 'view == sessionFiles.sessions') {
        return true;
      }
      const [, not, word] = /^(!?)\(?viewItem =~ \/\\b(\w+)\\b\/\)?$/.exec(term) ?? [];
      assert.ok(word, `not understood: ${term}`);
      return new RegExp(`\\b${word}\\b`).test(words) !== (not === '!');
    }),
  );
  return [...new Set(actions.map(({ command }) => command.replace('sessionFiles.', '')))].sort();
}

test('a row offers what applies to it, and nothing else (R-313)', () => {
  const file = ['copyConversationId', 'copyJobId', 'deleteSession', 'editFile', 'open', 'peekLogs', 'restart', 'revealFile'];
  assert.deepEqual(offered(session('s', 'working')), [...file, 'stop'].sort());
  assert.deepEqual(offered(session('s', 'stopped')), file);
  assert.deepEqual(offered(session('s', 'working', { ref: 'box/deadbeef' })), [...file, 'stop'].sort());
  assert.deepEqual(offered(session('s', 'working', { attached: true })), [...file, 'detach', 'stop'].sort());
  assert.deepEqual(offered(session('s', 'unbound')), ['deleteSession', 'editFile', 'open', 'revealFile']);
  assert.deepEqual(offered(session('s', 'dangling')), ['copyJobId', 'deleteSession', 'editFile', 'recover', 'revealFile']);
});

test('without a file there are no actions on a file, and other projects are read-only (R-313, R-314)', () => {
  assert.deepEqual(offered(session('s', 'working', { file: false })), [
    'copyConversationId', 'copyJobId', 'importSession', 'peekLogs', 'stop',
  ]);
  assert.deepEqual(offered(session('s', 'working', { file: false, other: true })), [
    'copyConversationId', 'copyJobId', 'peekLogs',
  ]);
});
