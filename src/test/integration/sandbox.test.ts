/**
 * #5: a session in a Docker sandbox, against the real `sbx`. Skipped where Docker Sandboxes is not
 * installed or not signed in. No prompt is sent, so it costs no tokens; it creates one sandbox and
 * removes it, and touches no other.
 *
 * Spec: openspec/specs/docker-sandbox
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { Sandboxes } from '../../claude/sandboxes';
import { runProcess } from '../../claude/spawn';
import { splitRef } from '../../core/sandbox';
import { Logger } from '../../log';
import { delay, EXTENSION_ID, waitFor, workspaceRoot } from './support';

const FILE = 'boxed';
const JOB_FILE = 'boxed-job';

suite('#5: sessions in a Docker sandbox', () => {
  const log = new Logger('Session Files (sandbox test)');
  const sandboxes = new Sandboxes(log, { sandboxExecutablePath: () => undefined });
  const file = (name: string): vscode.Uri => vscode.Uri.file(path.join(workspaceRoot(), `${name}.session`));
  const terminal = (): vscode.Terminal | undefined => vscode.window.terminals.find((t) => t.name === FILE);
  const sbx = async (...args: string[]) =>
    await runProcess(log, await sandboxes.resolved(), args, { timeoutMs: 60_000 });
  const running = async (): Promise<boolean> =>
    (await sandboxes.list()).some((info) => info.name === sandbox && info.running);
  let sandbox = '';
  let jobId = '';

  suiteSetup(async function () {
    this.timeout(60_000);
    try {
      await sandboxes.list();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.log(`      skipped: ${String(error)}`);
      this.skip();
    }
    await vscode.workspace
      .getConfiguration('terminal.integrated')
      .update('confirmOnKill', 'never', vscode.ConfigurationTarget.Global);
    await vscode.extensions.getExtension(EXTENSION_ID)?.activate();
  });

  suiteTeardown(async function () {
    this.timeout(60_000);
    terminal()?.dispose();
    for (const name of [FILE, JOB_FILE]) {
      fs.rmSync(file(name).fsPath, { force: true });
    }
    if (sandbox) {
      await sbx('rm', '--force', sandbox);
    }
    log.dispose();
  });

  test('the context menu action creates the sandbox, the file and an attached session', async function () {
    // The first sandbox on a machine downloads an image.
    this.timeout(600_000);
    await answering(() =>
      vscode.commands.executeCommand('sessionFiles.newInSandbox', vscode.Uri.file(workspaceRoot())),
    );
    const id = await waitFor('the file to hold a sandboxed session', () => {
      const line = fs.readFileSync(file(FILE).fsPath, 'utf8').trim();
      sandbox = splitRef(line).sandbox ?? '';
      return /^[\w.-]+\/[0-9a-f]{8}$/.test(line) ? line : undefined;
    }, { timeoutMs: 90_000 });
    await waitFor('the attach terminal', terminal);
    const info = await sandboxes.require(sandbox);
    const row = (await sandboxes.rows(info)).find((candidate) => candidate.id === id);
    assert.equal(row?.name, FILE);
    assert.equal(row?.cwd?.toLowerCase(), workspaceRoot().toLowerCase());
  });

  test('work goes on after the tab is closed, past the 30 s after which an unused sandbox stops', async function () {
    this.timeout(180_000);
    const started = await sbx('exec', sandbox, 'claude', '--bg', '--name', JOB_FILE, '--exec', 'sleep 600');
    jobId = /backgrounded · ([0-9a-f]{8})/.exec(started.stdout)?.[1] ?? '';
    assert.ok(jobId, started.stdout + started.stderr);
    fs.writeFileSync(file(JOB_FILE).fsPath, `${sandbox}/${jobId}\n`);
    await waitFor('the job to be shown as working', async () => /· working/.test(await reportLine(JOB_FILE)), {
      timeoutMs: 60_000,
      intervalMs: 2_000,
    });

    // A shell job has no timeline of its own. This one shows that the script finds and reads it (R-311).
    const at = Date.now() - 60_000;
    const steps = ['blocked', 'working'].map((state, n) => JSON.stringify({ at: new Date(at + n).toISOString(), state }));
    await sbx('exec', sandbox, 'sh', '-c', `printf '%s\\n' '${steps.join("' '")}' > "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/jobs/${jobId}/timeline.jsonl"`);
    const listed = (await sandboxes.rows(await sandboxes.require(sandbox))).find((row) => row.id === `${sandbox}/${jobId}`);
    assert.deepEqual(listed?.times?.run, { state: 'working', since: at + 1, at: at + 1 });
    assert.ok(listed?.times?.updatedAt, 'no time in the record');

    terminal()?.dispose();
    // Nothing in this wait may touch the sandbox itself.
    await delay(50_000);
    assert.ok(await running(), 'the sandbox stopped while a session in it was working');
    const rows = await sandboxes.rows(await sandboxes.require(sandbox));
    assert.equal(rows.find((row) => row.id === `${sandbox}/${jobId}`)?.state, 'working');
  });

  test('the sandbox stops once nothing works in it, and the session says so', async function () {
    this.timeout(180_000);
    await sbx('exec', sandbox, 'claude', 'stop', jobId);
    await waitFor('the sandbox to stop', async () => !(await running()), { timeoutMs: 100_000, intervalMs: 3_000 });
    // A settings change polls at once, focused window or not.
    await vscode.workspace.getConfiguration('sessionFiles').update('logLevel', 'debug', vscode.ConfigurationTarget.Global);
    await waitFor('the file to show it', async () => /sandbox stopped/.test(await reportLine(FILE)), {
      timeoutMs: 20_000,
      intervalMs: 2_000,
    });
    assert.ok(!(await running()), 'looking at the status started the sandbox');
  });

  test('opening the file again starts the sandbox and attaches to the same session', async function () {
    this.timeout(90_000);
    const before = fs.readFileSync(file(FILE).fsPath, 'utf8');
    await vscode.commands.executeCommand('sessionFiles.open', file(FILE));
    await waitFor('the attach terminal', terminal);
    await waitFor('the sandbox to run', running);
    await delay(6_000);
    assert.equal(terminal()?.exitStatus, undefined, 'the attach client ended');
    assert.equal(fs.readFileSync(file(FILE).fsPath, 'utf8'), before);
  });
});

/** Answers the two questions of the action: a new sandbox, and the file name. */
async function answering(action: () => Thenable<unknown>): Promise<void> {
  const window = vscode.window as unknown as Record<'showQuickPick' | 'showInputBox', unknown>;
  const { showQuickPick, showInputBox } = window;
  window.showQuickPick = (items: { label: string }[]) =>
    Promise.resolve(items.find((item) => item.label.startsWith('$(add)')));
  window.showInputBox = () => Promise.resolve(FILE);
  try {
    await action();
  } finally {
    Object.assign(window, { showQuickPick, showInputBox });
  }
}

/** What the diagnostics report says about a session: the only text that names its state. */
async function reportLine(name: string): Promise<string> {
  await vscode.commands.executeCommand('sessionFiles.doctor');
  const text = vscode.window.activeTextEditor?.document.getText() ?? '';
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  return text.split('\n').find((line) => line.includes(`${name}.session`)) ?? '';
}
