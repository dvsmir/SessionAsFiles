/**
 * Tells when VS Code's git extension has set up its decorations. Of two providers that colour one name,
 * VS Code takes the one that was registered last (S-16), so ours has to be registered again after git's
 * for a question to be visible on a changed or an ignored file (R-306).
 */

import * as vscode from 'vscode';

import { describe, type Logger } from '../log';

/** The part of the git extension's API that is used here. */
type GitExtension = {
  readonly enabled: boolean;
  readonly onDidChangeEnablement: vscode.Event<boolean>;
  getAPI(version: 1): {
    readonly onDidChangeState: vscode.Event<unknown>;
    readonly onDidOpenRepository: vscode.Event<unknown>;
  };
};

/** Git registers right after the event. Several repositories open in one burst. */
const AFTER_GIT_MS = 500;

export function onGitDecorations(log: Logger, run: () => void): vscode.Disposable {
  const disposables: vscode.Disposable[] = [];
  let disposed = false;
  let timer: NodeJS.Timeout | undefined;
  const soon = (): void => {
    clearTimeout(timer);
    timer = setTimeout(run, AFTER_GIT_MS);
  };

  const start = async (): Promise<void> => {
    const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
    if (!extension) {
      return;
    }
    const git = await extension.activate();
    if (disposed) {
      return;
    }
    let listening = false;
    const listen = (): void => {
      if (listening || !git.enabled) {
        return;
      }
      listening = true;
      const api = git.getAPI(1);
      disposables.push(api.onDidChangeState(soon), api.onDidOpenRepository(soon));
      soon();
    };
    disposables.push(
      git.onDidChangeEnablement(listen),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('git.decorations')) {
          soon();
        }
      }),
    );
    listen();
  };
  // Without git's extension, or with another API, only the name colour of a question can be git's.
  void start().catch((error: unknown) => log.debug(`git decorations are not followed: ${describe(error)}`));

  return new vscode.Disposable(() => {
    disposed = true;
    clearTimeout(timer);
    for (const disposable of disposables) {
      disposable.dispose();
    }
  });
}
