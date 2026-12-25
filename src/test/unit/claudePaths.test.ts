/**
 * Tier 2 path arithmetic (cli-contract §8, R-703). The two things worth pinning: `CLAUDE_CONFIG_DIR`
 * relocates the entire tree, and the transcript directory mangles **dots as well as separators** —
 * S-4 corrected a separators-only reading of I-6, which silently misses `first.last`, `.config`, and
 * every versioned folder name.
 *
 * Spec: openspec/specs/claude-code-cli
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as path from 'path';

import {
  claudeConfigDir,
  daemonLogPath,
  jobStatePath,
  jobsDir,
  mangleCwd,
  sessionsDir,
  transcriptDir,
  transcriptPath,
  userSettingsPath,
} from '../../core/claudePaths';

// Literal, not `path.join('C:', …)`: on Windows that produces the drive-*relative* `C:Users\me`.
const HOME = 'C:\\Users\\me';
const CWD = 'C:\\work\\api';

test('the default config dir is ~/.claude', () => {
  assert.equal(claudeConfigDir({}, HOME), path.join(HOME, '.claude'));
});

test('CLAUDE_CONFIG_DIR wins, and is resolved and trimmed', () => {
  const custom = 'D:\\claude-config';
  assert.equal(claudeConfigDir({ CLAUDE_CONFIG_DIR: custom }, HOME), path.resolve(custom));
  assert.equal(claudeConfigDir({ CLAUDE_CONFIG_DIR: `  ${custom}  ` }, HOME), path.resolve(custom));
  // An empty or whitespace-only override is not an override.
  assert.equal(claudeConfigDir({ CLAUDE_CONFIG_DIR: '' }, HOME), path.join(HOME, '.claude'));
  assert.equal(claudeConfigDir({ CLAUDE_CONFIG_DIR: '   ' }, HOME), path.join(HOME, '.claude'));
});

test('every derived path hangs off the resolved config dir, so an override moves all of them', () => {
  const configDir = claudeConfigDir({ CLAUDE_CONFIG_DIR: 'D:\\cfg' }, HOME);
  for (const derived of [
    jobsDir(configDir),
    sessionsDir(configDir),
    jobStatePath(configDir, 'deadbeef'),
    daemonLogPath(configDir),
    userSettingsPath(configDir),
    transcriptDir(configDir, CWD),
  ]) {
    assert.ok(derived.startsWith(configDir), derived);
  }
  assert.equal(jobStatePath(configDir, 'deadbeef'), path.join(configDir, 'jobs', 'deadbeef', 'state.json'));
});

test('mangleCwd replaces separators, drive colons and dots alike (S-4)', () => {
  assert.equal(mangleCwd('C:\\work\\api'), 'C--work-api');
  assert.equal(mangleCwd('/home/me/work/api'), '-home-me-work-api');
  // The cases a separators-only rule gets wrong:
  assert.equal(mangleCwd('C:\\Users\\first.last\\Projects\\api'), 'C--Users-first-last-Projects-api');
  assert.equal(mangleCwd('/home/me/.config/app'), '-home-me--config-app');
  assert.equal(mangleCwd('C:\\work\\api.v1.2'), 'C--work-api-v1-2');
  // Nothing else is touched — spaces and case are preserved as-is.
  assert.equal(mangleCwd('C:\\My Work\\API'), 'C--My Work-API');
});

test('a mangled directory name never contains a path separator', () => {
  for (const cwd of ['C:\\a.b\\c', '/a/b.c', 'C:/mixed\\seps/x.y', '\\\\server\\share\\proj']) {
    const mangled = mangleCwd(cwd);
    assert.ok(!mangled.includes('/') && !mangled.includes('\\'), `${cwd} → ${mangled}`);
    assert.equal(path.basename(transcriptDir('cfg', cwd)), mangled);
  }
});

test('transcriptPath is the conversation UUID, not the short id (I-2, R-203)', () => {
  const uuid = 'c2f4d2a1-1111-4222-8333-444455556666';
  assert.equal(
    transcriptPath(path.join(HOME, '.claude'), CWD, uuid),
    path.join(HOME, '.claude', 'projects', 'C--work-api', `${uuid}.jsonl`),
  );
});
