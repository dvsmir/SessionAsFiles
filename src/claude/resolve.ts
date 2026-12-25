/**
 * Finding `claude` (R-700) and resolving it to something spawnable **without a shell** (R-701).
 *
 * The second half is the part that is easy to get wrong on Windows. A `.cmd`/`.ps1` shim is not an
 * executable: `spawn('claude.cmd', args, {shell: false})` fails with EINVAL on modern Node, and the
 * usual "fix" — `spawn('cmd.exe', ['/c', 'claude', …])` or `shell: true` — reintroduces exactly the
 * injection surface R-610 exists to remove (S-9 measured a bare `&&` element executing). So a shim is
 * read as a *file* and followed to the real target: a sibling native binary, or the Node script it
 * wraps, which is then run as `node.exe <script> …` — still argv-only, still no shell.
 */

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { SessionError } from '../errors';
import type { Logger } from '../log';

/**
 * The three methods resolution logs with. Narrower than `Logger` so the integration runner — plain
 * Node, no `vscode` module — can resolve the CLI the same way the extension does.
 */
export type ResolveLog = Pick<Logger, 'info' | 'warn' | 'debug'>;

export type ResolvedCli = {
  /** A native executable. Always spawnable with `shell: false`. */
  executable: string;
  /** Prepended to every argv; non-empty only when the CLI turned out to be a Node script. */
  prefixArgs: string[];
  /** Where it came from, for `doctor` and the log. */
  source: string;
  /** The path as found, before shim resolution — what the user would recognise. */
  found: string;
};

type Stamp = { path: string; mtimeMs: number; size: number };

const IS_WINDOWS = process.platform === 'win32';
const EXE_NAMES = IS_WINDOWS
  ? ['claude.exe', 'claude.cmd', 'claude.bat', 'claude.ps1', 'claude']
  : ['claude'];

let cached: { stamp: Stamp; resolved: ResolvedCli } | undefined;

export function invalidateResolveCache(): void {
  cached = undefined;
}

/**
 * @param configured `sessionFiles.executablePath`, if set — an explicit setting is never overridden
 *                   and never silently falls back (R-700).
 * @param terminalEnv `terminal.integrated.env.<platform>`, merged over `process.env`.
 */
export async function resolveClaude(
  configured: string | undefined,
  terminalEnv: Record<string, string | null>,
  log: ResolveLog,
): Promise<ResolvedCli> {
  const found = configured
    ? await checkConfigured(configured)
    : await search(terminalEnv, log);

  const stat = await fs.stat(found.path);
  const stamp: Stamp = { path: found.path, mtimeMs: stat.mtimeMs, size: stat.size };
  if (
    cached &&
    cached.stamp.path === stamp.path &&
    cached.stamp.mtimeMs === stamp.mtimeMs &&
    cached.stamp.size === stamp.size
  ) {
    return cached.resolved;
  }

  const resolved = await followShim(found.path, found.source, log);
  cached = { stamp, resolved };
  log.info(
    `resolved claude via ${resolved.source}: ${resolved.found}` +
      (resolved.prefixArgs.length > 0 ? ` → ${resolved.executable} ${resolved.prefixArgs.join(' ')}` : ''),
  );
  return resolved;
}

async function checkConfigured(configured: string): Promise<{ path: string; source: string }> {
  const expanded = expandHome(configured);
  if (await isFile(expanded)) {
    return { path: expanded, source: 'sessionFiles.executablePath' };
  }
  // A bare name in the setting is still worth a PATH lookup, but a *path* that does not exist is a
  // hard error: falling back would run a different binary than the one the user named.
  if (!expanded.includes(path.sep) && !expanded.includes('/')) {
    const onPath = await searchPath(process.env, [expanded, ...(IS_WINDOWS ? [`${expanded}.exe`] : [])]);
    if (onPath) {
      return { path: onPath, source: 'sessionFiles.executablePath (via PATH)' };
    }
  }
  throw new SessionError(
    'CLI_NOT_FOUND',
    `The configured Claude Code executable does not exist: ${configured}`,
    `sessionFiles.executablePath = ${configured}`,
  );
}

async function search(
  terminalEnv: Record<string, string | null>,
  log: ResolveLog,
): Promise<{ path: string; source: string }> {
  const env = mergeEnv(process.env, terminalEnv);

  const onPath = await searchPath(env, EXE_NAMES);
  if (onPath) {
    return { path: onPath, source: 'PATH' };
  }

  for (const candidate of wellKnownPaths(env)) {
    if (await isFile(candidate.path)) {
      return candidate;
    }
  }

  log.warn(`claude not found on PATH or in any well-known location (${EXE_NAMES.join(', ')})`);
  throw new SessionError(
    'CLI_NOT_FOUND',
    'Claude Code was not found. Set sessionFiles.executablePath to the full path of the claude executable.',
    `searched PATH and: ${wellKnownPaths(env)
      .map((c) => c.path)
      .join(', ')}`,
  );
}

