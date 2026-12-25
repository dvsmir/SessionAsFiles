/**
 * The sessions view as data: the order, the icons, the number of waiting sessions, and which menu
 * entries apply to which row (R-310, R-311, R-313, R-314, R-315). The conditions in package.json are evaluated here against the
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
  contextWords,
  countWaiting,
  detailLine,
  relativeFolder,
  SESSION_ORDERS,
  sortSessions,
  treeColor,
  treeIcon,
  viewTitle,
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

const names = (sessions: TreeSession[], order: 'recent' | 'name'): string[] => sortSessions(sessions, order).map((s) => s.name);

test('the latest change comes first, whatever the state, and never started last (R-310)', () => {
  const sessions = [
    session('later', 'unbound'),
    session('lost', 'dangling'),
    session('old', 'needs-input', { changedAt: 1 }),
    session('elsewhere', 'done', { changedAt: 7, other: true, file: false }),
    session('new', 'stopped', { changedAt: 9 }),
  ];
  assert.deepEqual(names(sessions, 'recent'), ['new', 'elsewhere', 'old', 'lost', 'later']);
  assert.deepEqual(names([...sessions].reverse(), 'recent'), ['new', 'elsewhere', 'old', 'lost', 'later']);
});

test('names are sorted as a person expects, and equal rows keep their order (R-310)', () => {
  const sessions = ['task-10', 'Beta', 'task-2', 'alpha'].map((name) => session(name, 'idle', { changedAt: 5 }));
  assert.deepEqual(names(sessions, 'name'), ['alpha', 'Beta', 'task-2', 'task-10']);
  assert.deepEqual(names(sessions, 'recent'), ['alpha', 'Beta', 'task-2', 'task-10']);
  const twins = [session('x', 'idle', { key: 'b' }), session('x', 'idle', { key: 'a' })];
  assert.deepEqual(sortSessions(twins, 'recent').map((s) => s.key), ['a', 'b']);
});

test('only questions are counted, and one session once (R-315)', () => {
  assert.equal(countWaiting(STATES.map((state) => session(state, state))), 1);
  const asks = (ref: string): TreeSession => session(ref, 'needs-input', { ref });
  assert.equal(countWaiting([asks('aaaaaaaa'), asks('aaaaaaaa'), asks('box/aaaaaaaa'), session('n', 'needs-input', { ref: 'bbbbbbbb', file: false })]), 3);
  assert.equal(countWaiting([]), 0);
});

test('the title has the number, with the sign of the chosen style (R-315)', () => {
  assert.equal(viewTitle('Sessions', 0, 'dots'), 'Sessions');
  assert.equal(viewTitle('Sessions', 2, 'dots'), 'Sessions (🟡 2)');
  assert.equal(viewTitle('Sessions', 1, 'symbols'), 'Sessions (! 1)');
});

test('the icon is a chat, and with symbols the coloured states differ in shape (R-311, R-900)', () => {
  assert.deepEqual([...new Set(STATES.map((state) => treeIcon(state, 'dots')))], ['comment-discussion']);
  const coloured = STATES.filter((state) => treeColor(state) !== 'descriptionForeground');
  assert.equal(coloured.length, 4);
  assert.equal(new Set([...coloured, 'idle' as const].map((state) => treeIcon(state, 'symbols'))).size, 5);
});

test('the setting offers the orders the code knows (R-310)', () => {
  assert.deepEqual(manifest.contributes.configuration.properties['sessionFiles.tree.sortBy']?.enum, [...SESSION_ORDERS]);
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
  assert.equal(detailLine('x'.repeat(500))?.length, 300);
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
  contributes: {
    menus: Record<string, Entry[]>;
    configuration: { properties: Record<string, { enum?: string[] }> };
  };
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
