/**
 * The respawn half of Restart Session (R-503), with its I/O passed in so the unit suite can drive it
 * without an extension host. The confirmation before it and the notification after it stay in
 * `Lifecycle.restart`. What is here is the part that is easy to get subtly wrong: the order in which
 * the viewer is closed and reopened, and whether it comes back when `respawn` fails (#2).
 *
 * The rule for a failure: a refused respawn usually leaves the job as it was, so the viewer the user
 * had open comes back. The one exception is a job the listing positively no longer has — attaching to
 * it would only fail again. A listing that could not be read is not evidence the job is gone (R-502).
 */

export type RespawnResult = { code: number | null; stdout: string; stderr: string };

export type RestartSteps = {
  /** Whether a viewer is attached to the job right now. Read once, before anything else. */
  isAttached(): boolean;
  detach(): Promise<unknown>;
  respawn(): Promise<RespawnResult>;
  /** After a successful respawn, before the viewer comes back: re-read the file's state. */
  refresh(): Promise<unknown>;
  /** A fresh listing: whether the job is in it, or `undefined` when the listing itself failed. */
  stillListed(): Promise<boolean | undefined>;
  reattach(): Promise<void>;
};

export type RestartOutcome =
  | { kind: 'restarted'; wasAttached: boolean }
  | {
      kind: 'respawn-failed';
      /** stderr, else stdout, trimmed — for the log, never for the notification body (R-500). */
      detail: string;
      /** What became of a viewer that was attached before the restart. */
      viewer: 'none' | 'reattached' | 'reattach-failed' | 'job-gone';
      reattachError?: unknown;
    };

export async function respawnKeepingViewer(steps: RestartSteps): Promise<RestartOutcome> {
  const wasAttached = steps.isAttached();
  if (wasAttached) {
    await steps.detach();
  }

  const result = await steps.respawn();
  if (result.code === 0) {
    await steps.refresh();
    if (wasAttached) {
      // There is no other error on this path, so a failed re-attach is the one to report: it throws.
      await steps.reattach();
    }
    return { kind: 'restarted', wasAttached };
  }

  const detail = (result.stderr || result.stdout).trim();
  if (!wasAttached) {
    return { kind: 'respawn-failed', detail, viewer: 'none' };
  }
  if ((await steps.stillListed()) === false) {
    return { kind: 'respawn-failed', detail, viewer: 'job-gone' };
  }
  try {
    await steps.reattach();
    return { kind: 'respawn-failed', detail, viewer: 'reattached' };
  } catch (error) {
    // Best effort: the respawn failure is the error the user sees, not a second one on top of it.
    return { kind: 'respawn-failed', detail, viewer: 'reattach-failed', reattachError: error };
  }
}
