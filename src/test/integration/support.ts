/**
 * Shared helpers for the extension-host tests. These talk to the real `claude` CLI, because the
 * behaviour under test (R-130: a closed tab must not stop a job) is a property of the daemon and the
 * terminal host together — a fake would prove nothing.
 */

import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { resolveClaude, type ResolvedCli } from '../../claude/resolve';
import { Logger } from '../../log';
import { findDispatchedRow, parseAgentRows, type AgentRow } from '../../core/rows';

export const EXTENSION_ID = 'session-files.session-files';

export type RunResult = { code: number | null; stdout: string; stderr: string };

let resolved: ResolvedCli | undefined;
let logger: Logger | undefined;

export async function claude(): Promise<ResolvedCli> {
  if (!resolved) {
    logger ??= new Logger('Session Files (integration)');
    resolved = await resolveClaude(undefined, {}, logger);
  }
  return resolved;
}

/**
 * Argv-only, no shell — the same discipline the extension itself is held to (R-610). Runs in the
 * workspace root unless `cwd` says otherwise.
 */
export async function run(args: readonly string[], timeoutMs = 30_000, cwd?: string): Promise<RunResult> {
  const cli = await claude();
  return await new Promise<RunResult>((resolve, reject) => {
    const child = spawn(cli.executable, [...cli.prefixArgs, ...args], {
      cwd: cwd ?? workspaceRoot(),
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`claude ${args.join(' ')} did not finish within ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/**
 * Teardown for jobs a suite started: stop, then remove, so a run leaves no rows behind in
 * `claude agents --all`. Best-effort throughout: every test job is time-bounded anyway.
 */
export async function removeJobs(ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    for (const verb of ['stop', 'rm']) {
      try {
        await run([verb, id]);
      } catch {
        // Keep going: the next job still deserves its cleanup.
      }
    }
  }
}

export async function rows(): Promise<AgentRow[]> {
  const result = await run(['agents', '--json', '--all']);
  if (result.code !== 0) {
    throw new Error(`agents --json --all exited ${result.code}: ${result.stderr.trim()}`);
  }
  return parseAgentRows(result.stdout);
}

export function workspaceRoot(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    throw new Error('the integration tests must run against a workspace folder');
  }
  return folder.uri.fsPath;
}

/** Polls until `probe` returns something truthy, or fails with a message naming what was awaited. */
export async function waitFor<T>(
  what: string,
  probe: () => T | undefined | Promise<T | undefined>,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const intervalMs = options.intervalMs ?? 500;
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value) {
        return value;
      }
    } catch (error) {
      last = error;
    }
    if (Date.now() >= deadline) {
      throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}${last ? `: ${String(last)}` : ''}`);
    }
    await delay(intervalMs);
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The editor-area terminal tab for a terminal name (V-6: the label is all a terminal tab exposes). */
export function terminalTab(name: string): vscode.Tab | undefined {
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputTerminal && tab.label === name) {
        return tab;
      }
    }
  }
  return undefined;
}

export type ShellJob = { id: string; name: string; fileUri: vscode.Uri };

/**
 * Starts a bounded `--exec` shell job (real supervisor, zero token cost, cli-contract §3). The caller
 * removes it with {@link removeJobs}.
 */
export async function startJobWithoutFile(prefix: string, seconds = 300): Promise<{ id: string; name: string }> {
  const root = workspaceRoot();
  const name = `${prefix}-${Date.now().toString(36)}`;
  const dispatchTime = Date.now();
  const command = `i=0; while [ $i -lt ${seconds} ]; do echo tick; sleep 1; i=$((i+1)); done`;
  const result = await run(['--bg', '--name', name, '--exec', command]);
  if (result.code !== 0) {
    throw new Error(`dispatch failed: ${result.stderr.trim()}`);
  }
  const row = await waitFor(
    `the --exec job "${name}" to appear in agents --json`,
    async () => findDispatchedRow(await rows(), { cwd: root, name, dispatchTime }),
    { timeoutMs: 60_000, intervalMs: 1_000 },
  );
  return { id: row.id, name };
}

/** {@link startJobWithoutFile}, and a new `.session` file bound to the job by hand. */
export async function startShellJob(prefix: string, seconds = 300): Promise<ShellJob> {
  const { id, name } = await startJobWithoutFile(prefix, seconds);
  const fileUri = vscode.Uri.file(path.join(workspaceRoot(), `${name}.session`));
  fs.writeFileSync(fileUri.fsPath, `${id}\n`, 'utf8');
  return { id, name, fileUri };
}
