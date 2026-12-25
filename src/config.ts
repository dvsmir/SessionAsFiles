/**
 * Typed access to the `sessionFiles.*` settings (openspec/specs/commands-and-settings). Resource-scoped settings are read against
 * the file being acted on, so a multi-root workspace can hold one folder's policy and not another's.
 */

import * as vscode from 'vscode';

import { TUI_MODES, type DispatchDefaults, type TuiMode } from './core/argv';
import { DECORATION_LEVELS, DECORATION_STYLES, type DecorationLevel, type DecorationStyle } from './core/presentation';
import { SESSION_ORDERS, type SessionOrder } from './core/sessionTree';
import { NOTIFICATION_LEVELS, type NotificationLevel } from './core/transitions';
import type { LogLevel } from './log';

export type CwdStrategy = 'fileFolder' | 'workspaceRoot' | 'gitRoot';
export type OpenAction = 'createAndAttach' | 'peek';
export type AskAlwaysNever = 'ask' | 'always' | 'never';
export type StopOnDelete = 'ask' | 'stop' | 'keep';

/** R-411: below this the extension is a load generator, not a status view (430 ms per poll). */
export const MIN_POLL_INTERVAL_MS = 2000;

function scoped(resource?: vscode.Uri): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('sessionFiles', resource ?? null);
}

function tuiMode(resource?: vscode.Uri): TuiMode {
  return str(scoped(resource), 'terminal.tui', TUI_MODES, 'fullscreen');
}

function str<T extends string>(
  config: vscode.WorkspaceConfiguration,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const value = config.get<string>(key);
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export const config = {
  executablePath(): string | undefined {
    const value = scoped().get<string>('executablePath')?.trim();
    return value ? value : undefined;
  },

  sandboxExecutablePath(): string | undefined {
    const value = scoped().get<string>('sandboxExecutablePath')?.trim();
    return value ? value : undefined;
  },

  cwdStrategy(resource?: vscode.Uri): CwdStrategy {
    return str(scoped(resource), 'cwdStrategy', ['fileFolder', 'workspaceRoot', 'gitRoot'], 'fileFolder');
  },

  allowOutsideWorkspace(resource?: vscode.Uri): boolean {
    return scoped(resource).get<boolean>('allowOutsideWorkspace') ?? false;
  },

  openAction(resource?: vscode.Uri): OpenAction {
    return str(scoped(resource), 'openAction', ['createAndAttach', 'peek'], 'createAndAttach');
  },

  /** Nulls are meaningful: "use the CLI's own default", which is not the same as any literal value. */
  defaults(resource?: vscode.Uri): DispatchDefaults {
    const raw = scoped(resource).get<Record<string, unknown>>('defaults') ?? {};
    const text = (key: string): string | null => {
      const value = raw[key];
      return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
    };
    const addDirs = Array.isArray(raw.addDirs)
      ? raw.addDirs.filter((d): d is string => typeof d === 'string' && d.trim() !== '')
      : [];
    return {
      model: text('model'),
      effort: text('effort'),
      permissionMode: text('permissionMode'),
      agent: text('agent'),
      addDirs,
      // Lives under `terminal.*` because it is a rendering choice, but it is a *dispatch* flag: the
      // renderer belongs to the worker, and the attach client only relays its bytes (R-125).
      tui: tuiMode(resource),
    };
  },

  tui: tuiMode,

  decorations(resource?: vscode.Uri): {
    enabled: boolean;
    level: DecorationLevel;
    style: DecorationStyle;
    propagateToFolders: boolean;
  } {
    const c = scoped(resource);
    return {
      enabled: c.get<boolean>('decorations.enabled') ?? true,
      level: str(c, 'decorations.level', DECORATION_LEVELS, 'progress'),
      style: str(c, 'decorations.style', DECORATION_STYLES, 'dots'),
      propagateToFolders: c.get<boolean>('decorations.propagateToFolders') ?? true,
    };
  },

  /** R-331: which transitions get a toast. `needsInput` is the default — a question, nothing else. */
  notifications(resource?: vscode.Uri): NotificationLevel {
    return str(scoped(resource), 'notifications', NOTIFICATION_LEVELS, 'needsInput');
  },

  treeEnabled(): boolean {
    return scoped().get<boolean>('tree.enabled') ?? true;
  },

  treeSortBy(): SessionOrder {
    return str(scoped(), 'tree.sortBy', SESSION_ORDERS, 'recent');
  },

  /** Changes it where it is set, which is for the user unless the workspace has its own. */
  async setTreeSortBy(order: SessionOrder): Promise<void> {
    const own = scoped().inspect('tree.sortBy')?.workspaceValue !== undefined;
    await scoped().update(
      'tree.sortBy',
      order,
      own ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global,
    );
  },

  treeShowOtherProjects(): boolean {
    return scoped().get<boolean>('tree.showOtherProjects') ?? false;
  },

  statusBarEnabled(): boolean {
    return scoped().get<boolean>('statusBar.enabled') ?? true;
  },

  poll(): { activeIntervalMs: number; idleIntervalMs: number; useInternalFastPath: boolean } {
    const c = scoped();
    const clamp = (value: number | undefined, fallback: number): number =>
      Math.max(MIN_POLL_INTERVAL_MS, typeof value === 'number' && value > 0 ? value : fallback);
    return {
      activeIntervalMs: clamp(c.get<number>('poll.activeIntervalMs'), 4000),
      idleIntervalMs: clamp(c.get<number>('poll.idleIntervalMs'), 15000),
      useInternalFastPath: c.get<boolean>('poll.useInternalFastPath') ?? true,
    };
  },

  gracefulDetach(): boolean {
    return scoped().get<boolean>('terminal.gracefulDetach') ?? true;
  },

  stopOnDelete(resource?: vscode.Uri): StopOnDelete {
    return str(scoped(resource), 'stopOnDelete', ['ask', 'stop', 'keep'], 'ask');
  },

  gitExclude(resource?: vscode.Uri): AskAlwaysNever {
    return str(scoped(resource), 'gitExclude', ['ask', 'always', 'never'], 'always');
  },

  logLevel(): LogLevel {
    return str(scoped(), 'logLevel', ['error', 'warn', 'info', 'debug', 'trace'], 'info');
  },

  /**
   * Not ours: adoption after a window reload is only possible when VS Code itself persists terminals
   * (R-134b, V-6). Read at adoption time — the user can toggle it between sessions.
   */
  persistentSessionsEnabled(): boolean {
    return vscode.workspace
      .getConfiguration('terminal.integrated')
      .get<boolean>('enablePersistentSessions') ?? true;
  },

  /**
   * The user's own terminal environment (R-700). A `claude` that only exists on the PATH the
   * terminal builds is still the `claude` the user means.
   */
  terminalEnv(): Record<string, string | null> {
    const key =
      process.platform === 'win32' ? 'env.windows' : process.platform === 'darwin' ? 'env.osx' : 'env.linux';
    return vscode.workspace.getConfiguration('terminal.integrated').get<Record<string, string | null>>(key) ?? {};
  },
};

/** Fires when anything under `sessionFiles.` or the two borrowed `terminal.integrated` keys changes. */
export function onConfigChange(listener: () => void): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((event) => {
    if (
      event.affectsConfiguration('sessionFiles') ||
      event.affectsConfiguration('terminal.integrated.enablePersistentSessions') ||
      event.affectsConfiguration('terminal.integrated.env')
    ) {
      listener();
    }
  });
}
