/**
 * Claude Code's folder trust (issue #1), against the real CLI. The extension recognises the refusal by
 * its wording (core/dispatchFailure.ts), so this is the test that notices when the CLI rewords it.
 *
 * The repro is the issue's own: a fresh `git init` folder inside the test workspace. The workspace is
 * trusted (the runner checks), and trust carries down into plain subfolders but not across a git
 * repository boundary (cli-contract §3), so the new repository is untrusted. The job is `--exec
 * 'exit 0'`: zero tokens, and harmless if the CLI starts it after all.
 *
 * Spec: openspec/specs/errors
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { classifyDispatchExit } from '../../core/dispatchFailure';
import { findDispatchedRow } from '../../core/rows';
import { claude, rows, run, waitFor, workspaceRoot } from './support';

suite('folder trust (issue #1)', () => {
  test('a new git repository is refused, in words the extension recognises', async function () {
    this.timeout(90_000);
    await claude();

    const repo = path.join(workspaceRoot(), `untrusted-${Date.now().toString(36)}`);
    fs.mkdirSync(repo);
    const git = spawnSync('git', ['init', '-q'], { cwd: repo, shell: false, windowsHide: true });
    if (git.error || git.status !== 0) {
      // The repro needs git; without it there is nothing to test, which is not a failure.
      this.skip();
    }

    const name = `trust-${Date.now().toString(36)}`;
    const dispatchTime = Date.now();
    const result = await run(['--bg', '--name', name, '--exec', 'exit 0'], 30_000, repo);

    if (result.code === 0) {
      await removeJob(repo, name, dispatchTime);
      assert.fail(
        'a new git repository inside the trusted workspace was not refused: the trust model recorded in ' +
          'cli-contract §3 has changed, and FOLDER_NOT_TRUSTED may no longer be reachable this way',
      );
    }

    const failure = classifyDispatchExit(result);
    assert.equal(
      failure.kind,
      'folderNotTrusted',
      `exit ${result.code} was not recognised as the trust refusal; the CLI said: ${failure.output || '(nothing)'}`,
    );
  });
});

/** Best-effort cleanup for the unexpected case where the CLI started the job. */
async function removeJob(cwd: string, name: string, dispatchTime: number): Promise<void> {
  try {
    const row = await waitFor('the unexpected job to appear', async () =>
      findDispatchedRow(await rows(), { cwd, name, dispatchTime }), { timeoutMs: 15_000 });
    await run(['rm', row.id]);
  } catch {
    // It ran `exit 0`; leaving it listed is untidy, not harmful.
  }
}