function wellKnownPaths(env: NodeJS.ProcessEnv): { path: string; source: string }[] {
  const home = os.homedir();
  const out: { path: string; source: string }[] = [];
  const add = (dir: string, source: string): void => {
    for (const name of EXE_NAMES) {
      out.push({ path: path.join(dir, name), source });
    }
  };

  add(path.join(home, '.local', 'bin'), '~/.local/bin');
  add(path.join(home, '.claude', 'local'), '~/.claude/local');

  const npmPrefix = env.npm_config_prefix?.trim();
  if (npmPrefix) {
    add(IS_WINDOWS ? npmPrefix : path.join(npmPrefix, 'bin'), 'npm prefix');
  }
  if (IS_WINDOWS) {
    if (env.APPDATA) {
      add(path.join(env.APPDATA, 'npm'), 'npm global (APPDATA)');
    }
    if (env.LOCALAPPDATA) {
      add(path.join(env.LOCALAPPDATA, 'Programs', 'claude'), 'LOCALAPPDATA\\Programs');
    }
  } else {
    add('/opt/homebrew/bin', 'Homebrew');
    add('/usr/local/bin', '/usr/local/bin');
    add('/usr/bin', '/usr/bin');
  }
  return out;
}

/** The full path of a program, so that the operating system does not search for it (R-611). */
export function findOnPath(names: readonly string[]): Promise<string | undefined> {
  return searchPath(process.env, names);
}

async function searchPath(env: NodeJS.ProcessEnv, names: readonly string[]): Promise<string | undefined> {
  const raw = env.PATH ?? env.Path ?? '';
  const dirs = raw.split(path.delimiter).filter((d) => d.trim() !== '');
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(expandHome(dir.replace(/^"|"$/g, '')), name);
      if (await isFile(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

/**
 * `terminal.integrated.env.<platform>` values may reference `${env:PATH}`; a null value means the
 * user removed the variable.
 */
function mergeEnv(base: NodeJS.ProcessEnv, overrides: Record<string, string | null>): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) {
      delete merged[key];
      continue;
    }
    merged[key] = value.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, name: string) => base[name] ?? '');
  }
  return merged;
}

/** R-701. Never spawn a `.cmd`/`.bat`/`.ps1` — follow it to a native target. */
async function followShim(found: string, source: string, log: ResolveLog): Promise<ResolvedCli> {
  const ext = path.extname(found).toLowerCase();

  if (ext === '.exe' || (!IS_WINDOWS && ext === '')) {
    // POSIX: a shebang script is spawnable as-is (the kernel resolves the interpreter).
    return { executable: found, prefixArgs: [], source, found };
  }

  const dir = path.dirname(found);
  const base = path.basename(found, ext);

  // A sibling native binary always wins: the shim exists for shells, not for us.
  const sibling = path.join(dir, `${base}.exe`);
  if (ext !== '.exe' && (await isFile(sibling))) {
    log.debug(`shim ${found} → sibling executable ${sibling}`);
    return { executable: sibling, prefixArgs: [], source: `${source} (shim → .exe)`, found };
  }

  const script = await scriptFromShim(found, dir);
  if (script) {
    log.debug(`shim ${found} → node script ${script}`);
    return {
      // process.execPath is the Electron/Node binary running the extension host. It is a native
      // executable, it is guaranteed present, and it runs the CLI's own cli.js unchanged.
      executable: process.execPath,
      prefixArgs: [script],
      source: `${source} (shim → node script)`,
      found,
    };
  }

  throw new SessionError(
    'CLI_NOT_FOUND',
    `Found ${path.basename(found)} but it is a shell wrapper that could not be resolved to an executable. ` +
      'Set sessionFiles.executablePath to the native claude executable.',
    `shim: ${found}`,
  );
}

async function scriptFromShim(shim: string, dir: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await fs.readFile(shim, 'utf8');
  } catch {
    return undefined;
  }
  // npm's .cmd shim references the script as "%dp0%\node_modules\…\cli.js"; the .ps1 shim uses
  // "$basedir/node_modules/…/cli.js"; a plain shebang wrapper may `exec node "…/cli.js"`.
  const patterns = [
    /%dp0%[\\/]?([^"%\r\n]+?\.[cm]?js)/i,
    /\$basedir[\\/]?([^"'\r\n]+?\.[cm]?js)/i,
    /["']([^"'\r\n]+?\.[cm]?js)["']/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    const captured = match?.[1];
    if (!captured) {
      continue;
    }
    const resolved = path.resolve(dir, captured.replace(/^[\\/]+/, ''));
    if (await isFile(resolved)) {
      return resolved;
    }
  }
  return undefined;
}

function expandHome(input: string): string {
  const trimmed = input.trim();
  if (trimmed === '~') {
    return os.homedir();
  }
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

async function isFile(candidate: string): Promise<boolean> {
  try {
    const stat = await fs.stat(candidate);
    return stat.isFile();
  } catch {
    return false;
  }
}
