/**
 * The sessions view (R-310…R-314): draws what `core/sessionTree` makes of the registry.
 *
 * It asks Claude Code for nothing itself. One listing per poll feeds it, and the line of detail comes from
 * the record Claude Code keeps of each job, read from disk only while the view is visible (R-803).
 */

import * as vscode from 'vscode';

import type { AttachmentManager } from '../attach/attachmentManager';
import { config } from '../config';
import { mapLimited } from '../core/limit';
import type { AgentRow } from '../core/rows';
import {
  ageOf,
  buildTree,
  contextWords,
  detailLine,
  groupSaysState,
  relativeFolder,
  treeColor,
  type GroupId,
  type TreeGroup,
  type TreeSession,
  type WorkspaceRoot,
} from '../core/sessionTree';
import { describe, type Logger } from '../log';
import type { SessionEntry, SessionRegistry } from '../model/registry';
import type { Tier2 } from '../model/tier2';
import { stateLabel } from './decorations';

export const SESSIONS_VIEW = 'sessionFiles.sessions';

export type GroupNode = { kind: 'group'; group: TreeGroup };
export type SessionNode = { kind: 'session'; session: TreeSession; uri?: vscode.Uri };
type Node = GroupNode | SessionNode;

/** Files read at the same time. */
const READS = 8;
/** One poll reports the changed files, the listing and the attachments separately. */
const COALESCE_MS = 50;

export function isSessionNode(arg: unknown): arg is SessionNode {
  return typeof arg === 'object' && arg !== null && (arg as Partial<SessionNode>).kind === 'session';
}

