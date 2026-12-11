/**
 * User-facing messages. R-500: a notification carries a sentence and an action — never a stack trace,
 * never raw stderr. The detail goes to the output channel, which "Show log" opens.
 */

import * as vscode from 'vscode';

import { isCancellation, isSessionError } from '../errors';
import { OPEN_CLAUDE_IN_FOLDER_COMMAND } from '../flows/folderTrust';
import { describe, type Logger } from '../log';

export async function reportError(log: Logger, error: unknown, context?: string): Promise<void> {
  if (error instanceof vscode.CancellationError || isCancellation(error)) {
    return;
  }

  const prefix = context ? `${context}: ` : '';
  if (isSessionError(error)) {
    log.error(`${prefix}${error.code} ${error.message}`);
    if (error.detail) {
      log.error(`  detail: ${error.detail}`);
    }
  } else {
    log.error(`${prefix}unexpected failure`, error);
  }

  const message = isSessionError(error)
    ? error.message
    : vscode.l10n.t('Something went wrong: {0}', shortMessage(error));
  const showLog = vscode.l10n.t('Show log');

  // Claude Code's folder trust has a one-click remedy; offer it where the error is reported.
  const trustFolder = isSessionError(error) && error.code === 'FOLDER_NOT_TRUSTED' ? error.context.cwd : undefined;
  const openClaude = vscode.l10n.t('Open Claude Code in folder');
  const actions = trustFolder ? [openClaude, showLog] : [showLog];

  const choice = await vscode.window.showErrorMessage(message, ...actions);
  if (choice === showLog) {
    log.show();
  } else if (choice === openClaude && trustFolder) {
    await vscode.commands.executeCommand(OPEN_CLAUDE_IN_FOLDER_COMMAND, trustFolder);
  }
}

/** Long-running work gets a notification-area progress bar, never a blocking modal (R-503). */
export function withProgress<T>(
  title: string,
  task: (token: vscode.CancellationToken) => Promise<T>,
): Promise<T> {
  return Promise.resolve(
    vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title, cancellable: true },
      (_progress, token) => task(token),
    ),
  );
}

export async function confirmDestructive(
  message: string,
  confirmLabel: string,
  detail?: string,
): Promise<boolean> {
  const choice = await vscode.window.showWarningMessage(message, { modal: true, detail }, confirmLabel);
  return choice === confirmLabel;
}

function shortMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : describe(error);
  return text.split(/\r?\n/)[0]?.slice(0, 200) ?? '';
}
