/**
 * An advisory record of "this window has an attach client open for job X" (R-160, R-164).
 *
 * Advisory is the whole point. The supervisor evicts the previous attach client when a second one
 * connects, and it tells nobody: the evicted client's terminal simply ends, with an exit status that
 * is byte-identical to a clean detach (V-9). Nothing in the API can observe the difference, so the
 * only way to say "you were evicted by your other window" is for windows to leave notes for each
 * other. A missing, stale or unreadable note therefore degrades to silence, never to an error.
 */

import { rmSync } from 'fs';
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

/** Is there a process with this pid? Signal 0 only asks. Anything but "no such process" counts as yes. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export class AttachLocks implements vscode.Disposable {
  private readonly held = new Map<string, AttachLock>();
  private timer: NodeJS.Timeout | undefined;
  private readonly owner = process.pid;

  constructor(
    private readonly log: Logger,
    private readonly storage: vscode.Uri,
  ) {}

  /** A session in a sandbox is `<sandbox>/<id>`; a sandbox name cannot contain `@`. */
  private fileFor(jobId: string): vscode.Uri {
    return vscode.Uri.joinPath(this.storage, 'attach-locks', `${jobId.replace('/', '@')}.json`);
  }

  /** Whoever else currently claims this job, if the claim is fresh. */
  async peek(jobId: string): Promise<AttachLock | undefined> {
    try {
      const bytes = await vscode.workspace.fs.readFile(this.fileFor(jobId));
      const lock = JSON.parse(new TextDecoder().decode(bytes)) as AttachLock;
      if (typeof lock?.heartbeatAt !== 'number' || Date.now() - lock.heartbeatAt > STALE_MS) {
        return undefined;
      }
      // A window that was killed cannot take its note back, and right after a restart the note is
      // still fresh. Its extension host is gone, so nobody is attached (#8).
      return lock.owner === this.owner || !isRunning(lock.owner) ? undefined : lock;
    } catch {
      return undefined;
    }
  }

  /**
   * {@link peek}, for a caller that would rather wait than ask the user: is another window *really*
   * attached? A live holder rewrites its note every few seconds, so a note that does not change was
   * left behind — by a window still closing, or one whose pid another process has since taken. Such a
   * note is removed.
   */
  async isHeldElsewhere(jobId: string): Promise<boolean> {
    const first = await this.peek(jobId);
    if (!first) {
      return false;
    }
    const deadline = Date.now() + HEARTBEAT_MS + 2_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const now = await this.peek(jobId);
      if (!now) {
        return false;
      }
      if (now.heartbeatAt !== first.heartbeatAt) {
        return true;
      }
    }
    await this.remove(jobId);
    return false;
  }

  async claim(jobId: string, terminalName: string): Promise<void> {
    const lock: AttachLock = { jobId, terminalName, owner: this.owner, heartbeatAt: Date.now() };
    this.held.set(jobId, lock);
    await this.write(lock);
    this.ensureHeartbeat();
  }

  async release(jobId: string): Promise<void> {
    this.forget(jobId);
    await this.remove(jobId);
  }

  /** {@link release} for a closing window, where an asynchronous delete never gets to run. */
  releaseNow(jobId: string): void {
    this.forget(jobId);
    try {
      rmSync(this.fileFor(jobId).fsPath, { force: true });
    } catch (error) {
      this.log.debug(`could not remove attach lock for ${jobId} (ignored): ${String(error)}`);
    }
  }

  private forget(jobId: string): void {
    this.held.delete(jobId);
    if (this.held.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private async remove(jobId: string): Promise<void> {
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
      this.releaseNow(jobId);
    }
  }
}
