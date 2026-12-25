/**
 * Downloads a VS Code build and runs the extension-host tests in it. Runs against a throwaway folder
 * as the workspace, so the tests may create `.session` files freely, and with workspace trust disabled
 * so the extension takes its trusted activation path (the untrusted path is a separate, read-only UI).
 *
 * **Claude Code has a trust gate of its own**, and the throwaway folder has to pass it. The suites
 * start real `claude --bg` jobs, and the CLI refuses `--bg` — `--exec` included — in a folder it has
 * not been told to trust (issue #1, cli-contract §3). Trust is granted only by accepting the prompt of
 * an interactive `claude` run in the folder. It carries down into plain subfolders, but not into a
 * git repository whose own root is untrusted. A fresh `mkdtemp` folder in the temp directory is
 * therefore never trusted, and the CLI's advice ("run claude in <folder> once") cannot be followed for
 * a folder that is deleted after every run.
 *
 * So every run is a fresh folder under one fixed parent, which the developer trusts once, and a
 * pre-flight check says so in seconds instead of after a VS Code download with every job test red.
 *
 * `SESSION_FILES_IT_ONLY=<file prefix>` and `SESSION_FILES_IT_EXCEPT=<file prefix>` select suites. Each
 * run has its own VS Code profile, so two selections can run side by side: `sandbox` takes minutes,
 * most of it waiting for a sandbox to stop.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { runTests } from '@vscode/test-electron';

import { resolveClaude, type ResolveLog, type ResolvedCli } from '../claude/resolve';
import { classifyDispatchExit } from '../core/dispatchFailure';
import { findDispatchedRow, parseAgentRows } from '../core/rows';

/** Overrides the parent of the per-run workspaces: any folder Claude Code already trusts. */
const ROOT_ENV = 'SESSION_FILES_IT_ROOT';
const IT_ROOT = path.resolve(process.env[ROOT_ENV] || path.join(os.tmpdir(), 'session-files-it'));

/** A failure whose message is the whole story: printed without a stack. */
class PreflightError extends Error {}

const runnerLog: ResolveLog = {
  info: () => undefined,
  debug: () => undefined,
  // eslint-disable-next-line no-console
  warn: (message) => console.warn(message),
};

async function main(): Promise<void> {
  // `main` in package.json is the bundle, so `npm run bundle` must have run first (see the script).
  const extensionDevelopmentPath = path.resolve(__dirname, '../../');
  const extensionTestsPath = path.resolve(__dirname, './integration/index');
  fs.mkdirSync(IT_ROOT, { recursive: true });
  // The long, canonical form of both. The run folder is compared against the `cwd` the CLI reports for
  // each job, and the parent is the path the advice tells the developer to trust. On Windows
  // `os.tmpdir()` is often an 8.3 short path (`C:\Users\FIRSTN~1\…`), and trust granted under one
  // spelling of a folder is not sure to cover the other, so both spellings here are the long one.
  const root = fs.realpathSync.native(IT_ROOT);
  const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(root, 'run-')));

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'session-files-profile-'));

  try {
    await assertClaudeTrusts(workspace, root);
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      extensionTestsEnv: withoutHostLeakage(),
      launchArgs: [
        workspace,
        `--user-data-dir=${profile}`,
        '--disable-extensions',
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-gpu',
      ],
    });
  } finally {
    // Best-effort: a still-running `--exec` job may hold its log file open on Windows.
    for (const folder of [workspace, profile]) {
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

/**
 * The only reliable trust check is the real one: start a zero-cost `--exec` job in the run's folder
 * (cli-contract §3), then remove it so probes do not pile up in `claude agents`.
 */
async function assertClaudeTrusts(workspace: string, root: string): Promise<void> {
  const cli = await resolveClaude(undefined, {}, runnerLog);
  const name = `it-preflight-${Date.now().toString(36)}`;
  const dispatchTime = Date.now();
  const result = runClaude(cli, ['--bg', '--name', name, '--exec', 'exit 0'], workspace);

  if (result.code !== 0) {
    const failure = classifyDispatchExit(result);
    if (failure.kind === 'folderNotTrusted') {
      throw new PreflightError(untrustedAdvice(root));
    }
    throw new PreflightError(
      `claude --bg failed in the integration-test folder (exit ${result.code}):\n${failure.output || '(no output)'}`,
    );
  }

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const listing = runClaude(cli, ['agents', '--json', '--all'], workspace);
    const row = listing.code === 0 ? probeRow(listing.stdout, { cwd: workspace, name, dispatchTime }) : undefined;
    if (row) {
      runClaude(cli, ['rm', row.id], workspace);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  // eslint-disable-next-line no-console
  console.warn(`pre-flight job "${name}" did not show up to be removed; it ran "exit 0" and is harmless`);
}

function probeRow(
  stdout: string,
  criteria: { cwd: string; name: string; dispatchTime: number },
): { id: string } | undefined {
  try {
    return findDispatchedRow(parseAgentRows(stdout), criteria);
  } catch {
    // A listing that does not parse is retried like a missing row.
    return undefined;
  }
}

function untrustedAdvice(root: string): string {
  return [
    'Claude Code does not trust the integration-test folder, so every test that starts a job would fail.',
    '',
    'Trust its parent once. Each run is a new folder inside it and inherits the trust:',
    '',
    `    cd "${root}"`,
    '    claude',
    '',
    'Accept the trust prompt, exit Claude Code (/exit), and run the tests again.',
    '',
    `Or set ${ROOT_ENV} to a folder Claude Code already trusts. Trust does not reach into a git`,
    "repository whose root is untrusted, so a folder inside one needs the repository's root trusted.",
  ].join('\n');
}

/** Argv only, no shell (R-610). Synchronous: this is a plain Node entry point with nothing else to do. */
function runClaude(
  cli: ResolvedCli,
  args: readonly string[],
  cwd: string,
): { code: number | null; stdout: string; stderr: string } {
  const result = spawnSync(cli.executable, [...cli.prefixArgs, ...args], {
    cwd,
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (result.error) {
    throw new PreflightError(`could not run ${cli.executable}: ${result.error.message}`);
  }
  return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/**
 * Strip the outer VS Code's environment from the child.
 *
 * This suite is usually launched from a shell that VS Code itself spawned — an integrated terminal, or
 * a task, or an extension's child process. Such a shell inherits `ELECTRON_RUN_AS_NODE=1` plus the
 * whole `VSCODE_*` wiring of the *host* window, and `@vscode/test-electron` hands its own environment
 * straight to the VS Code it downloads. With `ELECTRON_RUN_AS_NODE` set, `Code.exe` starts as Node and
 * tries to execute the first launch argument as a script:
 *
 *   Error: Cannot find module 'C:\…\Temp\session-files-it-XXXXXX'
 *
 * — the throwaway workspace folder, "not a module". Nothing about the extension is wrong when that
 * happens, which is exactly why it costs an hour to diagnose. `undefined` is the way to *remove* a
 * variable: `child_process` omits keys whose value is undefined, where an empty string would be
 * inherited as a set-but-empty variable.
 */
function withoutHostLeakage(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('ELECTRON_') || key.startsWith('VSCODE_')) {
      env[key] = undefined;
    }
  }
  return env;
}

void main().catch((error: unknown) => {
  // This file is a plain Node entry point, not extension code: the console *is* the output channel.
  // eslint-disable-next-line no-console
  console.error(error instanceof PreflightError ? `\n${error.message}\n` : error);
  process.exit(1);
});
