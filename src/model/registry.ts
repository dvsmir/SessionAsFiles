/**
 * The model: every `.session` file the window knows about, its binding, and its derived state.
 *
 * The registry owns *no* rendering and *no* I/O policy — it holds facts and calls the pure `derive()`
 * (R-304). That split is what makes the state machine testable without an extension host, and it is
 * also why a poll failure freezes rather than falsifies: nothing here invents a state when the
 * authority is unavailable (R-502).
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

import {
  awaitsFirstPrompt,
  derive,
  deriveSandboxed,
  type Derived,
  type Facts,
  type SandboxStatus,
} from '../core/derive';
import { findRowById, isPathInside, rowsWithoutFile, samePath, type AgentRow } from '../core/rows';
import { lastChange, type JobTimes, type Observed } from '../core/lastChange';
import { mapLimited } from '../core/limit';
import { displayNameFromFile } from '../core/names';
import { splitRef } from '../core/sandbox';
import { countWaiting } from '../core/sessionTree';
import type { ParsedSessionFile } from '../core/sessionFile';
import type { Logger } from '../log';
import type { SessionFileStore } from '../store/sessionFileStore';
import { resolveCwd } from './cwd';
import type { Tier2 } from './tier2';

export type SessionEntry = {
  uri: vscode.Uri;
  key: string;
  /** File name without `.session` — the authoritative display name everywhere (R-112). */
  label: string;
  parsed: ParsedSessionFile;
  /** Bound session: a job id, canonical or short form as found in the file, after `<sandbox>/` if in one. */
  id?: string;
  /** The Docker sandbox the session is in, or will start in. Undefined for the host (R-650). */
  sandbox?: string;
  /** What the last poll said about that sandbox. */
  sandboxStatus?: SandboxStatus;
  row?: AgentRow;
  derived: Derived;
  facts: Facts;
  /**
   * R-307: the user has looked at this session *in its current derived state* — its terminal was the
   * active one, or they peeked at its logs. An extension-side fact like `facts.everPrompted`: it
   * resets whenever the state changes, so an ending or a question is news exactly once.
   */
  seen: boolean;
  /** Dispatch/attach working directory for this file, by the configured strategy. */
  cwd: string;
  /** Tier 2 progress text for the tooltip only (R-711). Never affects the badge. */
  detail?: string;
  /** Set when the first line is neither empty nor an id (R-212). */
  problem?: string;
};

/**
 * A session as the actions need it that work without a file (R-313). Every {@link SessionEntry} is one.
 */
export type SessionTarget = Pick<SessionEntry, 'id' | 'label' | 'derived' | 'facts' | 'row' | 'sandbox' | 'detail'> & {
  uri?: vscode.Uri;
};

/** One poll's findings. `host` is absent when the host listing failed: its rows then stay as they were. */
export type Listing = {
  host?: AgentRow[];
  sandboxed: AgentRow[];
  sandboxes: ReadonlyMap<string, SandboxStatus>;
};

export type RegistryStatus = {
  /** Last successful listing, epoch ms. Undefined before the first poll. */
  lastPollAt?: number;
  /** Set while polling is failing: decorations freeze and say "stale since …" (R-502). */
  staleSince?: number;
  lastError?: string;
};

/** Files read at the same time. */
export const READS = 8;

const EXCLUDE = '**/{node_modules,.git,out,dist}/**';

export class SessionRegistry implements vscode.Disposable {
  private readonly entriesByKey = new Map<string, SessionEntry>();
  private hostRows: AgentRow[] = [];
  private rows: AgentRow[] = [];
  private sandboxes: ReadonlyMap<string, SandboxStatus> = new Map();
  private readonly reportedDuplicates = new Set<string>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri[]>();
  private readonly listed = new vscode.EventEmitter<void>();
  private readonly realPaths = new Map<string, string>();
  /** The last states of listed sessions, by reference, for changes that Claude Code does not record. */
  private readonly states = new Map<string, { state: Derived['state']; observed?: Observed }>();
  private readonly disposables: vscode.Disposable[] = [];

  readonly onDidChange = this.changed.event;
  /** Fires after every poll, also when no file changed: sessions without a file may have. */
  readonly onDidList = this.listed.event;
  status: RegistryStatus = {};

  constructor(
    private readonly log: Logger,
    private readonly store: SessionFileStore,
    private readonly tier2: Tier2,
  ) {}

