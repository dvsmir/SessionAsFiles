/**
 * Runnable fixes (R-504): an error's remedy opens a terminal that runs the resolved CLI directly, with
 * the remedy's fixed arguments, in the remedy's folder. The terminal's creation options are the
 * evidence — they are exactly what VS Code was asked to spawn.
 *
 * The placeholder's side (the Run button, waiting for trust, the hand-off) lives in a webview that a
 * test cannot click; this covers the command both surfaces end up in.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { claude, EXTENSION_ID, waitFor, workspaceRoot } from './support';

const RUN_REMEDY = 'sessionFiles.runRemedy';

suite('R-504: runnable fixes', () => {
  suiteSetup(async function () {
    this.timeout(60_000);
    await vscode.workspace
      .getConfiguration('terminal.integrated')
      .update('confirmOnKill', 'never', vscode.ConfigurationTarget.Global);
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found`);
    await extension.activate();
    await claude();
  });

  test('the agent-view fix runs `claude agents --cwd <folder>` in that folder', async () => {
    const cli = await claude();
    const cwd = workspaceRoot();
    await vscode.commands.executeCommand(RUN_REMEDY, { kind: 'agentView', cwd });

    const terminal = await remedyTerminal(`Agents: ${path.basename(cwd)}`);
    try {
      assertSpawned(terminal, cli.executable, [...cli.prefixArgs, 'agents', '--cwd', cwd], cwd);
    } finally {
      terminal.dispose();
    }
  });

  test('the trust fix is the bare interactive CLI in the folder: no prompt, no flags', async () => {
    const cli = await claude();
    const cwd = path.join(workspaceRoot(), `trust-fix-${Date.now().toString(36)}`);
    fs.mkdirSync(cwd);
    await vscode.commands.executeCommand(RUN_REMEDY, { kind: 'trustFolder', cwd });

    const terminal = await remedyTerminal(`Claude Code: ${path.basename(cwd)}`);
    try {
      assertSpawned(terminal, cli.executable, [...cli.prefixArgs], cwd);
    } finally {
      // Nothing was typed into it, so ending it here costs nothing and trusts nothing.
      terminal.dispose();
    }
  });
});

function remedyTerminal(name: string): Promise<vscode.Terminal> {
  return waitFor(`the "${name}" terminal`, () => vscode.window.terminals.find((t) => t.name === name), {
    timeoutMs: 15_000,
  });
}

function assertSpawned(terminal: vscode.Terminal, executable: string, args: string[], cwd: string): void {
  const options = terminal.creationOptions as vscode.TerminalOptions;
  assert.equal(options.shellPath, executable, 'not the resolved native executable (R-610)');
  assert.deepEqual(options.shellArgs, args);
  const actualCwd = typeof options.cwd === 'string' ? options.cwd : options.cwd?.fsPath;
  assert.equal(actualCwd, cwd);
}
