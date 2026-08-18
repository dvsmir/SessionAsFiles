/**
 * R-140. A `.session` file is a local handle to a local process; committing it hands a teammate an id
 * that means nothing on their machine. So the first time one is created inside a git repository, offer
 * to add `*.session` to `.git/info/exclude` — the repo-local ignore list, which is itself not
 * committed, so the choice never lands in someone else's diff.
 *
 * Offered, not imposed: the answer is remembered per workspace, and "never" is honoured forever.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

import { config } from '../config';
import type { Logger } from '../log';

const PATTERN = '*.session';
const ASKED_KEY = 'sessionFiles.gitExcludeAsked';

export async function offerGitExclude(
  log: Logger,
  context: vscode.ExtensionContext,
  fileUri: vscode.Uri,
): Promise<void> {
  const mode = config.gitExclude(fileUri);
  if (mode === 'never') {
    return;
  }

  const gitDir = await findGitDir(path.dirname(fileUri.fsPath));
  if (!gitDir) {
    return;
  }
  const excludeFile = path.join(gitDir, 'info', 'exclude');
  if (await alreadyExcluded(excludeFile)) {
    return;
  }

  if (mode === 'ask') {
    if (context.workspaceState.get<boolean>(ASKED_KEY)) {
      return;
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
      return;
    }
    if (choice !== yes) {
      return;
    }
  }

  await appendExclude(log, excludeFile);
}

async function findGitDir(start: string): Promise<string | undefined> {
  let dir = start;
  for (let depth = 0; depth < 64; depth++) {
    const candidate = path.join(dir, '.git');
    try {
      const stat = await fs.stat(candidate);
      if (stat.isDirectory()) {
        return candidate;
      }
      // A `.git` file points elsewhere (worktree/submodule). `gitdir: <path>` is the only line needed.
      const text = await fs.readFile(candidate, 'utf8');
      const match = /^gitdir:\s*(.+)$/m.exec(text);
      const target = match?.[1]?.trim();
      return target ? path.resolve(dir, target) : undefined;
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) {
        return undefined;
      }
      dir = parent;
    }
  }
  return undefined;
}

async function alreadyExcluded(excludeFile: string): Promise<boolean> {
  try {
    const text = await fs.readFile(excludeFile, 'utf8');
    return text.split(/\r?\n/).some((line) => line.trim() === PATTERN);
  } catch {
    return false;
  }
}

async function appendExclude(log: Logger, excludeFile: string): Promise<void> {
  try {
    await fs.mkdir(path.dirname(excludeFile), { recursive: true });
    let existing = '';
    try {
      existing = await fs.readFile(excludeFile, 'utf8');
    } catch {
      // No exclude file yet: git creates one on demand, and so may we.
    }
    const needsNewline = existing.length > 0 && !existing.endsWith('\n');
    await fs.writeFile(excludeFile, `${existing}${needsNewline ? '\n' : ''}${PATTERN}\n`, 'utf8');
    log.info(`added ${PATTERN} to ${excludeFile}`);
  } catch (error) {
    // Never block file creation on this: it is a courtesy, not a requirement.
    log.warn(`could not update ${excludeFile}: ${String(error)}`);
  }
}
