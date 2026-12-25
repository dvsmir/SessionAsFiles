/**
 * The signs of a file and of its tab, as VS Code asks for them (R-300, R-306, R-309, R-410).
 *
 * The extension's provider is caught when it registers again, which it does when several terminals open
 * at once. Which number belongs to which tab is taken from a provider of the test's own, one terminal at
 * a time, so the extension's matching is compared with something it did not compute itself.
 *
 * Specs: openspec/specs/attached-terminal, openspec/specs/explorer-badges
 */

import * as assert from 'assert';
import * as vscode from 'vscode';

import { Logger } from '../../log';
import { onGitDecorations } from '../../ui/gitDecorations';
import { claude, delay, EXTENSION_ID, removeJobs, run, startShellJob, terminalTab, waitFor, type ShellJob } from './support';

suite('Signs on files and tabs', () => {
  const jobs: ShellJob[] = [];
  const others: vscode.Terminal[] = [];
  const disposables: vscode.Disposable[] = [];
  const asked: vscode.Uri[] = [];
  const addressOf = new Map<string, vscode.Uri>();
  let theirs: vscode.FileDecorationProvider;

  const decorationOf = (uri: vscode.Uri): vscode.FileDecoration | undefined =>
    theirs.provideFileDecoration(uri, new vscode.CancellationTokenSource().token) as
      | vscode.FileDecoration
      | undefined;
  const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('sessionFiles');

  suiteSetup(async function () {
    this.timeout(180_000);
    await vscode.workspace
      .getConfiguration('terminal.integrated')
      .update('confirmOnKill', 'never', vscode.ConfigurationTarget.Global);
    await vscode.extensions.getExtension(EXTENSION_ID)?.activate();
    await claude();
    jobs.push(...(await Promise.all([startShellJob('sign-a'), startShellJob('sign-b')])));

    const register = vscode.window.registerFileDecorationProvider;
    vscode.window.registerFileDecorationProvider = (provider) => {
      theirs = provider;
      return register(provider);
    };
    disposables.push({ dispose: () => (vscode.window.registerFileDecorationProvider = register) });
    const location = { viewColumn: vscode.ViewColumn.One };
    others.push(vscode.window.createTerminal({ name: 'other-1', location }));
    others.push(vscode.window.createTerminal({ name: 'other-2', location }));
    await waitFor('the extension to register its provider again', () => theirs !== undefined);

    disposables.push(
      register({
        provideFileDecoration(uri) {
          if (uri.scheme === 'vscode-terminal' && !asked.some((known) => known.path === uri.path)) {
            asked.push(uri);
          }
          return undefined;
        },
      }),
    );
    await waitFor('VS Code to ask about the first tabs', () => asked.length >= 2);
    await delay(1_000);

    for (const job of jobs) {
      const before = asked.length;
      await vscode.commands.executeCommand('sessionFiles.open', job.fileUri);
      await waitFor(`the tab of ${job.name}`, () => terminalTab(job.name) !== undefined && asked.length > before);
      await delay(500);
      assert.equal(asked.length, before + 1, 'one new terminal, one new address');
      const address = asked[before];
      assert.ok(address);
      addressOf.set(job.name, address);
    }
  });

  suiteTeardown(async function () {
    this.timeout(60_000);
    await settings().update('decorations.style', undefined, vscode.ConfigurationTarget.Global);
    for (const disposable of disposables) {
      disposable.dispose();
    }
    for (const terminal of others) {
      terminal.dispose();
    }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await removeJobs(jobs.map((job) => job.id));
  });

  test('a tab has the sign of its own file, and other tabs have none (R-309)', async () => {
    for (const job of jobs) {
      const address = addressOf.get(job.name);
      assert.ok(address);
      const tab = await waitFor(`a sign on the tab of ${job.name}`, () => decorationOf(address));
      const file = decorationOf(job.fileUri);
      assert.equal(tab.badge, '🔵');
      assert.equal(tab.color, undefined, 'only a question colours the name');
      assert.match(tab.tooltip ?? '', new RegExp(job.id));
      assert.deepEqual({ ...tab }, { ...file });
    }
    const sessions = new Set([...addressOf.values()].map((uri) => uri.path));
    for (const uri of asked.filter((candidate) => !sessions.has(candidate.path))) {
      assert.equal(decorationOf(uri), undefined);
    }
  });

  test('the style changes without a reload, and VS Code is told about files and tabs (R-300, R-410)', async () => {
    const [job] = jobs;
    assert.ok(job);
    const address = addressOf.get(job.name);
    assert.ok(address);
    const told: string[] = [];
    const listening = theirs.onDidChangeFileDecorations?.((changed) => {
      told.push(...[changed ?? []].flat().map((uri) => uri.path));
    });
    await settings().update('decorations.style', 'symbols', vscode.ConfigurationTarget.Global);
    await waitFor('the change to be announced', () => told.includes(address.path) && told.includes(job.fileUri.path));
    listening?.dispose();
    assert.equal(decorationOf(address)?.badge, '●');
    assert.equal(decorationOf(job.fileUri)?.badge, '●');
  });

  test('nothing fails without the git extension, or when it has changed (R-306)', async () => {
    const original = vscode.extensions.getExtension;
    const log = new Logger('Session Files (signs)');
    let runs = 0;
    try {
      for (const found of [undefined, { activate: () => Promise.resolve({}) }, { activate: () => Promise.reject(new Error('no')) }]) {
        vscode.extensions.getExtension = (() => found) as unknown as typeof original;
        const following = onGitDecorations(log, () => runs++);
        await delay(700);
        following.dispose();
      }
    } finally {
      vscode.extensions.getExtension = original;
      log.dispose();
    }
    assert.equal(runs, 0);
  });

  test('a tab changes with the state of its session (R-309)', async function () {
    this.timeout(90_000);
    const [job, other] = jobs;
    assert.ok(job && other);
    const address = addressOf.get(job.name);
    const otherAddress = addressOf.get(other.name);
    assert.ok(address && otherAddress);
    await settings().update('decorations.level', 'all', vscode.ConfigurationTarget.Global);
    try {
      await run(['stop', job.id]);
      await waitFor('the file to change', () => decorationOf(job.fileUri)?.badge !== '●', { timeoutMs: 60_000 });
      if (vscode.window.terminals.some((terminal) => terminal.name === job.name)) {
        assert.equal(decorationOf(address)?.badge, decorationOf(job.fileUri)?.badge);
      }
      assert.equal(decorationOf(otherAddress)?.badge, '●', 'the other session still works');
    } finally {
      await settings().update('decorations.level', undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
