/**
 * Activation smoke test. Cheap, and it catches the class of mistake that is invisible until F5: a
 * command contributed in the manifest but never registered, or an activation path that throws before
 * anything is wired up.
 *
 * Spec: openspec/specs/commands-and-settings
 */

import * as assert from 'assert';
import * as vscode from 'vscode';

import { delay, EXTENSION_ID } from './support';

suite('activation', () => {
  // First in the first file, because nothing can stop the extension again.
  test('the Explorer alone does not start it, although it has a view there (R-810)', async function () {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension);
    const views = (extension.packageJSON as { contributes: { views: { explorer: { id: string }[] } } }).contributes.views;
    assert.deepEqual(views.explorer.map(({ id }) => id), ['sessionFiles.sessions']);
    await vscode.commands.executeCommand('workbench.view.explorer');
    await delay(2_000);
    assert.equal(extension.isActive, false);
  });

  test('the extension is installed and activates', async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found`);
    await extension.activate();
    assert.equal(extension.isActive, true);
  });

  test('every contributed command is actually registered', async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension);
    await extension.activate();

    const manifest = extension.packageJSON as { contributes?: { commands?: { command: string }[] } };
    const contributed = (manifest.contributes?.commands ?? []).map((entry) => entry.command);
    assert.ok(contributed.length > 0, 'no commands in the manifest');

    const registered = new Set(await vscode.commands.getCommands(true));
    const missing = contributed.filter((command) => !registered.has(command));
    assert.deepEqual(missing, [], `contributed but not registered: ${missing.join(', ')}`);
  });

  test('the custom editor claims *.session', () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension);
    const manifest = extension.packageJSON as {
      contributes?: { customEditors?: { viewType: string; selector: { filenamePattern: string }[] }[] };
    };
    const editor = manifest.contributes?.customEditors?.[0];
    assert.equal(editor?.viewType, 'sessionFiles.session');
    assert.deepEqual(
      editor?.selector.map((s) => s.filenamePattern),
      ['*.session'],
    );
  });
});
