/**
 * The working directory a session runs in (R-104, spec §7 `cwdStrategy`). It is decided once, at
 * dispatch, and thereafter it is the row's own `cwd` that matters — the file can be moved afterwards
 * and the job does not follow (R-142).
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

import { config, type CwdStrategy } from '../config';
import { SessionError } from '../errors';
import { isPathInside } from '../core/rows';

export async function resolveCwd(uri: vscode.Uri, strategy?: CwdStrategy): Promise<string> {
  const folder = path.dirname(uri.fsPath);
  switch (strategy ?? config.cwdStrategy(uri)) {
    case 'fileFolder':
      return folder;
    case 'workspaceRoot':
      return vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ?? folder;
    case 'gitRoot':
      return (await findGitRoot(folder)) ?? vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ?? folder;
  }
}

async function findGitRoot(start: string): Promise<string | undefined> {
  let dir = start;
  for (let depth = 0; depth < 64; depth++) {
    try {
      // A `.git` *file* is a worktree or submodule pointer — just as valid a root as a directory.
      await fs.stat(path.join(dir, '.git'));
      return dir;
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

/**
 * R-105. A session outside every workspace folder runs an agent somewhere the user did not open, so it
 * needs either the setting or an explicit confirmation. Checked at dispatch only — an existing job's
 * cwd is a fact, not a decision.
 */
export function isInsideWorkspace(cwd: string): boolean {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return folders.some((folder) => isPathInside(folder.uri.fsPath, cwd));
}

export function assertCwdAllowed(cwd: string, uri: vscode.Uri): void {
  if (isInsideWorkspace(cwd) || config.allowOutsideWorkspace(uri)) {
    return;
  }
  throw new SessionError(
    'CWD_INVALID',
    `${cwd} is outside this workspace. Enable sessionFiles.allowOutsideWorkspace to start sessions there.`,
    `file: ${uri.fsPath}`,
  );
}
