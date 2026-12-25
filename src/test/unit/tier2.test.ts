/**
 * The times of a job as they are read from disk (R-311). A timeline grows by hundreds of lines, and the
 * view asks at every poll, so an unchanged one is not read again.
 *
 * Spec: openspec/specs/sessions-view
 */

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

import type { Logger } from '../../log';
import { Tier2 } from '../../model/tier2';

test('the times of a job come from its record and its timeline', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'session-files-tier2-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const job = path.join(home, 'jobs', 'deadbeef');
  fs.mkdirSync(job, { recursive: true });
  const tier2 = new Tier2({} as Logger, { CLAUDE_CONFIG_DIR: home });
  const timeline = path.join(job, 'timeline.jsonl');
  const T = Date.parse('2026-12-25T10:00:00.000Z');
  const line = (minute: number, state: string): string =>
    `${JSON.stringify({ at: new Date(T + minute * 60_000).toISOString(), state, text: 'x'.repeat(400) })}\n`;
  const run = async (): Promise<unknown> => (await tier2.jobRecord('deadbeef')).times.run;

  assert.deepEqual(await tier2.jobRecord('deadbeef'), {
    record: undefined, times: { endedAt: undefined, updatedAt: undefined, run: undefined },
  });
  fs.writeFileSync(path.join(job, 'state.json'), JSON.stringify({ lastTerminalAt: new Date(T).toISOString(), updatedAt: T + 1 }));
  assert.deepEqual((await tier2.jobRecord('deadbeef')).times, { endedAt: T, updatedAt: T + 1, run: undefined });

  // Longer than what is read of it.
  fs.writeFileSync(timeline, Array.from({ length: 400 }, (_, n) => line(n, 'working')).join('') + line(400, 'blocked'));
  const first = { state: 'blocked', since: T + 400 * 60_000, at: T + 400 * 60_000 };
  assert.deepEqual(await run(), first);

  // The same size with another text: whoever reads it again gets "working".
  fs.writeFileSync(timeline, fs.readFileSync(timeline, 'utf8').replace('blocked', 'working'));
  assert.deepEqual(await run(), first, 'an unchanged file was read again');
  fs.appendFileSync(timeline, line(500, 'done'));
  assert.deepEqual(await run(), { state: 'done', since: T + 500 * 60_000, at: T + 500 * 60_000 });
});
