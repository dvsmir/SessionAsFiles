/**
 * File operations (R-140/R-142). These are the paths where a mistake is *destructive*: a rename that
 * loses the attachment leaves an orphaned client, and a delete that stops a job throws away work
 * nobody asked to throw away. Both are therefore tested against a real job.
 *
 * The three tests deliberately share **one** dispatched `--exec` job (PTY-backed, no transcript, zero
 * token cost — cli-contract §3): rename it, delete it with `stopOnDelete: keep`, then re-bind the same
 * still-running job to a fresh file and delete that with `stopOnDelete: stop`. The `ask` policy is not
 * exercised here — it waits on a notification a test cannot answer; the two automatic policies are
 * what guard against silent job loss.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { findDispatchedRow, findRowById } from '../../core/rows';
import { claude, EXTENSION_ID, rows, run, waitFor, workspaceRoot } from './support';

/** Bounded on purpose: if teardown never runs, the job still ends on its own. */
const TICKS = 180;

type Job = { id: string; name: string; logPath: string; fileUri: vscode.Uri };

const dispatched: string[] = [];
let job: Job;

suite('R-140/R-142: renaming and deleting a session file', () => {
  suiteSetup(async function () {
    this.timeout(180_000);

    const terminals = vscode.workspace.getConfiguration('terminal.integrated');
    await terminals.update('confirmOnKill', 'never', vscode.ConfigurationTarget.Global);

    const settings = vscode.workspace.getConfiguration('sessionFiles');
    // Explicit rather than inherited: the default is `ask`, which would block on a notification.
    await settings.update('stopOnDelete', 'keep', vscode.ConfigurationTarget.Workspace);

    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found`);
    await extension.activate();
    await claude();

    job = await dispatch('fileops');
  });

  suiteTeardown(async function () {
    this.timeout(60_000);
    await vscode.workspace
      .getConfiguration('sessionFiles')
      .update('stopOnDelete', undefined, vscode.ConfigurationTarget.Workspace);
    for (const id of dispatched) {
      try {
        await run(['stop', id]);
      } catch {
        // Best-effort: the job is time-bounded anyway.
      }
    }
  });

  test('the attachment follows a renamed file, and the job is untouched (R-140)', async function () {
    this.timeout(180_000);

    await vscode.commands.executeCommand('sessionFiles.open', job.fileUri);
    await waitFor('the attach terminal to be created', () =>
      vscode.window.terminals.find((candidate) => candidate.name === job.name),
    );
    await waitFor('the job to start producing output', () => tickCount(job.logPath) >= 2, { timeoutMs: 60_000 });
    const before = tickCount(job.logPath);

    const renamed = vscode.Uri.file(path.join(workspaceRoot(), `${job.name}-moved.session`));
    // A `WorkspaceEdit`, not `workspace.fs.rename`: only the edit path raises `onDidRenameFiles`, and
    // it is the same path the Explorer's own rename takes.
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(job.fileUri, renamed);
    assert.ok(await vscode.workspace.applyEdit(edit), 'the rename was refused');
    job.fileUri = renamed;
    await waitFor('the renamed file to exist', () => fs.existsSync(renamed.fsPath) || undefined);

    // Renaming a file must not touch the job at all.
    const after = await waitFor(
      'the job to keep working after the rename',
      () => {
        const count = tickCount(job.logPath);
        return count > before + 1 ? count : undefined;
      },
      { timeoutMs: 30_000, intervalMs: 1_000 },
    );
    assert.ok(after > before, `job stalled after the rename: ${before} → ${after} ticks`);

    // The evidence that the attachment followed: detach addressed by the *new* URI finds it. Before
    // `relocate` existed this was a silent no-op, which is exactly the failure worth catching.
    await vscode.commands.executeCommand('sessionFiles.detach', renamed);
    await waitFor(
      'the terminal to leave window.terminals after detaching by the new path',
      () => !vscode.window.terminals.some((candidate) => candidate.name === job.name) || undefined,
      { timeoutMs: 30_000 },
    );
  });

  test('deleting the file leaves the job running when stopOnDelete=keep (R-142)', async function () {
    this.timeout(180_000);

    // Make sure the extension has the current path bound before deleting it; this also proves the id
    // survived the rename.
    await vscode.commands.executeCommand('sessionFiles.copyJobId', job.fileUri);
    assert.equal(await vscode.env.clipboard.readText(), job.id, 'the renamed file lost its binding');

    const before = tickCount(job.logPath);
    await deleteFile(job.fileUri);

    const after = await waitFor(
      'the job to keep working after its file was deleted',
      () => {
        const count = tickCount(job.logPath);
        return count > before + 1 ? count : undefined;
      },
      { timeoutMs: 30_000, intervalMs: 1_000 },
    );
    assert.ok(after > before, `job stalled after its file was deleted: ${before} → ${after} ticks`);

    const survivor = findRowById(await rows(), job.id);
    assert.ok(survivor, `job ${job.id} disappeared after its file was deleted`);
    assert.ok(
      survivor.state !== 'stopped' && survivor.state !== 'failed',
      `deleting the file ended the job (state "${survivor.state}") — R-142 violated`,
    );
  });

  test('deleting the file stops the job when stopOnDelete=stop (R-142)', async function () {
    this.timeout(180_000);

    await vscode.workspace
      .getConfiguration('sessionFiles')
      .update('stopOnDelete', 'stop', vscode.ConfigurationTarget.Workspace);

    // Re-bind the same still-running job to a new file, and let the extension notice it.
    const fileUri = vscode.Uri.file(path.join(workspaceRoot(), `${job.name}-again.session`));
    fs.writeFileSync(fileUri.fsPath, `${job.id}\n`, 'utf8');
    await vscode.commands.executeCommand('sessionFiles.copyJobId', fileUri);
    assert.equal(await vscode.env.clipboard.readText(), job.id, 'the new file did not bind to the job');

    await deleteFile(fileUri);

    const stopped = await waitFor(
      `job ${job.id} to be stopped by the delete`,
      async () => {
        const row = findRowById(await rows(), job.id);
        return row === undefined || row.state === 'stopped' ? (row?.state ?? 'gone') : undefined;
      },
      { timeoutMs: 60_000, intervalMs: 1_000 },
    );
    assert.ok(stopped, `job ${job.id} kept running with stopOnDelete=stop`);
  });
});

/** The Explorer's delete, not `workspace.fs.delete`: only this path raises `onDidDeleteFiles`. */
async function deleteFile(uri: vscode.Uri): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.deleteFile(uri);
  assert.ok(await vscode.workspace.applyEdit(edit), `the delete of ${uri.fsPath} was refused`);
}

async function dispatch(prefix: string): Promise<Job> {
  const root = workspaceRoot();
  const name = `${prefix}-${Date.now().toString(36)}`;
  const logPath = path.join(root, `${name}.log`);
  // Git Bash on Windows: forward slashes, quoted, and a literal developer-authored string (R-610).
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
  assert.notEqual(row.state, 'failed', 'the job failed before it could be tested');

  const fileUri = vscode.Uri.file(path.join(root, `${name}.session`));
  fs.writeFileSync(fileUri.fsPath, `${row.id}\n`, 'utf8');
  return { id: row.id, name, logPath, fileUri };
}

/** Lines written so far by the shell job. Reading a file another process is appending to is fine. */
function tickCount(logPath: string): number {
  try {
    return fs.readFileSync(logPath, 'utf8').split('\n').filter((line) => line.trim() === 'tick').length;
  } catch {
    return 0;
  }
}
