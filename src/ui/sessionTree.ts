/**
 * The sessions view (R-310…R-315): draws what `core/sessionTree` makes of the registry.
 *
 * It asks Claude Code for nothing itself. One listing per poll feeds it, and the time and the detail of a
 * row come from the record Claude Code keeps of each job, read from disk only while the view is visible
 * (R-803). The number of sessions that need input is kept up to date also while it is not.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import type { AttachmentManager } from '../attach/attachmentManager';
import { config } from '../config';
import { mapLimited } from '../core/limit';
import { samePath, type AgentRow } from '../core/rows';
import {
  ageOf,
  contextWords,
  detailLine,
  relativeFolder,
  sortSessions,
  treeColor,
  treeIcon,
  viewTitle,
  type TreeSession,
  type WorkspaceRoot,
} from '../core/sessionTree';
import { describe, type Logger } from '../log';
import { READS, type SessionEntry, type SessionRegistry } from '../model/registry';
import { stateLabel } from './decorations';

export const SESSIONS_VIEW = 'sessionFiles.sessions';

export type SessionNode = { kind: 'session'; session: TreeSession; uri?: vscode.Uri };

/** One poll reports the changed files, the listing and the attachments separately. */
const COALESCE_MS = 50;

export function isSessionNode(arg: unknown): arg is SessionNode {
  return typeof arg === 'object' && arg !== null && (arg as Partial<SessionNode>).kind === 'session';
}

export class SessionTree implements vscode.TreeDataProvider<SessionNode>, vscode.Disposable {
  /** Also what the integration tests read: VS Code does not tell what it shows. */
  readonly view: vscode.TreeView<SessionNode>;
  private readonly changed = new vscode.EventEmitter<undefined>();
  private readonly shown = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  private rows: SessionNode[] = [];
  private drawn = '';
  private timer: NodeJS.Timeout | undefined;
  private building = false;
  private again = false;

  readonly onDidChangeTreeData = this.changed.event;
  /** The user opened the view, or came back to it. */
  readonly onDidShow = this.shown.event;

  constructor(
    private readonly log: Logger,
    private readonly registry: SessionRegistry,
    private readonly attachments: AttachmentManager,
  ) {
    this.view = vscode.window.createTreeView(SESSIONS_VIEW, { treeDataProvider: this });
    this.disposables.push(
      this.view,
      this.changed,
      this.shown,
      registry.onDidChange(() => this.refresh()),
      registry.onDidList(() => this.refresh()),
      attachments.onDidChange(() => this.refresh()),
      this.view.onDidChangeVisibility(({ visible }) => {
        if (visible) {
          this.refresh();
          this.shown.fire();
        }
      }),
    );
  }

  get visible(): boolean {
    return this.view.visible;
  }

