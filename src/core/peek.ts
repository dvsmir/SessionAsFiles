/**
 * Text for the two places a session's own words are shown: the question quoted in a notification
 * (R-331) and the read-only snapshot behind *Show question* / *Show output* (Peek Session Output). Pure.
 */

/** Longest question quoted in a notification. The whole one is a click away, in the snapshot. */
export const MAX_QUOTE = 120;

/**
 * One line, at most `max` characters, ending in `…` when cut — at a word boundary when one is near, so
 * the quote does not end in half a word. Counts code points, so an emoji is never split.
 */
export function clipQuote(text: string, max = MAX_QUOTE): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const chars = [...line];
  if (chars.length <= max) {
    return line;
  }
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  // A "word" longer than a third of the quote is a URL or a path: cut inside it rather than drop it.
  const kept = space >= (max * 2) / 3 ? cut.slice(0, space) : cut;
  return `${kept.trimEnd()}…`;
}

// OSC (title, links), then DCS/SOS/PM/APC strings, then CSI (colour, cursor), then two-byte escapes.
// `claude logs` returns the raw bytes of the session's terminal (cli-contract §7, S-7).
const ESCAPES =
  /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x1b]*\x1b\\|\[[0-?]*[ -/]*[@-~]|[ -/]*[0-~])/g;

/** Terminal output as plain text: no escape sequences, `\n` line ends, no trailing padding. */
export function stripTerminal(raw: string): string {
  return raw
    .replace(ESCAPES, '')
    .replace(/\r+\n/g, '\n')
    .replace(/[^\S\n]+$/gm, '')
    .trimEnd();
}
