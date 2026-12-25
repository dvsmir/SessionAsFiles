/**
 * Decisions behind restoring attachments at startup (R-134, #8), without the VS Code API.
 *
 * When VS Code cannot reconnect an attach terminal ("Could not find pty N on pty host" — after a crash,
 * or when an update restart asks too early) it puts a *default-profile shell* in the terminal's tab.
 * That shell names itself, so by the time the extension runs neither the terminal nor the tab carries
 * the session's name (S-12). What does survive is the editor layout: the shell sits in the same group,
 * at the same index, as the attach terminal it replaced. So position is recorded, and position is how
 * the empty tab is recognised.
 */

/** `groupSize` is how many tabs the group had: the check that no tab went missing and shifted the rest. */
export type TabPosition = { viewColumn: number; index: number; groupSize: number };

export type RecordedAttachment = {
  file: string;
  jobId: string;
  terminalName: string;
  /** Where its tab was. Absent for a terminal in the panel, and in records from before 0.2.1. */
  position?: TabPosition;
};

/** One editor tab as the restore step needs to see it. */
export type TabFacts = TabPosition & {
  label: string;
  isTerminal: boolean;
};

/**
 * The shells `Terminal.state.shell` can report that are certainly not an attach client. A closed list
 * on purpose: an *unknown* value is not evidence of failure, and re-attaching over a live client
 * makes it flicker. A live client reports `claude`. (`shellIntegration` is no help: after a reload it
 * is present on live clients too — S-12.)
 */
const PLAIN_SHELLS = new Set([
  'bash',
  'cmd',
  'csh',
  'fish',
  'gitbash',
  'ksh',
  'nu',
  'powershell',
  'pwsh',
  'sh',
  'wsl',
  'xonsh',
  'zsh',
]);

export function isPlainShell(shell: string | undefined): boolean {
  return shell !== undefined && PLAIN_SHELLS.has(shell.toLowerCase());
}

/**
 * Which tab, if any, is the empty shell left in place of each lost attachment. Only a terminal tab at
 * exactly the recorded position, in a group that still has the recorded number of tabs, counts, and
 * never one whose label belongs to an attachment. Anything less certain is left alone: it may be the
 * user's own terminal (R-134d), and an extra empty tab is a smaller fault than a closed one.
 *
 * `Terminal.state.isInteractedWith` cannot add to this: it is `true` for every terminal VS Code brings
 * back, before anyone has touched it (S-12).
 */
export function findReplacements<T extends TabFacts>(
  lost: readonly RecordedAttachment[],
  tabs: readonly T[],
  attachedNames: ReadonlySet<string>,
): Map<string, T> {
  const found = new Map<string, T>();
  const used = new Set<T>();
  for (const record of lost) {
    const { position } = record;
    if (!position) {
      continue;
    }
    const tab = tabs.find(
      (candidate) =>
        candidate.viewColumn === position.viewColumn &&
        candidate.index === position.index &&
        candidate.groupSize === position.groupSize,
    );
    if (tab && !used.has(tab) && tab.isTerminal && !attachedNames.has(tab.label)) {
      used.add(tab);
      found.set(record.jobId, tab);
    }
  }
  return found;
}

/** Records from `workspaceState`, which any version may have written: malformed ones are dropped. */
export function parseRecords(value: unknown): RecordedAttachment[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item: unknown): RecordedAttachment[] => {
    const record = item as Partial<RecordedAttachment> | null;
    if (
      typeof record?.file !== 'string' ||
      typeof record.jobId !== 'string' ||
      typeof record.terminalName !== 'string'
    ) {
      return [];
    }
    const { file, jobId, terminalName, position } = record;
    const valid = [position?.viewColumn, position?.index, position?.groupSize].every((n) => typeof n === 'number');
    return [{ file, jobId, terminalName, ...(valid ? { position } : {}) }];
  });
}
