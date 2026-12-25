/**
 * What the notifications say and offer (R-331, R-332, #7). The tracker runs against a stand-in
 * registry, because an `--exec` job never asks a question and a real one would cost tokens. The
 * `window` functions are replaced and record what they were asked to show.
 *
 * Spec: openspec/specs/notifications
 */

import * as assert from 'assert';
import * as vscode from 'vscode';

import type { AttachmentManager } from '../../attach/attachmentManager';
import type { DerivedState } from '../../core/derive';
import type { SessionRegistry } from '../../model/registry';
import { AttentionTracker } from '../../ui/attention';
import { Logger } from '../../log';
import { delay } from './support';

type Shown = { severity: 'info' | 'warning' | 'error'; message: string; actions: string[] };

suite('#7: notification wording', () => {
  const window = vscode.window as unknown as Record<string, unknown>;
  const replaced = ['showInformationMessage', 'showWarningMessage', 'showErrorMessage', 'setStatusBarMessage'];
  const originals = new Map(replaced.map((name) => [name, window[name]]));
  let shown: Shown[];
  let status: string[];
  let answer: string | undefined;
  let log: Logger;

  suiteSetup(async () => {
    log = new Logger('Session Files (notification tests)');
    await vscode.workspace
      .getConfiguration('sessionFiles')
      .update('notifications', 'all', vscode.ConfigurationTarget.Global);
  });

  suiteTeardown(async () => {
    log.dispose();
    await vscode.workspace
      .getConfiguration('sessionFiles')
      .update('notifications', undefined, vscode.ConfigurationTarget.Global);
  });

  setup(() => {
    shown = [];
    status = [];
    answer = undefined;
    const record = (severity: Shown['severity']) => (message: string, ...actions: string[]) => {
      shown.push({ severity, message, actions });
      return Promise.resolve(answer);
    };
    window.showInformationMessage = record('info');
    window.showWarningMessage = record('warning');
    window.showErrorMessage = record('error');
    window.setStatusBarMessage = (message: string) => {
      status.push(message);
      return new vscode.Disposable(() => undefined);
    };
  });

  teardown(() => {
    for (const [name, original] of originals) {
      window[name] = original;
    }
  });

  const MUTE = `Don't notify for this session`;

  test('a question says who asks, quotes it, and offers to answer', async () => {
    await transition([['MyApp', 'needs-input', 'Keep both?']]);
    assert.deepEqual(shown, [
      {
        severity: 'info',
        message: 'Claude Code session "MyApp" is waiting for your answer: “Keep both?”',
        actions: ['Answer', MUTE],
      },
    ]);
  });

  test('a question without text, a finish and a failure', async () => {
    await transition([['Q', 'needs-input']]);
    await transition([['D', 'done']]);
    await transition([['F', 'failed']]);
    assert.deepEqual(shown, [
      {
        severity: 'info',
        message: 'Claude Code session "Q" is waiting for your answer.',
        actions: ['Answer', MUTE],
      },
      { severity: 'info', message: 'Claude Code session "D" finished.', actions: ['Open', 'Show output', MUTE] },
      { severity: 'error', message: 'Claude Code session "F" failed.', actions: ['Show output', 'Open', MUTE] },
    ]);
  });

  test('a burst collapses into one summary that names what it counts', async () => {
    await transition([['a', 'needs-input'], ['b', 'needs-input'], ['c', 'needs-input']]);
    await transition([['a', 'done'], ['b', 'done'], ['c', 'failed']]);
    assert.deepEqual(
      shown.map(({ severity, message }) => ({ severity, message })),
      [
        { severity: 'info', message: '3 Claude Code sessions are waiting for your answer' },
        { severity: 'info', message: '2 Claude Code sessions finished · 1 failed' },
      ],
    );
  });

  test('muting says how long it lasts', async () => {
    answer = MUTE;
    await transition([['MyApp', 'needs-input']]);
    assert.deepEqual(status, ['No more notifications for "MyApp" until a new session starts from this file.']);
  });

  /** Moves stand-in sessions from `working` to the given states in one poll, and waits for the toasts. */
  async function transition(moves: [label: string, state: DerivedState, needs?: string][]): Promise<void> {
    const changed = new vscode.EventEmitter<vscode.Uri[]>();
    const entries = new Map(
      moves.map(([label, , needs]) => {
        const uri = vscode.Uri.file(`/stand-in/${label}.session`);
        return [
          uri.toString(),
          { uri, key: uri.toString(), label, id: 'abcdef12', seen: false, facts: { needs }, derived: { state: 'working' } },
        ];
      }),
    );
    const memory = new Map<string, unknown>();
    const tracker = new AttentionTracker(
      log,
      {
        onDidChange: changed.event,
        get: (uri: vscode.Uri) => entries.get(uri.toString()),
        all: () => [...entries.values()],
        markSeen: () => undefined,
      } as unknown as SessionRegistry,
      { attachmentForJob: () => undefined, attachmentForTerminal: () => undefined } as unknown as AttachmentManager,
      {
        workspaceState: {
          get: (key: string) => memory.get(key),
          update: (key: string, value: unknown) => Promise.resolve(void memory.set(key, value)),
        },
      } as unknown as vscode.ExtensionContext,
    );
    try {
      const uris = [...entries.values()].map((entry) => entry.uri);
      changed.fire(uris);
      [...entries.values()].forEach((entry, index) => {
        entry.derived.state = moves[index]?.[1] ?? 'working';
      });
      changed.fire(uris);
      // Longer than the tracker's 250 ms batching delay.
      await delay(400);
    } finally {
      tracker.dispose();
      changed.dispose();
    }
  }
});