  /** Draws again soon. While the view is hidden that is only the number of waiting sessions. */
  refresh(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.rebuild(), COALESCE_MS);
  }

  private async rebuild(): Promise<void> {
    if (this.building) {
      this.again = true;
      return;
    }
    this.building = true;
    try {
      this.showWaiting(await this.registry.waiting());
      if (this.view.visible) {
        await this.draw();
      }
    } catch (error) {
      this.log.warn(`sessions view: ${describe(error)}`);
    } finally {
      this.building = false;
      if (this.again) {
        this.again = false;
        this.refresh();
      }
    }
  }

  /** R-315. The title is visible while the view is collapsed, the badge also when the Explorer is hidden. */
  private showWaiting(waiting: number): void {
    this.view.title = viewTitle(vscode.l10n.t('Sessions'), waiting, config.decorations().style);
    const tooltip =
      waiting === 1
        ? vscode.l10n.t('1 session of this workspace needs input')
        : vscode.l10n.t('{0} sessions of this workspace need input', waiting);
    // Turning the view off would leave the badge on the Explorer.
    this.view.badge = waiting > 0 && config.treeEnabled() ? { value: waiting, tooltip } : undefined;
  }

  private async draw(): Promise<void> {
    const nodes = new Map((await this.nodes()).map((node) => [node.session.key, node]));
    const order = config.treeSortBy();
    const sessions = sortSessions([...nodes.values()].map((node) => node.session), order);
    this.rows = sessions.flatMap(({ key }) => nodes.get(key) ?? []);
    this.view.description = order === 'name' ? vscode.l10n.t('A–Z') : undefined;
    this.view.message = this.message();
    // Drawing again without a change would close an open tooltip at every poll. The ages are part of
    // what is drawn.
    const drawn = JSON.stringify([config.decorations().style, sessions.map((session) => [session, description(session)])]);
    if (drawn !== this.drawn) {
      this.drawn = drawn;
      this.changed.fire(undefined);
    }
  }

  private message(): string | undefined {
    const { staleSince, lastPollAt } = this.registry.status;
    if (staleSince !== undefined) {
      return vscode.l10n.t('Status stale since {0}', new Date(staleSince).toLocaleTimeString());
    }
    return this.rows.length === 0 && lastPollAt !== undefined
      ? vscode.l10n.t('No sessions in this workspace.')
      : undefined;
  }

  private async nodes(): Promise<SessionNode[]> {
    const roots: WorkspaceRoot[] = await Promise.all(
      (vscode.workspace.workspaceFolders ?? []).map(async (folder) => ({
        name: folder.name,
        path: await this.registry.realPath(folder.uri.fsPath),
      })),
    );
    const { inside, outside } = await this.registry.orphanRows();
    const others = config.treeShowOtherProjects() ? outside : [];
    return [
      ...(await mapLimited(this.registry.all(), READS, (entry) => this.fromEntry(entry, roots))),
      ...(await mapLimited(inside, READS, (row) => this.fromRow(row, roots, false))),
      ...(await mapLimited(others, READS, (row) => this.fromRow(row, roots, true))),
    ];
  }

  private async fromEntry(entry: SessionEntry, roots: WorkspaceRoot[]): Promise<SessionNode> {
    const { id, row, problem, facts, derived } = entry;
    const { detail, changedAt } = await this.registry.describeEntry(entry);
    const folder = path.dirname(entry.uri.fsPath);
    return {
      kind: 'session',
      uri: entry.uri,
      session: {
        key: entry.key,
        name: entry.label,
        state: derived.state,
        changedAt,
        folder: await this.folder(folder, roots),
        worksIn: row?.cwd !== undefined && !(await this.sameFolder(row.cwd, folder)) ? row.cwd : undefined,
        detail: detailLine(problem ?? (derived.state === 'needs-input' ? (facts.needs ?? detail) : detail)),
        ref: id,
        file: true,
        attached: id !== undefined && this.attachments.attachmentForJob(id) !== undefined,
        other: false,
      },
    };
  }

  private async fromRow(row: AgentRow, roots: WorkspaceRoot[], other: boolean): Promise<SessionNode> {
    const { label, derived, facts, detail, changedAt } = await this.registry.describeOrphan(row);
    return {
      kind: 'session',
      session: {
        key: `job:${row.id}`,
        name: label,
        state: derived.state,
        changedAt,
        folder: row.cwd === undefined ? undefined : await this.folder(row.cwd, roots),
        detail: detailLine(derived.state === 'needs-input' ? (facts.needs ?? detail) : detail),
        ref: row.id,
        file: false,
        attached: false,
        other,
      },
    };
  }

  private async sameFolder(a: string, b: string): Promise<boolean> {
    return samePath(await this.registry.realPath(a), await this.registry.realPath(b));
  }

  private async folder(cwd: string, roots: WorkspaceRoot[]): Promise<string | undefined> {
    return relativeFolder(roots, await this.registry.realPath(cwd));
  }

  getChildren(node?: SessionNode): SessionNode[] {
    return node ? [] : this.rows;
  }

  getTreeItem({ session, uri }: SessionNode): vscode.TreeItem {
    const { key, name, state, changedAt, folder, worksIn, detail, ref, file } = session;
    const item = new vscode.TreeItem(name);
    item.id = key;
    item.description = description(session);
    const icon = treeIcon(state, config.decorations().style);
    item.iconPath = new vscode.ThemeIcon(icon, new vscode.ThemeColor(treeColor(state)));
    item.contextValue = contextWords(session);

    const facts = [
      stateLabel(state),
      detail,
      file ? undefined : vscode.l10n.t('no session file'),
      folder,
      changedAt === undefined ? undefined : vscode.l10n.t('changed {0}', ageInWords(changedAt)),
      worksIn === undefined ? undefined : vscode.l10n.t('works in {0}', worksIn),
    ].filter((part) => part !== undefined);
    item.tooltip = [name, ...facts, ...(ref === undefined ? [] : [vscode.l10n.t('job {0}', ref)])].join('\n');
    item.accessibilityInformation = { label: [name, ...facts].join(', ') };
    if (uri) {
      item.command = { command: 'sessionFiles.open', title: vscode.l10n.t('Open Session'), arguments: [uri] };
    }
    return item;
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

/** All there is room for: where, and since when (R-311). */
function description({ folder, changedAt }: TreeSession): string {
  return [folder, changedAt === undefined ? undefined : shortAge(changedAt)]
    .filter((part) => part !== undefined)
    .join(' · ');
}

function shortAge(time: number): string {
  const { value, unit } = ageOf(time, Date.now());
  switch (unit) {
    case 'minute':
      return value === 0 ? vscode.l10n.t('now') : vscode.l10n.t('{0} min', value);
    case 'hour':
      return vscode.l10n.t('{0} h', value);
    case 'day':
      return vscode.l10n.t('{0} d', value);
  }
}

function ageInWords(time: number): string {
  const { value, unit } = ageOf(time, Date.now());
  // "3 hours ago", "this minute", in the language of VS Code.
  return new Intl.RelativeTimeFormat(vscode.env.language, { numeric: 'auto' }).format(-value, unit);
}
