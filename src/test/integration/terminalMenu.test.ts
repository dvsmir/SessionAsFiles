/**
 * The terminal menu's commands act on the terminal, not on the session open in the editor (#3).
 *
 * The confirmation dialog names its target, so it is the evidence: `showWarningMessage` is replaced for
 * the test, records what it was asked, and answers "cancel" — nothing is ever restarted here.
 *
 * Spec: openspec/specs/commands-and-settings
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { claude, EXTENSION_ID, removeJobs, startShellJob, waitFor, workspaceRoot, type ShellJob } from './support';

suite('#3: Restart on the terminal menu', () => {
  let attached: ShellJob;
  let terminal: vscode.Terminal;
  const otherFile = (): vscode.Uri => vscode.Uri.file(path.join(workspaceRoot(), 'other.session'));

  suiteSetup(async function () {
    this.timeout(180_000);
    await vscode.workspace
      .getConfiguration('terminal.integrated')
      .update('confirmOnKill', 'never', vscode.ConfigurationTarget.Global);
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found`);
    await extension.activate();
    await claude();

    attached = await startShellJob('menu');
    await vscode.commands.executeCommand('sessionFiles.open', attached.fileUri);
    terminal = await waitFor('the attach terminal to be created', () =>
      vscode.window.terminals.find((candidate) => candidate.name === attached.name),
    );
    await waitFor('the attach terminal to be active', () => vscode.window.activeTerminal === terminal);
    await vscode.commands.executeCommand('workbench.action.terminal.moveToTerminalPanel');

    // A different session file is the active editor tab. It is never opened as a session.
    fs.writeFileSync(otherFile().fsPath, 'abcdef12\n', 'utf8');
    await vscode.commands.executeCommand('vscode.openWith', otherFile(), 'default');
    await waitFor('the other file to be the active tab', () => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      return input instanceof vscode.TabInputText && input.uri.fsPath === otherFile().fsPath;
    });
  });

  suiteTeardown(async function () {
    this.timeout(60_000);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    terminal?.dispose();
    fs.rmSync(otherFile().fsPath, { force: true });
    if (attached) {
      await removeJobs([attached.id]);
    }
  });

  test('targets the right-clicked terminal while another session is the active tab', async () => {
    assert.match(await dialogOf('sessionFiles.restartAttached', terminal), new RegExp(`"${attached.name}"`));
  });

  test('targets the active terminal when no terminal is passed', async () => {
    assert.match(await dialogOf('sessionFiles.restartAttached'), new RegExp(`"${attached.name}"`));
  });

  test('the palette command still targets the active tab', async () => {
    assert.match(await dialogOf('sessionFiles.restart'), /"other"/);
  });
});

/** Runs a command with every warning dialog cancelled, and returns the first one's message. */
async function dialogOf(command: string, ...args: unknown[]): Promise<string> {
  const window = vscode.window as unknown as { showWarningMessage: unknown };
  const original = window.showWarningMessage;
  const messages: string[] = [];
  window.showWarningMessage = (message: string) => {
    messages.push(message);
    return Promise.resolve(undefined);
  };
  try {
    await vscode.commands.executeCommand(command, ...args);
  } finally {
    window.showWarningMessage = original;
  }
  assert.ok(messages[0], `${command} showed no dialog`);
  return messages[0];
}
