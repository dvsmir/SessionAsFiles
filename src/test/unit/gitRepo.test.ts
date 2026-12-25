/**
 * Keeping session files out of git (R-230), against the real git: only git can say whether a rule works,
 * and a wrong exclude file fails without a sign.
 *
 * Spec: openspec/specs/file-operations
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test, type TestContext } from 'node:test';

import { appendPattern, findExcludeFile, isIgnored, type RunGit } from '../../flows/gitRepo';

const git = (...args: string[]): { status: number | null; stdout: string } =>
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8' });
const run: RunGit = (args) => Promise.resolve({ code: git(...args).status });
const noGit: RunGit = () => Promise.resolve(undefined);
const hasGit = git('--version').status === 0;

function temporary(t: TestContext): string {
  const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'session-files-git-')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** What creating a session file does, without the setting. */
async function create(folder: string, name: string, runGit = run): Promise<{ written: boolean; shown: string }> {
  const file = path.join(folder, `${name}.session`);
  fs.writeFileSync(file, '');
  const excludeFile = await findExcludeFile(folder);
  assert.ok(excludeFile);
  const written = !(await isIgnored(runGit, file, excludeFile)) && (await appendPattern(excludeFile));
  return { written, shown: git('-C', folder, 'status', '--porcelain', '--', file).stdout };
}

test('a new session file is not shown as new, also in a subfolder (R-230)', { skip: !hasGit }, async (t) => {
  const repo = temporary(t);
  git('init', '-q', repo);
  fs.mkdirSync(path.join(repo, 'sub'));
  const exclude = path.join(repo, '.git', 'info', 'exclude');
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  fs.writeFileSync(exclude, '# mine\n*.tmp');

  assert.deepEqual(await create(path.join(repo, 'sub'), 'a'), { written: true, shown: '' });
  assert.equal(fs.readFileSync(exclude, 'utf8'), '# mine\n*.tmp\n*.session\n');
  assert.deepEqual(await create(repo, 'b'), { written: false, shown: '' }, 'the second one');
  assert.equal(git('-C', repo, 'status', '--porcelain').stdout, '');
});

test('nothing is written when another rule covers it (R-230)', { skip: !hasGit }, async (t) => {
  const repo = temporary(t);
  git('init', '-q', repo);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'local/\n');
  fs.mkdirSync(path.join(repo, 'local'));
  assert.deepEqual(await create(path.join(repo, 'local'), 'a'), { written: false, shown: '' });
  assert.deepEqual(await create(repo, 'b'), { written: true, shown: '' }, 'the rule is for another folder');
});

test('in a worktree, the file of the main repository counts (R-230)', { skip: !hasGit }, async (t) => {
  const folder = temporary(t);
  const main = path.join(folder, 'main');
  const tree = path.join(folder, 'tree');
  git('init', '-q', main);
  git('-C', main, 'commit', '-q', '--allow-empty', '-m', 'x');
  git('-C', main, 'worktree', 'add', '-q', tree);
  assert.deepEqual(await create(tree, 'a'), { written: true, shown: '' });
  assert.equal(await findExcludeFile(tree), path.join(main, '.git', 'info', 'exclude'));
});

test('without git, the exclude file alone decides (R-230)', async (t) => {
  const repo = temporary(t);
  fs.mkdirSync(path.join(repo, '.git'));
  assert.equal((await create(repo, 'a', noGit)).written, true);
  assert.equal((await create(repo, 'b', noGit)).written, false);
  assert.equal((await create(repo, 'c', () => Promise.resolve({ code: 128 }))).written, false);
  assert.equal(fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8'), '*.session\n');
});

test('outside a repository there is no exclude file (R-230)', async (t) => {
  assert.equal(await findExcludeFile(temporary(t)), undefined);
});