  async start(): Promise<void> {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.session');
    this.disposables.push(
      watcher,
      watcher.onDidCreate((uri) => void this.refresh(uri)),
      watcher.onDidChange((uri) => void this.refresh(uri)),
      watcher.onDidDelete((uri) => this.forget(uri)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.discover()),
      // A save through the text editor is the user editing the binding by hand (R-143).
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (doc.uri.fsPath.toLowerCase().endsWith('.session')) {
          void this.refresh(doc.uri);
        }
      }),
    );
    await this.discover();
  }

  async discover(): Promise<void> {
    const found = await vscode.workspace.findFiles('**/*.session', EXCLUDE);
    const seen = new Set<string>();
    for (const uri of found) {
      seen.add(uri.toString());
      await this.refresh(uri, { silent: true });
    }
    // Keep files that are open but outside the workspace (a single opened file has no folder).
    for (const key of [...this.entriesByKey.keys()]) {
      const entry = this.entriesByKey.get(key);
      if (!seen.has(key) && entry && !this.isOpen(entry.uri) && !(await this.store.exists(entry.uri))) {
        this.entriesByKey.delete(key);
      }
    }
    this.log.debug(`registry: ${this.entriesByKey.size} session file(s)`);
    this.fire([...this.entriesByKey.values()].map((e) => e.uri));
  }

  private isOpen(uri: vscode.Uri): boolean {
    const key = uri.toString();
    return vscode.workspace.textDocuments.some((doc) => doc.uri.toString() === key);
  }

  /** Re-read one file and re-derive it. Also the entry point for files outside the workspace. */
  async refresh(uri: vscode.Uri, options: { silent?: boolean } = {}): Promise<SessionEntry | undefined> {
    if (!uri.fsPath.toLowerCase().endsWith('.session')) {
      return undefined;
    }
    if (!(await this.store.exists(uri))) {
      this.forget(uri);
      return undefined;
    }

    const parsed = await this.store.read(uri);
    const key = uri.toString();
    const existing = this.entriesByKey.get(key);
    const entry: SessionEntry = {
      uri,
      key,
      label: displayNameFromFile(path.basename(uri.fsPath)),
      parsed,
      id: parsed.kind === 'bound' ? parsed.id : undefined,
      sandbox:
        parsed.kind === 'bound' ? splitRef(parsed.id).sandbox : parsed.kind === 'unbound' ? parsed.sandbox : undefined,
      row: undefined,
      derived: { state: 'unbound', parked: false, tier1Evidence: false },
      facts: existing?.facts ?? { hasTranscript: false, everPrompted: false },
      seen: false,
      cwd: existing?.cwd ?? path.dirname(uri.fsPath),
      problem: parsed.kind === 'unparseable' ? parsed.reason : undefined,
    };
    entry.cwd = await resolveCwd(uri);
    this.entriesByKey.set(key, entry);

    this.recompute(entry);
    await this.enrich(entry);
    // Re-reading the file is not a state change; the user's "seen" survives it unless the state moved.
    entry.seen = existing !== undefined && existing.derived.state === entry.derived.state && existing.seen;
    this.warnAboutDuplicates(entry);
    if (!options.silent) {
      this.fire([uri]);
    }
    return entry;
  }

  forget(uri: vscode.Uri): void {
    if (this.entriesByKey.delete(uri.toString())) {
      this.fire([uri]);
    }
  }

  /** New listing from the poller. The only place `rows` changes. */
  async applyListing(listing: Listing, at = Date.now()): Promise<void> {
    if (listing.host) {
      this.hostRows = listing.host;
      this.status = { lastPollAt: at };
    }
    this.rows = [...this.hostRows, ...listing.sandboxed];
    this.sandboxes = listing.sandboxes;
    const touched: vscode.Uri[] = [];
    for (const entry of this.entriesByKey.values()) {
      const before = signature(entry);
      const stateBefore = entry.derived.state;
      this.recompute(entry);
      await this.enrich(entry);
      if (entry.derived.state !== stateBefore) {
        // R-307: a new state is news the user has not looked at yet.
        entry.seen = false;
      }
      if (signature(entry) !== before) {
        touched.push(entry.uri);
      }
      if (entry.row) {
        this.observe(entry.row.id, entry.derived.state, at);
      }
    }
    if (touched.length > 0) {
      this.fire(touched);
    }
    this.listed.fire();
  }

  /**
   * R-307: the user has looked at this session — its terminal became the active one, or they peeked
   * at its logs. Consumers that render news (badges, the status bar background) go quiet for it until
   * the state changes again. Fires only when something actually changed.
   */
  markSeen(uri: vscode.Uri): void {
    const entry = this.entriesByKey.get(uri.toString());
    if (entry && !entry.seen) {
      entry.seen = true;
      this.fire([uri]);
    }
  }

  /** R-502: freeze the last known presentation and remember when it went stale. */
  markPollFailure(error: string, at = Date.now()): void {
    this.status = { ...this.status, staleSince: this.status.staleSince ?? at, lastError: error };
    this.fire([...this.entriesByKey.values()].map((e) => e.uri));
    this.listed.fire();
  }

  private recompute(entry: SessionEntry): void {
    entry.row = entry.id ? findRowById(this.rows, entry.id) : undefined;
    entry.sandboxStatus = entry.sandbox === undefined ? undefined : this.sandboxes.get(entry.sandbox);
    this.recomputeQuietly(entry);

    if (entry.derived.tier1Evidence) {
      // R-305 left this case undetermined for want of a real observation; record the first one.
      this.log.debug(
        `tier-1 needs-input evidence on ${entry.id}: status=${entry.row?.status} waitingFor=${entry.row?.waitingFor}`,
      );
    }
  }

  /** Tier 2 enrichment, bounded: only for rows that can actually change because of it. */
  private async enrich(entry: SessionEntry): Promise<void> {
    if (!entry.id || !entry.row) {
      return;
    }
    if (entry.sandbox !== undefined) {
      // Its files are not on this machine; the row brought what they say. The CLI's own words are the
      // only sign of a session that was never prompted.
      const { state, needs, turnEnded, detail } = entry.row;
      entry.facts = { ...entry.facts, needs, turnEnded, hasTranscript: !awaitsFirstPrompt(needs) };
      entry.detail = state === 'blocked' ? detail : undefined;
      this.recomputeQuietly(entry);
      return;
    }
    const cwd = entry.row.cwd ?? entry.cwd;
    if (!entry.facts.hasTranscript) {
      entry.facts = {
        ...entry.facts,
        hasTranscript: await this.tier2.hasTranscript(cwd, entry.row.sessionId),
      };
    }
    if (entry.row.state === 'blocked') {
      const state = await this.tier2.jobState(entry.row.id);
      entry.facts = { ...entry.facts, needs: state?.needs, turnEnded: state?.turnEnded };
      entry.detail = state?.detail;
    } else {
      entry.detail = undefined;
    }
    this.recomputeQuietly(entry);
  }

  private recomputeQuietly(entry: SessionEntry): void {
    if (entry.parsed.kind === 'unparseable') {
      entry.derived = { state: 'unknown', parked: false, tier1Evidence: false };
    } else if (entry.sandbox !== undefined && entry.id) {
      entry.derived = deriveSandboxed(entry.row, entry.facts, entry.sandboxStatus);
    } else {
      entry.derived = derive(entry.row, entry.facts, Boolean(entry.id));
    }
  }

  /** R-163. Two files bound to one job is legal and confusing; say so once, do not "fix" it. */
  private warnAboutDuplicates(entry: SessionEntry): void {
    if (!entry.id) {
      return;
    }
    const others = [...this.entriesByKey.values()].filter((e) => e.id === entry.id && e.key !== entry.key);
    if (others.length === 0 || this.reportedDuplicates.has(entry.id)) {
      return;
    }
    this.reportedDuplicates.add(entry.id);
    this.log.warn(
      `job ${entry.id} is referenced by ${others.length + 1} files: ` +
        [entry, ...others].map((e) => vscode.workspace.asRelativePath(e.uri)).join(', '),
    );
  }

  get(uri: vscode.Uri): SessionEntry | undefined {
    return this.entriesByKey.get(uri.toString());
  }

  all(): SessionEntry[] {
    return [...this.entriesByKey.values()];
  }

  byJobId(id: string): SessionEntry | undefined {
    return this.all().find((entry) => entry.id === id);
  }

  currentRows(): readonly AgentRow[] {
    return this.rows;
  }

  /** Entries inside a folder, for the folder-level decoration aggregate (R-301). */
  inFolder(folder: vscode.Uri): SessionEntry[] {
    return this.all().filter((entry) => isPathInside(folder.fsPath, entry.uri.fsPath));
  }

  /**
   * R-312, R-314: background sessions that no `.session` file names, in this workspace and in other
   * projects. Offered for import, never adopted silently.
   */
  async orphanRows(): Promise<{ inside: AgentRow[]; outside: AgentRow[] }> {
    const roots = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
    const rows = this.rows;
    await Promise.all([...roots, ...rows.flatMap((row) => row.cwd ?? [])].map((folder) => this.realPath(folder)));
    return rowsWithoutFile(
      rows,
      this.all().flatMap((entry) => entry.id ?? []),
      roots,
      (folder) => this.realPaths.get(folder) ?? folder,
    );
  }

  /** The real path of a folder, remembered. A folder that is gone keeps the path it had. */
  async realPath(folder: string): Promise<string> {
    let real = this.realPaths.get(folder);
    if (real === undefined) {
      real = await fs.realpath(folder).catch(() => folder);
      this.realPaths.set(folder, real);
    }
    return real;
  }

  /** A session without a file, with the state its row and Claude Code's record of the job give (R-304). */
  async describeOrphan(row: AgentRow): Promise<SessionTarget & { changedAt?: number }> {
    const { sandbox } = splitRef(row.id);
    const { record, times } = await this.recordOf(row);
    // The CLI's own words are the only sign of a session that was never prompted.
    const facts: Facts = {
      hasTranscript: !awaitsFirstPrompt(record?.needs),
      everPrompted: false,
      needs: record?.needs,
      turnEnded: record?.turnEnded,
    };
    const derived =
      sandbox === undefined ? derive(row, facts, true) : deriveSandboxed(row, facts, this.sandboxes.get(sandbox));
    this.observe(row.id, derived.state, Date.now());
    return {
      id: row.id,
      label: row.name ?? row.id,
      row,
      sandbox,
      facts,
      detail: record?.detail,
      derived,
      changedAt: this.changedAt(row, derived.state, times),
    };
  }

  /** What a row of the Sessions view shows beyond the entry itself (R-311). Reads files, starts nothing. */
  async describeEntry(entry: SessionEntry): Promise<{ detail?: string; changedAt?: number }> {
    if (!entry.row) {
      return { detail: entry.detail };
    }
    const { record, times } = await this.recordOf(entry.row);
    return { detail: record?.detail, changedAt: this.changedAt(entry.row, entry.derived.state, times) };
  }

  /** From Claude Code's files, or from the row of a session whose files are in a sandbox. */
  private async recordOf(
    row: AgentRow,
  ): Promise<{ record?: { needs?: string; turnEnded?: boolean; detail?: string }; times: JobTimes }> {
    return splitRef(row.id).sandbox === undefined
      ? this.tier2.jobRecord(row.id)
      : { record: row, times: row.times ?? {} };
  }

  private observe(ref: string, state: Derived['state'], at: number): void {
    const before = this.states.get(ref);
    if (before?.state !== state) {
      this.states.set(ref, { state, observed: before && { from: before.state, at } });
    }
  }

  private changedAt(row: AgentRow, state: Derived['state'], times: JobTimes): number | undefined {
    return lastChange({
      state,
      waiting: row.status === 'waiting',
      times,
      observed: this.states.get(row.id)?.observed,
      startedAt: row.startedAt,
    });
  }

  /**
   * R-315: how many sessions of this workspace need input. Of those without a file only the blocked ones
   * can, so only their records are read.
   */
  async waiting(): Promise<number> {
    const { inside } = await this.orphanRows();
    const blocked = inside.filter((row) => row.state === 'blocked');
    const orphans = await mapLimited(blocked, READS, (row) => this.describeOrphan(row));
    return countWaiting([
      ...this.all().map((entry) => ({ ref: entry.row?.id ?? entry.id, state: entry.derived.state })),
      ...orphans.map((orphan) => ({ ref: orphan.id, state: orphan.derived.state })),
    ]);
  }

  /** Rows in the same cwd with the same name — used by dangling recovery to offer a rebind (R-150). */
  candidatesFor(entry: SessionEntry): AgentRow[] {
    return this.rows.filter(
      (row) =>
        splitRef(row.id).sandbox === entry.sandbox && samePath(row.cwd, entry.cwd) && row.name === entry.label,
    );
  }

  private fire(uris: vscode.Uri[]): void {
    if (uris.length > 0) {
      this.changed.fire(uris);
    }
  }

  dispose(): void {
    this.changed.dispose();
    this.listed.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

function signature(entry: SessionEntry): string {
  // Deliberately excludes `startedAt`: it mutates once shortly after a row appears (+1289 ms
  // observed), so diffing on it would repaint every session a second after dispatch for no reason.
  return [
    entry.id ?? '',
    entry.row ? 'row' : 'norow',
    entry.derived.state,
    entry.derived.parked ? 'parked' : '',
    entry.derived.evidence ?? '',
    entry.seen ? 'seen' : '',
    entry.detail ?? '',
  ].join('|');
}
