/**
 * Display names. The file name is the single authoritative name everywhere this extension renders
 * one (R-112, R-141) — the CLI's own label is set once at dispatch and then frozen, because no
 * rename surface exists (S-8).
 */

/** `--name` accepts `[A-Za-z0-9._-]{1,64}`; it is a display value only and never an identity key. */
export function sanitiseJobName(basename: string): string {
  const replaced = basename.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-');
  // A leading `-` or `.` would be read as a flag by the CLI's argument parser, so strip it rather
  // than quote it — no quoting discipline survives an argv-joining consumer (R-610b).
  const trimmed = replaced.replace(/^[-.]+/, '').replace(/[-.]+$/, '');
  const clipped = trimmed.slice(0, 64);
  return clipped.length > 0 ? clipped : 'session';
}

/** Strip the `.session` extension for display: `fix-token-refresh.session` → `fix-token-refresh`. */
export function displayNameFromFile(fileName: string): string {
  return fileName.replace(/\.session$/i, '');
}

/**
 * A terminal name that is unique among `taken` (R-122a). The tab name is the *only* attachment
 * identity that survives a window reload (V-5), and adoption keys on it (R-134a), so a collision
 * between two same-named files in different folders is a correctness problem, not a cosmetic one.
 * Disambiguate by parent folder first, then by counter.
 */
export function uniqueTerminalName(
  basename: string,
  parentFolder: string | undefined,
  taken: ReadonlySet<string>,
): string {
  if (!taken.has(basename)) {
    return basename;
  }
  if (parentFolder) {
    const withFolder = `${basename} (${parentFolder})`;
    if (!taken.has(withFolder)) {
      return withFolder;
    }
  }
  for (let n = 2; n < 1000; n++) {
    const candidate = `${basename} (${n})`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return `${basename} (${Date.now()})`;
}
