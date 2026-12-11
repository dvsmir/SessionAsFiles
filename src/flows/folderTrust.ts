/**
 * The remedy for `FOLDER_NOT_TRUSTED` (issue #1). Claude Code keeps its own per-folder trust, and the
 * only supported way to grant it is the prompt an interactive `claude` shows on first run in that
 * folder. The extension does not write Claude Code's trust store; it opens that prompt for the user.
 *
 * The terminal runs the resolved native executable directly, like the attach terminal — no shell in
 * between (R-610) — with no arguments: no prompt, no flags, nothing derived from a file (R-620).
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

import { renderCommand } from '../core/argv';
import { SessionError } from '../errors';
import type { ClaudeCli } from '../claude/cli';
import type { Logger } from '../log';

/** Internal: the notification's button runs it. Not contributed, so it is not in the palette. */
export const OPEN_CLAUDE_IN_FOLDER_COMMAND = 'sessionFiles.openClaudeInFolder';

export async function openClaudeInFolder(cli: ClaudeCli, log: Logger, cwd: unknown): Promise<vscode.Terminal> {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !(await isDirectory(cwd))) {
    throw new SessionError('CWD_INVALID', vscode.l10n.t('There is no folder to open Claude Code in.'), String(cwd));
  }

  const resolved = await cli.resolved();
  const hint = vscode.l10n.t('Accept the trust prompt, then go back to the session and select Try again.');
  const terminal = vscode.window.createTerminal({
    name: vscode.l10n.t('Claude Code: {0}', path.basename(cwd) || cwd),
    shellPath: resolved.executable,
    shellArgs: [...resolved.prefixArgs],
    cwd,
    message: `\x1b[2m${renderCommand(resolved.found, [])}  (${cwd})\x1b[0m\r\n${hint}`,
  });
  terminal.show(false);
  log.info(`opened an interactive claude in ${cwd} for its trust prompt`);
  return terminal;
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}
