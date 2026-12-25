/**
 * The only place the extension creates a process it reads from. Argv-only against a native executable
 * with `shell: false` (R-610); `claude` and `sbx` both go through here.
 */

import { spawn } from 'child_process';

import { describe, type Logger } from '../log';

export type RunResult = {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
};

export type SpawnOptions = {
  cwd?: string;
  timeoutMs: number;
  /** Ends the process early. */
  signal?: AbortSignal;
};

/** Rejects only when the process could not be started; how it exited is in the result. */
export function runProcess(
  log: Logger,
  executable: string,
  args: readonly string[],
  options: SpawnOptions,
): Promise<RunResult> {
  const started = Date.now();
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(executable, [...args], {
      cwd: options.cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    const kill = (): void => {
      if (!settled) {
        child.kill();
      }
    };
    const timer = setTimeout(kill, options.timeoutMs);
    options.signal?.addEventListener('abort', kill, { once: true });
    if (options.signal?.aborted) {
      kill();
    }
    const settle = (): boolean => {
      if (settled) {
        return false;
      }
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', kill);
      return true;
    };

    child.on('error', (error) => {
      if (settle()) {
        log.error(`spawn failed: ${executable}`, error);
        reject(new Error(`${executable} ${args.join(' ')}\n${describe(error)}`));
      }
    });

    child.on('close', (code, signal) => {
      if (!settle()) {
        return;
      }
      const result: RunResult = { code, signal, stdout, stderr, durationMs: Date.now() - started };
      log.invocation({ executable, args: [...args], cwd: options.cwd, ...result });
      resolve(result);
    });
  });
}
