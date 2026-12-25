/**
 * Which Docker sandbox a session goes into (R-652): one that already shares the folder, or a new one.
 * Asked before anything is created, so that cancelling at any point leaves nothing behind.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { suggestSandboxName, toGuestPath } from '../core/sandbox';
import type { Sandboxes } from '../claude/sandboxes';
import { assertCwdAllowed } from '../model/cwd';
import { withProgress } from '../ui/notify';

export type SandboxChoice = { name: string; /** Set for one that has yet to be created. */ share?: string };

/** Without a suitable sandbox there is nothing to ask: the answer is a new one. */
export async function chooseSandbox(sandboxes: Sandboxes, cwd: string, file: vscode.Uri): Promise<SandboxChoice | undefined> {
  assertCwdAllowed(cwd, file);
  const all = await withProgress(vscode.l10n.t('Looking for Docker sandboxes…'), () => sandboxes.list());

  // The whole workspace folder, so that sessions next to this one can use the same sandbox.
  const share = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(cwd))?.uri.fsPath ?? cwd;
  const create: SandboxChoice = {
    name: suggestSandboxName(
      path.basename(share),
      all.map((info) => info.name),
    ),
    share,
  };
  const usable = all.filter((info) => info.agent === 'claude' && toGuestPath(info.mounts, cwd) !== undefined);
  if (usable.length === 0) {
    return create;
  }

  const picked = await vscode.window.showQuickPick(
    [
      ...usable.map((info) => ({
        label: `$(package) ${info.name}`,
        description: info.running ? vscode.l10n.t('running') : vscode.l10n.t('stopped, starts when needed'),
        detail: vscode.l10n.t('Shares {0}', info.mounts.map((mount) => mount.host).join(', ')),
        choice: { name: info.name } as SandboxChoice,
      })),
      {
        label: `$(add) ${vscode.l10n.t('New sandbox')}`,
        description: create.name,
        detail: vscode.l10n.t('Shares {0}', share),
        choice: create,
      },
    ],
    { title: vscode.l10n.t('New session in a sandbox'), placeHolder: vscode.l10n.t('Which Docker sandbox?') },
  );
  return picked?.choice;
}

/** Makes the choice real. A sandbox that exists already is left as it is. */
export async function ensureSandbox(sandboxes: Sandboxes, choice: SandboxChoice): Promise<string> {
  const { name, share } = choice;
  if (share !== undefined) {
    await withProgress(
      vscode.l10n.t('Creating Docker sandbox {0} for {1}. The first one can take a few minutes…', name, share),
      async (token) => {
        const abort = new AbortController();
        const subscription = token.onCancellationRequested(() => abort.abort());
        try {
          await sandboxes.create(name, share, abort.signal);
        } finally {
          subscription.dispose();
        }
      },
    );
  }
  return name;
}
