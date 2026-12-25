/**
 * R-230. A `.session` file is a local handle to a local process; committing it hands a teammate an id
 * that means nothing on their machine. So creating one inside a git repository adds `*.session` to the
 * repository's local exclude file, which is itself not committed: the choice never lands in someone
 * else's diff.
 *
 * `sessionFiles.gitExclude` can make it a question, asked once per workspace, or turn it off.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { findOnPath } from '../claude/resolve';
import { runProcess } from '../claude/spawn';
import { config } from '../config';
import type { Logger } from '../log';
import { appendPattern, findExcludeFile, isIgnored, PATTERN, type RunGit } from './gitRepo';

const ASKED_KEY = 'sessionFiles.gitExcludeAsked';
const GIT_TIMEOUT_MS = 10_000;

export async function keepOutOfGit(
  log: Logger,
  context: vscode.ExtensionContext,
  fileUri: vscode.Uri,
): Promise<void> {
  const mode = config.gitExclude(fileUri);
  if (mode === 'never') {
    return;
  }
  const excludeFile = await findExcludeFile(path.dirname(fileUri.fsPath));
  if (!excludeFile || (await isIgnored(gitRunner(log), fileUri.fsPath, excludeFile))) {
    return;
  }
  if (mode === 'ask' && !(await agreed(context))) {
    return;
  }
  if (await appendPattern(excludeFile)) {
    log.info(`added ${PATTERN} to ${excludeFile}`);
  }
}

function gitRunner(log: Logger): RunGit {
  return async (args) => {
    const git = await findOnPath(process.platform === 'win32' ? ['git.exe'] : ['git']);
    try {
      return git === undefined ? undefined : await runProcess(log, git, args, { timeoutMs: GIT_TIMEOUT_MS });
    } catch {
      // Logged where it is started.
      return undefined;
    }
  };
}

async function agreed(context: vscode.ExtensionContext): Promise<boolean> {
  if (context.workspaceState.get<boolean>(ASKED_KEY)) {
    return false;
  }
  const yes = vscode.l10n.t('Add to .git/info/exclude');
  const never = vscode.l10n.t('Never ask again');
  const choice = await vscode.window.showInformationMessage(
    vscode.l10n.t(
      'Session files hold ids that only mean something on this machine. Keep {0} out of git?',
      PATTERN,
    ),
    yes,
    never,
  );
  await context.workspaceState.update(ASKED_KEY, true);
  if (choice === never) {
    await vscode.workspace
      .getConfiguration('sessionFiles')
      .update('gitExclude', 'never', vscode.ConfigurationTarget.Workspace);
  }
  return choice === yes;
}
