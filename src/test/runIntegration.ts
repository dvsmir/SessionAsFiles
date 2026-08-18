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

void main().catch((error: unknown) => {
  // This file is a plain Node entry point, not extension code: the console *is* the output channel.
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
