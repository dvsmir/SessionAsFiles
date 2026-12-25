/**
 * Which terminal a tab decoration is for (R-309).
 *
 * VS Code asks a decoration provider about terminal tabs by a number, `vscode-terminal:/<ws>/<n>`, and
 * the API has no way to get the number of a `Terminal`. What is measured (S-16): after a provider is
 * registered, VS Code asks about every tab in the order of `window.tabGroups`. The list in the terminal
 * panel asks too, once it has two terminals, and its numbers come as one block: after the editor groups
 * the window started with, before those opened later. A number stays with its terminal, also when the
 * terminal moves, until the window is loaded again.
 *
 * A wrong match would send the user to the wrong session, so everything here prefers no match.
 */

export type TabMatchInput<T> = {
  /** The terminal of each terminal tab in the editor area, in order. Undefined when that is ambiguous. */
  tabs: readonly (T | undefined)[];
  /** The numbers asked about, in order. */
  asked: readonly number[];
  /** Whether `asked` is the answer to a new registration while `tabs` was as it is now. */
  ordered: boolean;
  known: ReadonlyMap<number, T>;
  /** Numbers found to belong to the terminal panel. */
  panel: ReadonlySet<number>;
  /**
   * How many terminals the panel has, if the window has only the editor groups it started with, so that
   * the panel's numbers come last. Undefined when that is not certain.
   */
  panelLast?: number;
};

export type TabMatch<T> =
  | { kind: 'matched'; matches: [number, T][]; panel: number[] }
  /** Only a new registration can tell: ask again. */
  | { kind: 'needs-order' }
  /** Not even that told. */
  | { kind: 'unsure' };

export function matchTabs<T>({ tabs, asked, ordered, known, panel, panelLast }: TabMatchInput<T>): TabMatch<T> {
  const numberOf = new Map([...known].map(([number, terminal]) => [terminal, number]));
  const isKnown = (tab: T | undefined): boolean => tab !== undefined && numberOf.has(tab);
  const newTabs = tabs.filter((tab) => !isKnown(tab));
  const newNumbers = asked.filter((number) => !known.has(number) && !panel.has(number));

  if (newTabs.length === 0) {
    return { kind: 'matched', matches: [], panel: newNumbers };
  }
  if (newTabs.length === 1 && newNumbers.length === 1) {
    const [terminal] = newTabs;
    const matches = newNumbers.flatMap((number): [number, T][] => (terminal === undefined ? [] : [[number, terminal]]));
    return { kind: 'matched', matches, panel: [] };
  }
  if (!ordered) {
    return { kind: 'needs-order' };
  }

  // A known terminal that is not in a tab is in the panel now.
  const here = asked.filter((number) => {
    const terminal = known.get(number);
    return terminal === undefined || tabs.includes(terminal);
  });
  const attempts = [
    here.filter((number) => !panel.has(number)),
    // For a terminal that was moved from the panel into the editor area.
    here,
  ];
  if (panelLast !== undefined && asked.length === tabs.length + panelLast) {
    attempts.push(asked.slice(0, tabs.length));
  }
  for (const numbers of attempts) {
    if (numbers.length === tabs.length && agrees(numbers, tabs, known, numberOf)) {
      const matches = numbers.flatMap((number, i): [number, T][] => {
        const terminal = tabs[i];
        return terminal === undefined || known.has(number) ? [] : [[number, terminal]];
      });
      return { kind: 'matched', matches, panel: newNumbers.filter((number) => !numbers.includes(number)) };
    }
  }
  return { kind: 'unsure' };
}

/** Whether an order fits what is known already. */
function agrees<T>(
  numbers: readonly number[],
  tabs: readonly (T | undefined)[],
  known: ReadonlyMap<number, T>,
  numberOf: ReadonlyMap<T, number>,
): boolean {
  return numbers.every((number, i) => {
    const terminal = tabs[i];
    if (terminal === undefined) {
      return true;
    }
    return known.has(number) ? known.get(number) === terminal : !numberOf.has(terminal);
  });
}