export class SessionTree implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly view: vscode.TreeView<Node>;
  private readonly changed = new vscode.EventEmitter<undefined>();
  private readonly shown = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  private groups: GroupNode[] = [];
  private children = new Map<GroupId, SessionNode[]>();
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
    private readonly tier2: Tier2,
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

  /** Draws again soon. A hidden view does no work: it is drawn when it is shown. */
  refresh(): void {
    if (!this.view.visible) {
      return;
    }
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
      const nodes = await this.nodes();
      const uris = new Map(nodes.map((node) => [node.session.key, node.uri]));
      const groups = buildTree(nodes.map((node) => node.session));
      this.groups = groups.map((group) => ({ kind: 'group', group }));
      this.children = new Map(
        groups.map((group) => [
          group.id,
          group.sessions.map((session) => ({ kind: 'session', session, uri: uris.get(session.key) })),
        ]),
      );
      this.view.message = this.message();
      // Drawing again without a change would close an open tooltip at every poll. The ages are part of
      // what is drawn.
      const drawn = JSON.stringify(groups.map((group) => [group, group.sessions.map(description)]));
      if (drawn !== this.drawn) {
        this.drawn = drawn;
        this.changed.fire(undefined);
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

  private message(): string | undefined {
    const { staleSince, lastPollAt } = this.registry.status;
    if (staleSince !== undefined) {
      return vscode.l10n.t('Status stale since {0}', new Date(staleSince).toLocaleTimeString());
    }
    return this.groups.length === 0 && lastPollAt !== undefined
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
    const { id, row, sandbox, problem } = entry;
    const detail =
      sandbox === undefined && row ? (await this.tier2.jobState(row.id))?.detail : (row?.detail ?? entry.detail);
    return {
      kind: 'session',
      uri: entry.uri,
      session: {
        key: entry.key,
        name: entry.label,
        state: entry.derived.state,
        startedAt: row?.startedAt,
        folder: await this.folder(row?.cwd ?? entry.cwd, roots),
        detail: detailLine(problem ?? detail),
        ref: id,
        file: true,
        attached: id !== undefined && this.attachments.attachmentForJob(id) !== undefined,
        other: false,
      },
    };
  }

  private async fromRow(row: AgentRow, roots: WorkspaceRoot[], other: boolean): Promise<SessionNode> {
    const { label, derived, detail } = await this.registry.describeOrphan(row);
    return {
      kind: 'session',
      session: {
        key: `job:${row.id}`,
        name: label,
        state: derived.state,
        startedAt: row.startedAt,
        folder: row.cwd === undefined ? undefined : await this.folder(row.cwd, roots),
        detail: detailLine(detail),
        ref: row.id,
        file: false,
        attached: false,
        other,
      },
    };
  }

  private async folder(cwd: string, roots: WorkspaceRoot[]): Promise<string | undefined> {
    return relativeFolder(roots, await this.registry.realPath(cwd));
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      return this.groups;
    }
    return node.kind === 'group' ? (this.children.get(node.group.id) ?? []) : [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    return node.kind === 'group' ? groupItem(node.group) : sessionItem(node);
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

function groupItem({ id, collapsed, sessions }: TreeGroup): vscode.TreeItem {
  const item = new vscode.TreeItem(
    groupLabel(id),
    collapsed ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.Expanded,
  );
  item.id = `group:${id}`;
  item.description = String(sessions.length);
  return item;
}

function sessionItem({ session, uri }: SessionNode): vscode.TreeItem {
  const { key, name, state, startedAt, folder, detail, ref, file } = session;
  const item = new vscode.TreeItem(name);
  item.id = key;
  item.description = description(session);
  // The same icon as on a tab, in the colour of the dot in the Explorer (R-311).
  item.iconPath = new vscode.ThemeIcon('comment-discussion', new vscode.ThemeColor(treeColor(state)));
  item.contextValue = contextWords(session);

  const facts = [
    stateLabel(state),
    file ? undefined : vscode.l10n.t('no session file'),
    startedAt === undefined ? undefined : vscode.l10n.t('started {0}', ageInWords(startedAt)),
    folder,
    detail,
  ].filter((part) => part !== undefined);
  item.tooltip = [name, ...facts, ...(ref === undefined ? [] : [vscode.l10n.t('job {0}', ref)])].join('\n');
  item.accessibilityInformation = { label: [name, ...facts].join(', ') };
  if (uri) {
    item.command = { command: 'sessionFiles.open', title: vscode.l10n.t('Open Session'), arguments: [uri] };
  }
  return item;
}

function description(session: TreeSession): string {
  const { state, file, startedAt, folder, detail } = session;
  return [
    groupSaysState(session) ? undefined : stateLabel(state),
    file ? undefined : vscode.l10n.t('no file'),
    startedAt === undefined ? undefined : shortAge(startedAt),
    folder,
    detail,
  ]
    .filter((part) => part !== undefined)
    .join(' · ');
}

function shortAge(startedAt: number): string {
  const { value, unit } = ageOf(startedAt, Date.now());
  switch (unit) {
    case 'minute':
      return value === 0 ? vscode.l10n.t('now') : vscode.l10n.t('{0} min', value);
    case 'hour':
      return vscode.l10n.t('{0} h', value);
    case 'day':
      return vscode.l10n.t('{0} d', value);
  }
}

function ageInWords(startedAt: number): string {
  const { value, unit } = ageOf(startedAt, Date.now());
  // "3 hours ago", "this minute", in the language of VS Code.
  return new Intl.RelativeTimeFormat(vscode.env.language, { numeric: 'auto' }).format(-value, unit);
}

function groupLabel(id: GroupId): string {
  switch (id) {
    case 'needs-input':
      return vscode.l10n.t('Needs input');
    case 'working':
      return vscode.l10n.t('Working');
    case 'idle':
      return vscode.l10n.t('Idle');
    case 'done':
      return vscode.l10n.t('Done');
    case 'failed':
      return vscode.l10n.t('Failed');
    case 'stopped':
      return vscode.l10n.t('Stopped');
    case 'dangling':
      return vscode.l10n.t('Not found');
    case 'unbound':
      return vscode.l10n.t('Never started');
    case 'other-projects':
      return vscode.l10n.t('Other projects');
  }
}
