/**
 * The signs on session files, their folders and their tabs (R-300…R-303, R-306, R-309, R-800…R-804).
 * One provider answers for all of them, so a tab never disagrees with its file.
 *
 * Deliberate choices:
 *  - Only a question colours the name (R-306). Every other state is a dot beside a name that looks as
 *    usual, because green and yellow names already mean something to version control.
 *  - Folder aggregation is computed here rather than left to `FileDecoration.propagate`, because the
 *    aggregate must be the *highest-priority* state among the sessions inside, not whichever child VS
 *    Code happens to bubble up first (R-301). A question inside colours
 *    the name of the folder too.
 *  - When polling fails, the last known badge stays and the tooltip says since when it is stale
 *    (R-502). Blanking the badges would read as "all sessions ended".
 */

import * as vscode from 'vscode';

import type { DerivedState } from '../core/derive';
import type { DecorationLevel } from '../core/presentation';
import { badgesFile, comparePriority, type DecorationStyle, PARKED_TOOLTIP, present, rollup } from '../core/presentation';
import { config } from '../config';
import { samePath } from '../core/rows';
import type { AttachmentManager } from '../attach/attachmentManager';
import type { Logger } from '../log';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import { onGitDecorations } from './gitDecorations';
import { TerminalTabs } from './terminalTabs';

const WINDOW_KEY = 'sessionFiles.window';

