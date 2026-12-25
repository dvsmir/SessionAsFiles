/**
 * What has to be known about a git repository to keep session files out of it (R-230). Without VS Code,
 * so that it can be tested against the real git.
 */

import * as fs from 'fs/promises';
import * as path from 'path';

export const PATTERN = '*.session';

/** Runs git with these arguments. Undefined when there is no git, or it could not be started. */
export type RunGit = (args: readonly string[]) => Promise<{ code: number | null } | undefined>;

/** The local exclude file of the repository around `folder`: the one git reads, also for a worktree. */
export async function findExcludeFile(folder: string): Promise<string | undefined> {
  const gitDir = await findGitDir(folder);
  if (!gitDir) {
    return undefined;
  }
  // The folder of a worktree says where the main repository is, and only that one's file counts.
  const common = (await readText(path.join(gitDir, 'commondir'))).trim();
  return path.join(common ? path.resolve(gitDir, common) : gitDir, 'info', 'exclude');
}

/** Whether git leaves the file out by any rule: `.gitignore`, the user's global list, or the exclude file. */
export async function isIgnored(git: RunGit, file: string, excludeFile: string): Promise<boolean> {
  const result = await git(['-C', path.dirname(file), 'check-ignore', '-q', '--', file]);
  // Any other code is a failure, which says nothing about the file.
  return result?.code === 0 || (result?.code !== 1 && hasPattern(await readText(excludeFile)));
}

/** Adds the pattern once. Git creates the file only on demand, and so does this. */
export async function appendPattern(excludeFile: string): Promise<boolean> {
  const existing = await readText(excludeFile);
  if (hasPattern(existing)) {
    return false;
  }
  await fs.mkdir(path.dirname(excludeFile), { recursive: true });
  await fs.appendFile(excludeFile, `${existing && !existing.endsWith('\n') ? '\n' : ''}${PATTERN}\n`, 'utf8');
  return true;
}

function hasPattern(text: string): boolean {
  return text.split(/\r?\n/).some((line) => line.trim() === PATTERN);
}

async function readText(file: string): Promise<string> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return '';
    }
    throw error;
  }
}

async function findGitDir(start: string): Promise<string | undefined> {
  let dir = start;
  for (let depth = 0; depth < 64; depth++) {
    const candidate = path.join(dir, '.git');
    try {
      const stat = await fs.stat(candidate);
      if (stat.isDirectory()) {
        return candidate;
      }
      // A `.git` file points elsewhere (worktree/submodule). `gitdir: <path>` is the only line needed.
      const text = await fs.readFile(candidate, 'utf8');
      const target = /^gitdir:\s*(.+)$/m.exec(text)?.[1]?.trim();
      return target ? path.resolve(dir, target) : undefined;
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) {
        return undefined;
      }
      dir = parent;
    }
  }
  return undefined;
}
