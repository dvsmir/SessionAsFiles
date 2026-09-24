/**
 * The status bar item (R-320, R-321): `$(sparkle) 3 · $(sync~spin) 2 · 1!` — tracked, running,
 * asking. Hidden when nothing is bound.
 *
 * It exists because a terminal tab cannot change its icon after creation (R-122), so "is anything
 * still running?" needs a place that is always on screen whichever tab is. The spinner is the weak
 * cue; the warning background, only when a session is asking, is the prominent one.
 */

import * as vscode from 'vscode';

import { config } from '../config';
import { present } from '../core/presentation';
import { countStates, sortByUrgency, statusBarModel } from '../core/summary';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import { stateLabel } from './decorations';

const TOOLTIP_ROWS = 5;

export class SessionStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly registry: SessionRegistry) {
    this.item = vscode.window.createStatusBarItem('sessionFiles.status', vscode.StatusBarAlignment.Left, 50);
    this.item.name = vscode.l10n.t('Session Files');
    this.item.command = 'sessionFiles.showSessions';
    this.disposables.push(this.item, registry.onDidChange(() => this.render()));
    this.render();
  }

  render(): void {
    if (!config.statusBarEnabled()) {
      this.item.hide();
      return;
    }
    const entries = this.registry.all();
    const stale = this.registry.status.staleSince !== undefined;
    const model = statusBarModel(
      countStates(entries.map((entry) => ({ state: entry.derived.state, seen: entry.seen }))),
      stale,
    );
    if (!model.text) {
      this.item.hide();
      return;
    }
    this.item.text = model.text;
    this.item.backgroundColor = model.prominent
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined;
    this.item.tooltip = this.tooltip(entries, stale);
    this.item.show();
  }

  private tooltip(entries: SessionEntry[], stale: boolean): vscode.MarkdownString {
    const bound = sortByUrgency(
      entries.filter((entry) => entry.id !== undefined),
      (entry) => entry.derived.state,
    );
    const markdown = new vscode.MarkdownString(undefined, true);
    markdown.appendMarkdown(`**${vscode.l10n.t('Sessions')}**\n\n`);
    for (const entry of bound.slice(0, TOOLTIP_ROWS)) {
      const detail = entry.detail ? ` · ${entry.detail}` : '';
      markdown.appendMarkdown(
        `$(${present(entry.derived.state).icon}) ${entry.label} — ${stateLabel(entry.derived.state)}${detail}\n\n`,
      );
    }
    if (bound.length > TOOLTIP_ROWS) {
      markdown.appendMarkdown(`${vscode.l10n.t('and {0} more', bound.length - TOOLTIP_ROWS)}\n\n`);
    }
    if (stale && this.registry.status.staleSince !== undefined) {
      markdown.appendMarkdown(
        `$(warning) ${vscode.l10n.t('status stale since {0}', new Date(this.registry.status.staleSince).toLocaleTimeString())}\n\n`,
      );
    }
    markdown.appendMarkdown(vscode.l10n.t('Click to pick a session'));
    return markdown;
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
