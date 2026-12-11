/**
 * Reading a `claude --bg` that exited non-zero.
 *
 * The dispatch contract is that `--bg` exits 0 even when the job never starts (S-5), because those
 * failures happen inside the detached worker. A few checks run *before* the hand-off, in the
 * foreground, and those do exit non-zero with a one-line reason on stderr. The one users actually
 * meet is Claude Code's own folder trust — a folder where `claude` has never been run interactively
 * is refused with exit 1 (verified on 2.1.345, issue #1):
 *
 *     Workspace not trusted. Run `claude` in C:\…\folder once and accept the trust prompt, then retry.
 *
 * This is Claude Code's trust, not VS Code's. A trusted VS Code workspace can contain folders Claude
 * Code has never seen (a fresh `git init` subfolder is the usual one), so `FOLDER_NOT_TRUSTED` and
 * `UNTRUSTED_WORKSPACE` are separate codes with separate remedies.
 *
 * Pure, so the matching is unit-testable without a process.
 */

export type DispatchExitFailure = {
  kind: 'folderNotTrusted' | 'other';
  /** The CLI's own words, bounded — see {@link summariseOutput}. Empty when it printed nothing. */
  output: string;
};

/**
 * Either half of the CLI's sentence identifies the case, so a reworded message that keeps one of them
 * is still recognised. Matching is on the CLI's text only; the folder the remedy acts on is always the
 * dispatch cwd, never a path parsed out of stderr.
 */
const NOT_TRUSTED = /\bworkspace (?:is )?not trusted\b|\baccept the trust (?:prompt|dialog)\b/i;

const MAX_OUTPUT_LINES = 6;
const MAX_OUTPUT_CHARS = 600;

export function classifyDispatchExit(result: { stdout: string; stderr: string }): DispatchExitFailure {
  const output = summariseOutput(result.stderr) || summariseOutput(result.stdout);
  const notTrusted = NOT_TRUSTED.test(result.stderr) || NOT_TRUSTED.test(result.stdout);
  return { kind: notTrusted ? 'folderNotTrusted' : 'other', output };
}

/**
 * CLI output fit for the editor placeholder: no ANSI sequences, no blank lines, at most a few lines
 * and a few hundred characters. The full text is already in the output channel (R-501).
 */
export function summariseOutput(text: string): string {
  const lines = stripAnsi(text)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
  let out = lines.slice(0, MAX_OUTPUT_LINES).join('\n');
  if (lines.length > MAX_OUTPUT_LINES) {
    out += '\n…';
  }
  if (out.length > MAX_OUTPUT_CHARS) {
    out = `${out.slice(0, MAX_OUTPUT_CHARS - 1)}…`;
  }
  return out;
}

function stripAnsi(text: string): string {
  // CSI sequences (colours, cursor moves) and OSC sequences (titles, hyperlinks).
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
}
