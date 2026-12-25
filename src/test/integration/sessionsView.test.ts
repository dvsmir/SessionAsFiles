/**
 * The sessions view in a real window (R-310…R-315, R-320, R-803, R-811, R-613).
 *
 * The first suite runs against a stand-in for Claude Code that notes how it was called and prints a prepared
 * listing: only that way every state can be shown, and the calls counted. The second imports a real job.
 *
 * Specs: openspec/specs/sessions-view, openspec/specs/status-polling, openspec/specs/status-bar
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import type { TestApi } from '../../extension';
import type { AgentRow } from '../../core/rows';
import type { SessionNode, SessionTree } from '../../ui/sessionTree';
import { delay, EXTENSION_ID, removeJobs, startJobWithoutFile, waitFor, workspaceRoot } from './support';

const window = vscode.window as unknown as Record<string, unknown>;
const originals = new Map(
  ['showInputBox', 'showWarningMessage', 'showErrorMessage', 'showQuickPick'].map((name) => [name, window[name]]),
);
const restoreWindow = (): void => originals.forEach((original, name) => (window[name] = original));

async function sessionTree(): Promise<SessionTree> {
  const extension = vscode.extensions.getExtension<TestApi>(EXTENSION_ID);
  assert.ok(extension);
  const api = await extension.activate();
  return waitFor('the view to be created', () => api.sessionTree);
}

function drawn(tree: SessionTree): string[] {
  return tree.getChildren().map(({ session }) => session.name);
}

function find(tree: SessionTree, name: string): SessionNode | undefined {
  return tree.getChildren().find(({ session }) => session.name === name);
}

suite('the sessions view', () => {
  const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('sessionFiles');
  const update = (key: string, value: unknown): Thenable<void> =>
    settings().update(key, value, vscode.ConfigurationTarget.Global);
  const root = workspaceRoot();
  const fake = path.join(root, 'fake-claude');
  const calls = (): string[] => {
    const file = path.join(fake, 'calls.log');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [];
  };
  const LISTING = 'agents --json --all';
  const started = Date.now() - 3 * 60 * 60_000;
  const row = (id: string, name: string, state: string, more: Partial<AgentRow> = {}): AgentRow => ({
    id, name, state, kind: 'background', cwd: root, startedAt: started, ...more,
  });
  const list = (rows: AgentRow[]): void => fs.writeFileSync(path.join(fake, 'rows.json'), JSON.stringify(rows));
  const bind = (name: string, line: string): void => fs.writeFileSync(path.join(root, `${name}.session`), line);
  let level = 'debug';
  /** Any change of a setting makes the extension read the listing. */
  const poll = async (): Promise<void> => {
    level = level === 'debug' ? 'info' : 'debug';
    await update('logLevel', level);
  };
  const show = async (): Promise<void> => {
    await vscode.commands.executeCommand('sessionFiles.sessions.focus');
    await waitFor('the view to be visible', () => tree.visible);
  };
  let tree: SessionTree;
  let errors: string[];

  suiteSetup(async () => {
    for (const file of await vscode.workspace.findFiles('**/*.session')) {
      fs.rmSync(file.fsPath);
    }
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(fake);
    const script = path.join(fake, 'cli.js');
    fs.writeFileSync(
      script,
      `const fs = require('fs'), path = require('path'), args = process.argv.slice(2);
fs.appendFileSync(path.join(__dirname, 'calls.log'), args.join(' ') + '\\n');
process.stdout.write(args[0] === 'agents' ? fs.readFileSync(path.join(__dirname, 'rows.json'), 'utf8') : 'ok');`,
    );
    list([]);
    const windows = process.platform === 'win32';
    const executable = path.join(fake, windows ? 'claude.cmd' : 'claude');
    fs.writeFileSync(executable, windows ? '"%dp0%\\cli.js" %*' : `#!/bin/sh\nexec node "${script}" "$@"\n`, { mode: 0o755 });
    tree = await sessionTree();
    await vscode.commands.executeCommand('workbench.view.scm');
    await update('executablePath', executable);
  });

  suiteTeardown(async () => {
    for (const key of ['executablePath', 'logLevel', 'tree.enabled', 'tree.sortBy', 'tree.showOtherProjects']) {
      await update(key, undefined);
    }
    for (const file of await vscode.workspace.findFiles('*.session')) {
      fs.rmSync(file.fsPath);
    }
  });

  setup(() => {
    errors = [];
    window.showErrorMessage = (message: string) => {
      errors.push(message);
      return Promise.resolve(undefined);
    };
  });
  teardown(restoreWindow);

  test('without a file that names a session, only the visible view starts Claude Code (R-811)', async () => {
    list([row('aaaaaaa1', 'from-terminal', 'working')]);
    bind('never', '');
    await waitFor('the view to be hidden', () => !tree.visible);
    await delay(1_000);
    const before = calls().length;
    await poll();
    await delay(1_500);
    assert.equal(calls().length, before, 'hidden');

    await show();
    await waitFor('the session without a file', () => find(tree, 'from-terminal'));
    assert.deepEqual([...new Set(calls().slice(before))], [LISTING]);
  });

  test('rows, order and texts (R-310, R-311, R-312)', async () => {
    list([
      row('aaaaaaa1', 'from-terminal', 'working', { cwd: path.join(root, 'src'), startedAt: started - 3_600_000 }),
      row('aaaaaaa2', 'asks', 'blocked', { status: 'waiting', waitingFor: 'permission prompt' }),
      row('aaaaaaa3', 'x', 'done', { startedAt: started + 3_600_000, cwd: path.join(root, 'src') }),
      row('aaaaaaa4', 'x', 'failed'),
      row('aaaaaaa5', 'elsewhere', 'working', { cwd: path.dirname(path.dirname(root)) }),
    ]);
    bind('question', 'aaaaaaa2\n');
    bind('finished', 'aaaaaaa3\n');
    bind('broken', 'aaaaaaa4\n');
    bind('lost', 'aaaaaaa9\n');
    await poll();
    // Nothing is recorded for these jobs, so the time is that of their start.
    const expected = ['finished', 'broken', 'question', 'from-terminal', 'lost', 'never'];
    await waitFor(
      'all rows',
      () => JSON.stringify(drawn(tree)) === JSON.stringify(expected),
    ).catch(() => assert.deepEqual(drawn(tree), expected));

    const question = tree.getTreeItem(find(tree, 'question') as SessionNode);
    assert.equal(question.id, vscode.Uri.file(path.join(root, 'question.session')).toString());
    assert.deepEqual(question.iconPath, new vscode.ThemeIcon('comment-discussion', new vscode.ThemeColor('charts.yellow')));
    assert.match(question.accessibilityInformation?.label ?? '', /^question, needs input, changed 3 hours ago$/);

    const orphan = tree.getTreeItem(find(tree, 'from-terminal') as SessionNode);
    assert.equal(orphan.id, 'job:aaaaaaa1');
    assert.equal(orphan.description, 'src · 4 h');
    assert.equal(orphan.command, undefined);
    assert.match(String(orphan.tooltip), /no session file/);
    // The folder is that of the file. That the session works in another one is in the tooltip.
    const finished = tree.getTreeItem(find(tree, 'finished') as SessionNode);
    assert.equal(finished.description, '2 h');
    assert.match(String(finished.tooltip), /works in .*src/);
  });

  test('sessions of other projects only when asked for (R-314)', async () => {
    assert.equal(find(tree, 'elsewhere'), undefined);
    await update('tree.showOtherProjects', true);
    const node = await waitFor('the other project', () => find(tree, 'elsewhere'));
    assert.equal(node.session.folder?.toLowerCase(), path.dirname(path.dirname(root)).toLowerCase());

    await vscode.commands.executeCommand('sessionFiles.stop', node);
    assert.equal(errors.length, 1);
    assert.ok(!calls().some((call) => call.startsWith('stop')), 'a session of another project was stopped');
  });

  test('a row acts on its own session while another one is active (R-313)', async () => {
    window.showWarningMessage = (_message: string, _options: unknown, confirm: string) => Promise.resolve(confirm);
    await vscode.commands.executeCommand('sessionFiles.editFile', find(tree, 'question'));
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    assert.ok(tab instanceof vscode.TabInputText && tab.uri.fsPath.endsWith('question.session'));

    await vscode.commands.executeCommand('sessionFiles.stop', find(tree, 'from-terminal'));
    await vscode.commands.executeCommand('sessionFiles.stop', find(tree, 'broken'));
    assert.deepEqual(calls().filter((call) => call.startsWith('stop')), ['stop aaaaaaa1', 'stop aaaaaaa4']);
    await vscode.commands.executeCommand('sessionFiles.copyJobId', find(tree, 'from-terminal'));
    assert.equal(await vscode.env.clipboard.readText(), 'aaaaaaa1');

    // An action on a file never falls back to the active tab.
    await vscode.commands.executeCommand('sessionFiles.deleteSession', find(tree, 'from-terminal'));
    assert.equal(errors.length, 1);
    assert.ok(fs.existsSync(path.join(root, 'question.session')));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('an id that is not one, or not listed, is refused (R-613)', async () => {
    window.showWarningMessage = (_message: string, _options: unknown, confirm: string) => Promise.resolve(confirm);
    const before = calls().filter((call) => call !== LISTING);
    for (const ref of ['--help', 'aaaaaaa1 --all', '', undefined, 'ffffffff']) {
      for (const command of ['stop', 'peekLogs', 'copyJobId', 'importSession']) {
        errors = [];
        await vscode.commands.executeCommand(`sessionFiles.${command}`, { kind: 'session', session: { ref } });
        assert.equal(errors.length, 1, `${command} ${ref}`);
      }
    }
    assert.deepEqual(calls().filter((call) => call !== LISTING), before);
  });

  test('the button switches the order, and the setting keeps it (R-310)', async () => {
    await vscode.commands.executeCommand('sessionFiles.toggleSessionOrder');
    assert.equal(settings().get('tree.sortBy'), 'name');
    await waitFor('the alphabetical order', () => tree.view.description === 'A–Z' && drawn(tree)[0] === 'broken');
    const names = drawn(tree);
    assert.deepEqual(names, [...names].sort());
    await vscode.commands.executeCommand('sessionFiles.toggleSessionOrder');
    await waitFor('the latest change first', () => tree.view.description === undefined && drawn(tree)[0] === 'finished');
  });

  test('importing into a git repository keeps the file out of git, without a question (R-230)', async function () {
    const repo = path.join(root, `repo-${Date.now().toString(36)}`);
    fs.mkdirSync(repo);
    const git = (...args: string[]) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true });
    const { showInputBox, showInformationMessage } = vscode.window;
    let asked = 0;
    try {
      if (git('init', '-q').status !== 0) {
        this.skip();
      }
      const window = vscode.window as unknown as Record<string, unknown>;
      window.showInputBox = () => Promise.resolve('imported');
      window.showInformationMessage = () => Promise.resolve(void asked++);
      list([row('aaaaaaa8', 'in-repo', 'working', { cwd: repo })]);
      await poll();
      await vscode.commands.executeCommand('sessionFiles.importSession', await waitFor('the row', () => find(tree, 'in-repo')));
      assert.ok(fs.existsSync(path.join(repo, 'imported.session')));
      await waitFor('git to ignore it', () => git('status', '--porcelain').stdout === '');
      assert.match(fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8'), /^\*\.session$/m);
      assert.equal(asked, 0);
    } finally {
      Object.assign(vscode.window, { showInputBox, showInformationMessage });
      // VS Code's git extension may still be reading the new repository, which blocks the removal on Windows.
      fs.rmSync(repo, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  });

  test('the number of waiting sessions is right while the view is hidden (R-315, R-803)', async () => {
    const waiting = { status: 'waiting', waitingFor: 'input needed' };
    const others = [row('aaaaaaa3', 'x', 'done'), row('aaaaaaa5', 'elsewhere', 'blocked', { ...waiting, cwd: path.dirname(path.dirname(root)) })];
    await vscode.commands.executeCommand('workbench.view.scm');
    await waitFor('the view to be hidden', () => !tree.visible);
    const shows = async (title: string, badge: number | undefined): Promise<void> => {
      const before = calls().length;
      await poll();
      await waitFor(`the title "${title}"`, () => tree.view.title === title).catch(() => assert.equal(tree.view.title, title));
      assert.equal(tree.view.badge?.value, badge);
      assert.deepEqual([...new Set(calls().slice(before))], [LISTING]);
    };
    // One with a file and one without.
    list([row('aaaaaaa1', 'from-terminal', 'blocked', waiting), row('aaaaaaa2', 'asks', 'blocked', waiting), ...others]);
    await shows('Sessions (🟡 2)', 2);
    assert.equal(tree.view.badge?.tooltip, '2 sessions of this workspace need input');
    // Looking at a session is not an answer.
    await vscode.commands.executeCommand('sessionFiles.peekLogs', vscode.Uri.file(path.join(root, 'question.session')));
    await delay(300);
    assert.equal(tree.view.badge?.value, 2);
    list([row('aaaaaaa1', 'from-terminal', 'done'), row('aaaaaaa2', 'asks', 'blocked', waiting), ...others]);
    await shows('Sessions (🟡 1)', 1);
    list([row('aaaaaaa1', 'from-terminal', 'done'), row('aaaaaaa2', 'asks', 'working'), ...others]);
    await shows('Sessions', undefined);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await show();
  });

  test('one listing per poll, however many rows there are (R-803)', async () => {
    const many = Array.from({ length: 60 }, (_, n) => row((0xb0000000 + n).toString(16), `many-${n}`, 'blocked'));
    list(many);
    const before = calls().length;
    await poll();
    await waitFor('all rows', () => many.every(({ name }) => find(tree, name ?? '')));
    const made = calls().slice(before);
    assert.deepEqual([...new Set(made)], [LISTING]);
    // One was asked for. The timer, or a real job on this machine, may add some.
    assert.ok(made.length <= 5, `${made.length} listings`);
  });

  test('showing the sessions goes to the view, or to a pick without it (R-320)', async () => {
    let picks = 0;
    window.showQuickPick = () => {
      picks++;
      return Promise.resolve(undefined);
    };
    await vscode.commands.executeCommand('workbench.view.scm');
    await waitFor('the view to be hidden', () => !tree.visible);
    await vscode.commands.executeCommand('sessionFiles.showSessions');
    await waitFor('the view to be visible', () => tree.visible);
    assert.equal(picks, 0);

    await update('tree.enabled', false);
    await waitFor('the view to go away', () => !tree.visible);
    await vscode.commands.executeCommand('sessionFiles.showSessions');
    assert.equal(picks, 1);
    await update('tree.enabled', undefined);
  });
});

suite('R-312: importing a session', () => {
  const jobs: string[] = [];
  teardown(restoreWindow);
  suiteTeardown(async () => {
    await removeJobs(jobs);
  });

  test('a session started outside VS Code gets a file, and opening it attaches to the same id', async function () {
    this.timeout(120_000);
    const tree = await sessionTree();
    const { id, name } = await startJobWithoutFile('import', 120);
    jobs.push(id);
    await vscode.commands.executeCommand('sessionFiles.sessions.focus');
    const node = await waitFor('the session in the view', () => find(tree, name), { timeoutMs: 40_000 });

    let suggested: string | undefined;
    window.showInputBox = (options: vscode.InputBoxOptions) => {
      suggested = options.value;
      return Promise.resolve(`${name}-imported`);
    };
    await vscode.commands.executeCommand('sessionFiles.importSession', node);
    const file = vscode.Uri.file(path.join(workspaceRoot(), `${name}-imported.session`));
    assert.equal(suggested, name);
    assert.equal(fs.readFileSync(file.fsPath, 'utf8'), `${id}\n`);
    assert.equal(vscode.window.terminals.some((terminal) => terminal.name === `${name}-imported`), false);

    const imported = await waitFor('its row to have a file', () => find(tree, `${name}-imported`));
    assert.equal(find(tree, name), undefined, 'the session is listed twice');
    await vscode.commands.executeCommand('sessionFiles.open', imported);
    await waitFor('the row to be attached', () => find(tree, `${name}-imported`)?.session.attached);
    assert.equal(find(tree, `${name}-imported`)?.session.ref, id);
    await vscode.commands.executeCommand('sessionFiles.detach', find(tree, `${name}-imported`));
    await waitFor('the row to be detached', () => find(tree, `${name}-imported`)?.session.attached === false);
  });
});
