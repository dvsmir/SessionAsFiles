/**
 * The output channel. Every CLI invocation is logged — argv, cwd, exit code, duration, redacted
 * env — because it is the single most valuable support artefact (R-501).
 */

import * as vscode from 'vscode';

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'trace';

const ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3, trace: 4 };

/** Anything whose *name* looks like a credential has its value replaced, never logged (R-641). */
const SECRETISH = /(TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL)/i;
const SECRET_ASSIGNMENT = /\b([A-Za-z0-9_.-]*(?:TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL)[A-Za-z0-9_.-]*)\s*([:=])\s*("?)([^\s"]+)\3/gi;

export function redactText(text: string): string {
  return text.replace(SECRET_ASSIGNMENT, (_m, name, sep) => `${name}${sep}<redacted>`);
}

/** Env is logged by variable *name* only: values never appear, secret-looking or not (R-641). */
export function redactEnv(env: Readonly<Record<string, string | undefined>>): string {
  const names = Object.keys(env).sort();
  if (names.length === 0) {
    return '(inherited)';
  }
  return names.map((name) => `${name}=${SECRETISH.test(name) ? '<redacted>' : '<set>'}`).join(' ');
}

export class Logger implements vscode.Disposable {
  private readonly channel: vscode.OutputChannel;
  private level: LogLevel = 'info';

  constructor(name = 'Session Files') {
    this.channel = vscode.window.createOutputChannel(name);
  }

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  private write(level: LogLevel, message: string): void {
    if (ORDER[level] > ORDER[this.level]) {
      return;
    }
    const stamp = new Date().toISOString().slice(11, 23);
    this.channel.appendLine(`${stamp} [${level}] ${redactText(message)}`);
  }

  error(message: string, error?: unknown): void {
    this.write('error', error === undefined ? message : `${message}: ${describe(error)}`);
  }

  warn(message: string): void {
    this.write('warn', message);
  }

  info(message: string): void {
    this.write('info', message);
  }

  debug(message: string): void {
    this.write('debug', message);
  }

  trace(message: string): void {
    this.write('trace', message);
  }

  /** R-501. One line per invocation, plus captured output at debug level. */
  invocation(entry: {
    executable: string;
    args: readonly string[];
    cwd?: string;
    code: number | null;
    signal?: NodeJS.Signals | null;
    durationMs: number;
    envOverrides?: Readonly<Record<string, string | undefined>>;
    stdout?: string;
    stderr?: string;
  }): void {
    const parts = [
      `run ${entry.executable} ${entry.args.join(' ')}`,
      `cwd=${entry.cwd ?? '(inherited)'}`,
      `exit=${entry.signal ? `signal:${entry.signal}` : entry.code}`,
      `${Math.round(entry.durationMs)}ms`,
    ];
    if (entry.envOverrides && Object.keys(entry.envOverrides).length > 0) {
      parts.push(`env: ${redactEnv(entry.envOverrides)}`);
    }
    this.write('info', parts.join(' · '));
    if (entry.stdout?.trim()) {
      this.write('debug', `  stdout: ${clip(entry.stdout)}`);
    }
    if (entry.stderr?.trim()) {
      this.write(entry.code === 0 ? 'debug' : 'warn', `  stderr: ${clip(entry.stderr)}`);
    }
  }

  show(): void {
    this.channel.show(true);
  }

  dispose(): void {
    this.channel.dispose();
  }
}

function clip(text: string, max = 2000): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}… (${trimmed.length} chars)` : trimmed;
}

export function describe(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}
