/**
 * When the state of a session last changed (R-311). Pure.
 *
 * Claude Code has no field for it. Three of its times together do (S-18), and which one is right depends
 * on the state: a working session, for example, touches its record all the time.
 */

import type { DerivedState } from './derive';

/** The last lines of a job's `timeline.jsonl` with one state. All times are epoch ms. */
export type Run = { state: string; since: number; at: number };

/** Times Claude Code has written down. */
export type JobTimes = { endedAt?: number; updatedAt?: number; run?: Run };

/** What this window saw itself: the state before, and when the present one was first listed. */
export type Observed = { from: DerivedState; at: number };

export function parseTime(value: unknown): number | undefined {
  const time = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : undefined;
}

/** `text` is the end of the file, so its first line may be cut. */
export function lastRun(text: string): Run | undefined {
  let run: Run | undefined;
  for (const line of text.split('\n').reverse()) {
    let step: { at?: unknown; state?: unknown };
    try {
      step = (JSON.parse(line) as typeof step | null) ?? {};
    } catch {
      continue;
    }
    const at = parseTime(step.at);
    if (at === undefined || typeof step.state !== 'string') {
      continue;
    }
    if (run && run.state !== step.state) {
      break;
    }
    run = { state: step.state, since: at, at: run?.at ?? at };
  }
  return run;
}

/** Neither an answer nor a restart is in the timeline, so a run can seem to go on across them. */
const UNRECORDED: ReadonlySet<DerivedState> = new Set(['needs-input', 'stopped', 'failed', 'sandbox-stopped']);

export function lastChange(input: {
  state: DerivedState;
  /** A dialog is open, which the timeline does not have. */
  waiting: boolean;
  times: JobTimes;
  observed?: Observed;
  startedAt?: number;
}): number | undefined {
  const { state, waiting, times, observed, startedAt } = input;
  const { endedAt, updatedAt, run } = times;
  const since = (known: Run): number =>
    observed && UNRECORDED.has(observed.from) ? Math.max(known.since, observed.at) : known.since;
  switch (state) {
    case 'unbound':
    case 'dangling':
      return undefined;
    case 'working':
      if (run?.state === 'working') {
        return since(run);
      }
      return observed?.at ?? run?.at ?? startedAt;
    case 'done':
    case 'failed':
    case 'stopped':
    case 'sandbox-stopped':
      return endedAt ?? (run && run.state !== 'working' ? run.since : undefined) ?? updatedAt ?? startedAt;
    default:
      if (waiting || !run || run.state === 'working') {
        return updatedAt ?? observed?.at ?? startedAt;
      }
      return since(run);
  }
}