export class SessionDecorationProvider implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri[]>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly tabs: TerminalTabs;
  private registration: vscode.Disposable | undefined;

  readonly onDidChangeFileDecorations = this.emitter.event;

  constructor(
    log: Logger,
    private readonly registry: SessionRegistry,
    private readonly attachments: AttachmentManager,
    context: vscode.ExtensionContext,
  ) {
    // The id is new after every load of the window, and stays when only the extension host restarts.
    const newWindow = context.workspaceState.get(WINDOW_KEY) !== vscode.env.sessionId;
    void context.workspaceState.update(WINDOW_KEY, vscode.env.sessionId);
    this.tabs = new TerminalTabs(log, newWindow, () => this.register());
    this.disposables.push(
      this.tabs,
      registry.onDidChange((uris) => this.refresh(uris)),
      attachments.onDidChange(() => this.emitter.fire(this.tabs.uris)),
      this.tabs.onDidMatch((uris) => this.emitter.fire(uris)),
      onGitDecorations(log, () => this.register()),
    );
    this.register();
  }

  /** Registers, or registers again. The new one comes first, so that no badge goes away in between. */
  private register(): void {
    const previous = this.registration;
    this.tabs.registering();
    this.registration = vscode.window.registerFileDecorationProvider(this);
    previous?.dispose();
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (TerminalTabs.owns(uri)) {
      const terminal = this.tabs.resolve(uri);
      const attachment = terminal && this.attachments.attachmentForTerminal(terminal);
      // The tab says what the file says (R-309).
      return attachment && this.provideFileDecoration(attachment.fileUri);
    }
    const settings = config.decorations(uri);
    if (!settings.enabled) {
      return undefined;
    }
    if (uri.fsPath.toLowerCase().endsWith('.session')) {
      return this.decorateFile(uri, settings.level, settings.style);
    }
    if (!settings.propagateToFolders) {
      return undefined;
    }
    return this.decorateFolder(uri, settings.level, settings.style);
  }

  private decorateFile(
    uri: vscode.Uri,
    level: DecorationLevel,
    style: DecorationStyle,
  ): vscode.FileDecoration | undefined {
    const entry = this.registry.get(uri);
    if (!entry) {
      return undefined;
    }
    if (!badgesFile(entry.derived.state, level, entry.seen)) {
      // Either the state is quiet at this level, or it is news the user has already read (R-307).
      return undefined;
    }
    const presentation = present(entry.derived.state);
    return {
      badge: presentation.badge?.[style],
      color: presentation.color ? new vscode.ThemeColor(presentation.color) : undefined,
      tooltip: this.tooltip(entry),
      // Aggregation is explicit (see decorateFolder), so VS Code must not bubble this itself.
      propagate: false,
    };
  }

  private decorateFolder(
    uri: vscode.Uri,
    level: DecorationLevel,
    style: DecorationStyle,
  ): vscode.FileDecoration | undefined {
    const rolled = rollup(
      this.registry.inFolder(uri),
      (entry) => ({ state: entry.derived.state, seen: entry.seen }),
      level,
    );
    if (!rolled) {
      return undefined;
    }
    const visible = rolled.visible;
    const presentation = present(rolled.winner.derived.state);
    return {
      badge: presentation.badge?.[style],
      // On a folder with changed files VS Code shows git's dot in place of the badge, and the colour is
      // all that is left of a question inside (S-16).
      color: presentation.color ? new vscode.ThemeColor(presentation.color) : undefined,
      // `visible` is what the badge is about at this level — at `attention` the questions only, so
      // counting everything inside would overstate it.
      tooltip:
        level === 'attention'
          ? vscode.l10n.t('{0} session(s) waiting for input', visible.length)
          : vscode.l10n.t('{0} session(s): {1}', visible.length, this.summary(visible)),
      propagate: false,
    };
  }

  private summary(entries: SessionEntry[]): string {
    const counts = new Map<DerivedState, number>();
    for (const entry of entries) {
      counts.set(entry.derived.state, (counts.get(entry.derived.state) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => comparePriority(a[0], b[0]))
      .map(([state, count]) => `${count} ${stateLabel(state)}`)
      .join(', ');
  }

  private tooltip(entry: SessionEntry): string {
    const parts = [stateLabel(entry.derived.state)];
    if (entry.derived.parked) {
      parts.push(vscode.l10n.t('process parked — open to resume'));
    }
    if (entry.detail) {
      parts.push(entry.detail);
    }
    if (entry.id) {
      parts.push(vscode.l10n.t('job {0}', entry.id));
    }
    // R-140: a session whose file has moved keeps running where it started. That is a fact worth
    // showing, but not a problem — so it goes in the tooltip and never changes the badge.
    if (entry.row?.cwd && !samePath(entry.row.cwd, entry.cwd)) {
      parts.push(vscode.l10n.t('running in {0}', entry.row.cwd));
    }
    if (entry.problem) {
      parts.push(entry.problem);
    }
    const staleSince = this.registry.status.staleSince;
    if (staleSince !== undefined) {
      parts.push(vscode.l10n.t('status stale since {0}', new Date(staleSince).toLocaleTimeString()));
    }
    return parts.join(' · ');
  }

  /** Fire for the files, their folders, since folder badges are computed, and the tabs. */
  refresh(uris: readonly vscode.Uri[]): void {
    const affected = new Map<string, vscode.Uri>();
    for (const uri of uris) {
      affected.set(uri.toString(), uri);
      for (const ancestor of ancestorsOf(uri)) {
        affected.set(ancestor.toString(), ancestor);
      }
    }
    this.emitter.fire([...affected.values(), ...this.tabs.uris]);
  }

  dispose(): void {
    this.registration?.dispose();
    this.emitter.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

/** Localised words for a state. Kept out of `core/presentation` so that layer stays `vscode`-free. */
export function stateLabel(state: DerivedState): string {
  switch (state) {
    case 'working':
      return vscode.l10n.t('working');
    case 'needs-input':
      return vscode.l10n.t('needs input');
    case 'idle':
      return vscode.l10n.t('idle at prompt');
    case 'awaiting-first':
      return vscode.l10n.t('awaiting first prompt');
    case 'done':
      return vscode.l10n.t('done');
    case 'failed':
      return vscode.l10n.t('failed');
    case 'stopped':
      return vscode.l10n.t('stopped');
    case 'sandbox-stopped':
      return vscode.l10n.t('sandbox stopped, open to resume');
    case 'dangling':
      return vscode.l10n.t('job not found');
    case 'unbound':
      return vscode.l10n.t('not started');
    case 'unknown':
      return vscode.l10n.t('unrecognised state');
  }
}

/** The parked tooltip lives in core for the pure tests; the UI shows the localised twin. */
export const PARKED_TOOLTIP_EN = PARKED_TOOLTIP;

function ancestorsOf(uri: vscode.Uri): vscode.Uri[] {
  const out: vscode.Uri[] = [];
  const root = vscode.workspace.getWorkspaceFolder(uri)?.uri;
  let current = uri;
  for (let depth = 0; depth < 64; depth++) {
    const parent = vscode.Uri.joinPath(current, '..');
    if (parent.toString() === current.toString()) {
      break;
    }
    out.push(parent);
    if (root && parent.toString() === root.toString()) {
      break;
    }
    current = parent;
  }
  return out;
}
