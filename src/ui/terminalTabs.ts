/**
 * Finds the terminal behind the address VS Code uses when it asks for a tab's decoration (R-309). The
 * rules are in `core/tabMatch`; this file collects what they need. All of it rests on behaviour of VS
 * Code that is not documented (S-16). If it goes away, no address is ever matched and tabs have no sign.
 */

import * as vscode from 'vscode';

import { matchTabs } from '../core/tabMatch';
import type { Logger } from '../log';

const SCHEME = 'vscode-terminal';
/** Long enough for a new tab to be both asked about and listed. */
const SETTLE_MS = 300;
/** How often one change may lead to a new registration. */
const MAX_REORDERS = 3;

export class TerminalTabs implements vscode.Disposable {
  private readonly known = new Map<number, vscode.Terminal>();
  private readonly panel = new Set<number>();
  private readonly addresses = new Map<number, vscode.Uri>();
  private asked: number[] = [];
  private orderedFor: vscode.Tab[] = [];
  private reorders = 0;
  /** Whether the window still has only the editor groups it started with, as far as is known. */
  private startGroups: boolean;
  private timer: NodeJS.Timeout | undefined;
  private readonly matched = new vscode.EventEmitter<vscode.Uri[]>();
  private readonly disposables: vscode.Disposable[] = [this.matched];

  /** Fires with the addresses whose terminal has just become known. */
  readonly onDidMatch = this.matched.event;

  /**
   * @param newWindow whether the window was loaded just now, not only the extension host restarted
   * @param reorder registers the provider again, so that VS Code asks about every tab in order
   */
  constructor(
    private readonly log: Logger,
    newWindow: boolean,
    private readonly reorder: () => void,
  ) {
    this.startGroups = newWindow;
    this.disposables.push(
      vscode.window.tabGroups.onDidChangeTabGroups((event) => {
        if (event.opened.length > 0) {
          this.startGroups = false;
        }
      }),
      vscode.window.tabGroups.onDidChangeTabs((event) => {
        if (event.opened.length > 0 || event.closed.length > 0) {
          this.changed();
        }
      }),
      vscode.window.onDidCloseTerminal((terminal) => this.forget(terminal)),
    );
  }

  static owns(uri: vscode.Uri): boolean {
    return uri.scheme === SCHEME;
  }

  /** The addresses of all terminals that are known. */
  get uris(): vscode.Uri[] {
    return [...this.known.keys()].flatMap((number) => this.addresses.get(number) ?? []);
  }

  /** To be called right before a registration of the provider. */
  registering(): void {
    this.asked = [];
    this.orderedFor = terminalTabs();
  }

  /** Notes that VS Code asked about an address, and returns its terminal when that is known. */
  resolve(uri: vscode.Uri): vscode.Terminal | undefined {
    const number = Number(/\/(\d+)$/.exec(uri.path)?.[1] ?? NaN);
    if (!Number.isInteger(number)) {
      return undefined;
    }
    if (!this.asked.includes(number)) {
      this.asked.push(number);
      this.addresses.set(number, uri);
      if (!this.known.has(number) && !this.panel.has(number)) {
        this.changed();
      }
    }
    return this.known.get(number);
  }

  private changed(): void {
    this.reorders = 0;
    this.schedule();
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.match(), SETTLE_MS);
  }

  private match(): void {
    // In the other modes VS Code asks about some of the tabs only, and counting them proves nothing.
    if (vscode.workspace.getConfiguration('workbench.editor').get('showTabs', 'multiple') !== 'multiple') {
      return;
    }
    const tabs = terminalTabs();
    const labels = tabs.map((tab) => tab.label);
    const result = matchTabs({
      tabs: labels.map((label) => {
        const named = vscode.window.terminals.filter((terminal) => terminal.name === label);
        const unique = named.length === 1 && labels.indexOf(label) === labels.lastIndexOf(label);
        return unique ? named[0] : undefined;
      }),
      asked: this.asked,
      ordered: tabs.length === this.orderedFor.length && tabs.every((tab, i) => tab === this.orderedFor[i]),
      known: this.known,
      panel: this.panel,
      panelLast: this.startGroups ? vscode.window.terminals.length - tabs.length : undefined,
    });

    switch (result.kind) {
      case 'matched':
        for (const number of result.panel) {
          this.panel.add(number);
        }
        for (const [number, terminal] of result.matches) {
          this.known.set(number, terminal);
          this.panel.delete(number);
          this.log.debug(`tab ${number} is "${terminal.name}"`);
        }
        this.matched.fire(result.matches.flatMap(([number]) => this.addresses.get(number) ?? []));
        return;
      case 'needs-order':
        if (this.reorders++ < MAX_REORDERS) {
          this.reorder();
          this.schedule();
        }
        return;
      case 'unsure':
        this.log.debug(`cannot tell which of ${tabs.length} terminal tabs has which of [${this.asked.join(', ')}]`);
        return;
    }
  }

  private forget(terminal: vscode.Terminal): void {
    for (const [number, candidate] of this.known) {
      if (candidate === terminal) {
        this.known.delete(number);
        this.addresses.delete(number);
        this.asked = this.asked.filter((asked) => asked !== number);
      }
    }
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}

function terminalTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputTerminal);
}
