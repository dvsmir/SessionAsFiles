/**
 * Running a {@link Remedy} (R-504): the command an error says would fix or explain it, in a terminal,
 * one click away. Claude Code's folder trust is the case that motivated it (issue #1). The only
 * supported way to grant that trust is the prompt an interactive `claude` shows on first run in a
 * folder, so the extension opens that prompt for the user. It never writes Claude Code's trust store
 * itself (R-602).
 *
 * The terminal runs the resolved native executable directly, like the attach terminal — no shell in
 * between (R-610) — with arguments from `remedyArgs`, a closed set (R-620).
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

import { renderCommand } from '../core/argv';
import { remedyArgs, type Remedy } from '../core/remedy';
import { SessionError } from '../errors';
import type { ClaudeCli } from '../claude/cli';
import type { Logger } from '../log';

/** Internal: a notification's remedy button runs it. Not contributed, so it is not in the palette. */
export const RUN_REMEDY_COMMAND = 'sessionFiles.runRemedy';

/** How a remedy is named on a button that does not show the command itself (a notification). */
export function remedyTitle(remedy: Remedy): string {
  switch (remedy.kind) {
    case 'trustFolder':
      return vscode.l10n.t('Open Claude Code in this folder');
    case 'agentView':
      return vscode.l10n.t('Open the agent view');
    case 'jobLogs':
      return vscode.l10n.t('Show its log');
  }
}

/**
 * One sentence above the command in the placeholder: what running it does for this error. The
 * placeholder always waits out the trust fix (`remedyUnblocksRetry`), so its sentence promises that.
 */
export function remedyExplanation(remedy: Remedy): string {
  switch (remedy.kind) {
    case 'trustFolder':
      return vscode.l10n.t(
        'Claude Code asks once per folder before it works there. Run it here and accept its trust prompt: this session starts by itself as soon as the folder is trusted.',
      );
    case 'agentView':
      return vscode.l10n.t(
        'The agent view lists the background sessions in this folder, including one that started but was not matched to this file.',
      );
    case 'jobLogs':
      return vscode.l10n.t("The session's own output usually says why it stopped.");
  }
}

/** The remedy's command line as the user would recognise it, for display. */
export async function remedyCommandLine(cli: ClaudeCli, remedy: Remedy): Promise<string> {
  const args = remedyArgs(remedy);
  try {
    return renderCommand((await cli.resolved()).found, args);
  } catch {
    // The terminal will report a missing CLI itself; the display still names the command.
    return renderCommand('claude', args);
  }
}

/**
 * Opens the remedy in a terminal in the panel area, so the editor tab that offered it stays in view.
 * `retriesByItself` says whether the caller re-attempts the failed action on its own (the placeholder
 * does, a notification does not); the terminal's hint tells the user which.
 */
export async function openRemedyTerminal(
  cli: ClaudeCli,
  log: Logger,
  remedy: Remedy,
  options: { retriesByItself: boolean },
): Promise<vscode.Terminal> {
  if (!(await isDirectory(remedy.cwd))) {
    throw new SessionError('CWD_INVALID', vscode.l10n.t('The folder {0} no longer exists.', remedy.cwd), remedy.cwd);
  }

  const resolved = await cli.resolved();
  const args = remedyArgs(remedy);
  const banner = `\x1b[2m${renderCommand(resolved.found, args)}  (${remedy.cwd})\x1b[0m`;
  const hint = terminalHint(remedy, options.retriesByItself);
  const terminal = vscode.window.createTerminal({
    name: terminalName(remedy),
    shellPath: resolved.executable,
    shellArgs: [...resolved.prefixArgs, ...args],
    cwd: remedy.cwd,
    message: hint ? `${banner}\r\n${hint}` : banner,
  });
  terminal.show(false);
  log.info(`remedy ${remedy.kind}: ${renderCommand(resolved.found, args)} in ${remedy.cwd}`);
  return terminal;
}

/** Printed above the command's own output: what to do in this terminal, and what happens after. */
function terminalHint(remedy: Remedy, retriesByItself: boolean): string | undefined {
  if (remedy.kind !== 'trustFolder') {
    return undefined;
  }
  return retriesByItself
    ? vscode.l10n.t('Accept the trust prompt. The session opens by itself once the folder is trusted.')
    : vscode.l10n.t('Accept the trust prompt, then try again.');
}

function terminalName(remedy: Remedy): string {
  switch (remedy.kind) {
    case 'trustFolder':
      return vscode.l10n.t('Claude Code: {0}', path.basename(remedy.cwd) || remedy.cwd);
    case 'agentView':
      return vscode.l10n.t('Agents: {0}', path.basename(remedy.cwd) || remedy.cwd);
    case 'jobLogs':
      return vscode.l10n.t('Log: {0}', remedy.jobId);
  }
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}
