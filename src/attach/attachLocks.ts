/**
 * An advisory record of "this window has an attach client open for job X" (R-160, R-164).
 *
 * Advisory is the whole point. The supervisor evicts the previous attach client when a second one
 * connects, and it tells nobody: the evicted client's terminal simply ends, with an exit status that
 * is byte-identical to a clean detach (V-9). Nothing in the API can observe the difference, so the
 * only way to say "you were evicted by your other window" is for windows to leave notes for each
 * other. A missing, stale or unreadable note therefore degrades to silence, never to an error.
 */

import * as vscode from 'vscode';

import type { Logger } from '../log';

export type AttachLock = {
  jobId: string;
  terminalName: string;
  /** Extension-host pid: identifies the window well enough to recognise our own note. */
  owner: number;
  heartbeatAt: number;
};

const HEARTBEAT_MS = 5_000;
const STALE_MS = 20_000;

export class AttachLocks implements vscode.Disposable {
  private readonly held = new Map<string, AttachLock>();
  private timer: NodeJS.Timeout | undefined;
  private readonly owner = process.pid;

  constructor(
    private readonly log: Logger,
    private readonly storage: vscode.Uri,
  ) {}

  private fileFor(jobId: string): vscode.Uri {
    return vscode.Uri.joinPath(this.storage, 'attach-locks', `${jobId}.json`);
  }

  /** Whoever else currently claims this job, if the claim is fresh. */
  async peek(jobId: string): Promise<AttachLock | undefined> {
    try {
      const bytes = await vscode.workspace.fs.readFile(this.fileFor(jobId));
      const lock = JSON.parse(new TextDecoder().decode(bytes)) as AttachLock;
      if (typeof lock?.heartbeatAt !== 'number' || Date.now() - lock.heartbeatAt > STALE_MS) {
        return undefined;
      }
      return lock.owner === this.owner ? undefined : lock;
    } catch {
      return undefined;
    }
  }

  async claim(jobId: string, terminalName: string): Promise<void> {
    const lock: AttachLock = { jobId, terminalName, owner: this.owner, heartbeatAt: Date.now() };
    this.held.set(jobId, lock);
    await this.write(lock);
    this.ensureHeartbeat();
  }

  async release(jobId: string): Promise<void> {
    this.held.delete(jobId);
    if (this.held.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    try {
      await vscode.workspace.fs.delete(this.fileFor(jobId));
    } catch {
      // Someone else's note, or already gone. Advisory: nothing to report.
    }
  }

  private ensureHeartbeat(): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      for (const lock of this.held.values()) {
        void this.write({ ...lock, heartbeatAt: Date.now() });
      }
    }, HEARTBEAT_MS);
  }

  private async write(lock: AttachLock): Promise<void> {
    try {
      await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(this.storage, 'attach-locks'));
      await vscode.workspace.fs.writeFile(
        this.fileFor(lock.jobId),
        new TextEncoder().encode(JSON.stringify(lock)),
      );
      this.held.set(lock.jobId, lock);
    } catch (error) {
      this.log.debug(`could not write attach lock for ${lock.jobId} (ignored): ${String(error)}`);
    }
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    // Best effort on shutdown; a leftover note goes stale in 20 s anyway.
    for (const jobId of [...this.held.keys()]) {
      void this.release(jobId);
    }
  }
}
