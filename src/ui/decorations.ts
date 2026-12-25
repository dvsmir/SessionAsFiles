/**
 * Explorer badges (R-300…R-303, R-306, R-800…R-804). The Explorer is the whole point of the feature:
 * it is where a session file is *seen*, so the badge is the product's status bar.
 *
 * Three deliberate choices:
 *  - Two volumes (R-306). A session that wants you — a question, or an ending — gets a coloured badge
 *    the eye lands on. A session that is merely working gets a weak one: a small dot in the ordinary
 *    label colour, enough to see that it is still going, not enough to watch. Nothing else is badged
 *    unless the user asks for the whole vocabulary.
 *  - Folder aggregation is computed here rather than left to `FileDecoration.propagate`, because the
 *    aggregate must be the *highest-priority* state among the sessions inside, not whichever child VS
 *    Code happens to bubble up first (R-301). A collapsed folder therefore shows the most urgent thing
 *    inside it, in the same two volumes.
 *  - When polling fails, the last known badge stays and the tooltip says since when it is stale
 *    (R-502). Blanking the badges would read as "all sessions ended".
 */

import * as vscode from 'vscode';

import type { DerivedState } from '../core/derive';
import type { DecorationLevel } from '../core/presentation';
import { badgesFile, comparePriority, PARKED_TOOLTIP, presentDerived, rollup } from '../core/presentation';
import { config } from '../config';
import { samePath } from '../core/rows';
import type { SessionEntry, SessionRegistry } from '../model/registry';

export class SessionDecorationProvider implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri[]>();
  private readonly disposables: vscode.Disposable[] = [];

  readonly onDidChangeFileDecorations = this.emitter.event;

  constructor(private readonly registry: SessionRegistry) {
    this.disposables.push(
      vscode.window.registerFileDecorationProvider(this),
      registry.onDidChange((uris) => this.refresh(uris)),
    );
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    const settings = config.decorations(uri);
    if (!settings.enabled) {
      return undefined;
    }
    if (uri.fsPath.toLowerCase().endsWith('.session')) {
      return this.decorateFile(uri, settings.level);
    }
    if (!settings.propagateToFolders) {
      return undefined;
    }
    return this.decorateFolder(uri, settings.level);
  }

  private decorateFile(uri: vscode.Uri, level: DecorationLevel): vscode.FileDecoration | undefined {
    const entry = this.registry.get(uri);
    if (!entry) {
      return undefined;
    }
    if (!badgesFile(entry.derived.state, level, entry.seen)) {
      // Either the state is quiet at this level, or it is news the user has already read (R-307).
      return undefined;
    }
    const presentation = presentDerived(entry.derived);
    if (!presentation.badge) {
      return undefined;
    }
    return {
      badge: presentation.badge,
      color: presentation.color ? new vscode.ThemeColor(presentation.color) : undefined,
      tooltip: this.tooltip(entry),
      // Aggregation is explicit (see decorateFolder), so VS Code must not bubble this itself.
      propagate: false,
    };
  }

  private decorateFolder(uri: vscode.Uri, level: DecorationLevel): vscode.FileDecoration | undefined {
    const rolled = rollup(
      this.registry.inFolder(uri),
      (entry) => ({ state: entry.derived.state, seen: entry.seen }),
      level,
    );
    if (!rolled) {
      return undefined;
    }
    const visible = rolled.visible;
    const presentation = presentDerived(rolled.winner.derived);
    if (!presentation.badge) {
      return undefined;
    }
    return {
      badge: presentation.badge,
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

  /** Fire for the files *and* their ancestor folders, since folder badges are computed, not derived. */
  refresh(uris: readonly vscode.Uri[]): void {
    const affected = new Map<string, vscode.Uri>();
    for (const uri of uris) {
      affected.set(uri.toString(), uri);
      for (const ancestor of ancestorsOf(uri)) {
        affected.set(ancestor.toString(), ancestor);
      }
    }
    this.emitter.fire([...affected.values()]);
  }

  dispose(): void {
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
