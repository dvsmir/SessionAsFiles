/**
 * Downloads a VS Code build and runs the extension-host tests in it. Runs against a throwaway folder
 * as the workspace, so the tests may create `.session` files freely, and with workspace trust disabled
 * so the extension takes its trusted activation path (the untrusted path is a separate, read-only UI).
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  // `main` in package.json is the bundle, so `npm run bundle` must have run first (see the script).
  const extensionDevelopmentPath = path.resolve(__dirname, '../../');
  const extensionTestsPath = path.resolve(__dirname, './integration/index');
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'session-files-it-'));

  try {
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      extensionTestsEnv: withoutHostLeakage(),
      launchArgs: [
        workspace,
        '--disable-extensions',
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-gpu',
      ],
    });
  } finally {
    // Best-effort: a still-running `--exec` job may hold its log file open on Windows.
    fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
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
  console.error(error);
  process.exit(1);
});
