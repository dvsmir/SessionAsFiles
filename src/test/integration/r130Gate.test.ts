/**
 * **R-130 — the release gate.** Closing the tab must leave the job running. Everything else in this
 * product is a convenience; this is the promise. It is therefore tested against the real CLI, the real
 * daemon and a real editor-area terminal, and it proves survival by *work continuing* (the job keeps
 * appending to a file) rather than by a row merely still existing.
 *
 * The job is an `--exec` shell job: PTY-backed, no transcript, zero token cost (cli-contract §3), which
 * makes the gate runnable on every change. Two hazards from that same section are respected here —
 * `--name` must precede `--exec`, and the command string is a **literal, developer-authored** string
 * that never touches user or file input (R-610).
 *
 * Spec: openspec/specs/closing-and-restoring
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { findDispatchedRow, findRowById } from '../../core/rows';
import { claude, EXTENSION_ID, removeJobs, rows, run, terminalTab, waitFor, workspaceRoot } from './support';

/** Bounded on purpose: if teardown never runs, the job still ends on its own. */
const TICKS = 180;

const dispatched: string[] = [];

suite('R-130: a closed tab must not stop the job', () => {
  suiteSetup(async function () {
    this.timeout(120_000);

    // An editor-area terminal asks for confirmation before being killed by default, which would hang
    // the run on a modal. The behaviour under test is unaffected by the prompt.
    await vscode.workspace
      .getConfiguration('terminal.integrated')
      .update('confirmOnKill', 'never', vscode.ConfigurationTarget.Global);

    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found`);
    await extension.activate();

    // Fail early and legibly if the CLI is not installed, rather than deep inside the gate.
    const cli = await claude();
    assert.ok(cli.executable.length > 0);
  });

  suiteTeardown(async function () {
    this.timeout(60_000);
    await removeJobs(dispatched);
  });

  test('the job keeps working after its tab is closed', async function () {
    this.timeout(240_000);

    const root = workspaceRoot();
    const name = `gate-${Date.now().toString(36)}`;
    const logPath = path.join(root, `${name}.log`);
    // Git Bash on Windows: forward slashes, quoted, no substitution of anything but our own literal.
    const bashPath = logPath.replace(/\\/g, '/');
    const command = `i=0; while [ $i -lt ${TICKS} ]; do echo tick >> '${bashPath}'; sleep 1; i=$((i+1)); done`;

    // A zero exit proves nothing; the row is the evidence (S-10). A non-zero one is a refusal such as
    // Claude Code's folder trust, which the runner's pre-flight check rules out before this point.
    const dispatchTime = Date.now();
    const result = await run(['--bg', '--name', name, '--exec', command]);
    assert.equal(result.code, 0, `dispatch failed: ${result.stderr.trim()}`);

    const row = await waitFor(
      `the --exec job "${name}" to appear in agents --json`,
      async () => findDispatchedRow(await rows(), { cwd: root, name, dispatchTime }),
      { timeoutMs: 60_000, intervalMs: 1_000 },
    );
    dispatched.push(row.id);
    assert.notEqual(row.state, 'failed', 'the job failed before the gate could be tested');

    // Bind the file by hand: this test is about the attachment, not about dispatch-and-bind.
    const fileUri = vscode.Uri.file(path.join(root, `${name}.session`));
    fs.writeFileSync(fileUri.fsPath, `${row.id}\n`, 'utf8');

    await vscode.commands.executeCommand('sessionFiles.open', fileUri);

    const terminal = await waitFor(
      'the attach terminal to be created',
      () => vscode.window.terminals.find((candidate) => candidate.name === name),
      { timeoutMs: 60_000 },
    );
    assert.equal(terminal.exitStatus, undefined, 'the attach client exited immediately');

    const tab = await waitFor('the terminal to own an editor tab', () => terminalTab(name), { timeoutMs: 30_000 });

    // The job must be visibly working *before* the tab closes, otherwise growth afterwards proves
    // nothing about the close.
    await waitFor('the job to start producing output', () => tickCount(logPath) >= 2, { timeoutMs: 60_000 });
    const before = tickCount(logPath);

    const closed = await vscode.window.tabGroups.close(tab);
    assert.equal(closed, true, 'the terminal tab refused to close');
    await waitFor(
      'the terminal to leave window.terminals',
      () => !vscode.window.terminals.some((candidate) => candidate.name === name) || undefined,
      { timeoutMs: 30_000 },
    );

    // The gate itself: work continues with no client attached.
    const after = await waitFor(
      'the job to keep working after the tab closed',
      () => {
        const count = tickCount(logPath);
        return count > before + 1 ? count : undefined;
      },
      { timeoutMs: 30_000, intervalMs: 1_000 },
    );
    assert.ok(after > before, `job stalled after the tab closed: ${before} → ${after} ticks`);

    // …and the daemon still lists it, in a state that is not an ending.
    const survivor = findRowById(await rows(), row.id);
    assert.ok(survivor, `job ${row.id} disappeared from agents --json after the tab closed`);
    assert.ok(
      survivor.state !== 'stopped' && survivor.state !== 'failed',
      `job ${row.id} ended with state "${survivor.state}" after the tab closed`,
    );
  });

  test('detaching by command also leaves the job running (R-132)', async function () {
    this.timeout(240_000);

    const root = workspaceRoot();
    const name = `gate-detach-${Date.now().toString(36)}`;
    const logPath = path.join(root, `${name}.log`);
    const bashPath = logPath.replace(/\\/g, '/');
    const command = `i=0; while [ $i -lt ${TICKS} ]; do echo tick >> '${bashPath}'; sleep 1; i=$((i+1)); done`;

    const dispatchTime = Date.now();
    const result = await run(['--bg', '--name', name, '--exec', command]);
    assert.equal(result.code, 0, `dispatch failed: ${result.stderr.trim()}`);

    const row = await waitFor(
      `the --exec job "${name}" to appear in agents --json`,
      async () => findDispatchedRow(await rows(), { cwd: root, name, dispatchTime }),
      { timeoutMs: 60_000, intervalMs: 1_000 },
    );
    dispatched.push(row.id);

    const fileUri = vscode.Uri.file(path.join(root, `${name}.session`));
    fs.writeFileSync(fileUri.fsPath, `${row.id}\n`, 'utf8');
    await vscode.commands.executeCommand('sessionFiles.open', fileUri);

    await waitFor('the attach terminal to be created', () =>
      vscode.window.terminals.find((candidate) => candidate.name === name),
    );
    await waitFor('the job to start producing output', () => tickCount(logPath) >= 2, { timeoutMs: 60_000 });
    const before = tickCount(logPath);

    await vscode.commands.executeCommand('sessionFiles.detach', fileUri);
    await waitFor(
      'the terminal to leave window.terminals',
      () => !vscode.window.terminals.some((candidate) => candidate.name === name) || undefined,
      { timeoutMs: 30_000 },
    );

    const after = await waitFor(
      'the job to keep working after detaching',
      () => {
        const count = tickCount(logPath);
        return count > before + 1 ? count : undefined;
      },
      { timeoutMs: 30_000, intervalMs: 1_000 },
    );
    assert.ok(after > before, `job stalled after detach: ${before} → ${after} ticks`);
  });
});

/** Lines written so far by the shell job. Reading a file another process is appending to is fine. */
function tickCount(logPath: string): number {
  try {
    return fs.readFileSync(logPath, 'utf8').split('\n').filter((line) => line.trim() === 'tick').length;
  } catch {
    return 0;
  }
}
