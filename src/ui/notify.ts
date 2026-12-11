/**
 * User-facing messages. R-500: a notification carries a sentence and an action — never a stack trace,
 * never raw stderr. The detail goes to the output channel, which "Show log" opens.
 */

import * as vscode from 'vscode';

import { isCancellation, isSessionError } from '../errors';
import { remedyTitle, RUN_REMEDY_COMMAND } from '../flows/remedy';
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

  // An error that knows its fix offers to run it, ahead of the log (R-504).
  const remedy = isSessionError(error) ? error.context.remedy : undefined;
  const runRemedy = remedy ? remedyTitle(remedy) : undefined;
  const actions = runRemedy ? [runRemedy, showLog] : [showLog];

  const choice = await vscode.window.showErrorMessage(message, ...actions);
  if (choice === showLog) {
    log.show();
  } else if (remedy && choice === runRemedy) {
    await vscode.commands.executeCommand(RUN_REMEDY_COMMAND, remedy);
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
