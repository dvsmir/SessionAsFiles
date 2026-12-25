/**
 * Tier 2: files under `~/.claude`. Allowed for exactly four things (cli-contract §8, R-711):
 * triggering a poll, enriching a tooltip, answering "does a transcript exist yet?", and recovering a
 * dangling UUID. Never for displayed state, never for identity. Every read fails soft — a missing or
 * malformed file degrades to "no extra information", never to an error.
 */

import * as fs from 'fs/promises';
import * as nodeFs from 'fs';
import * as os from 'os';

import { claudeConfigDir, jobStatePath, jobsDir, transcriptPath } from '../core/claudePaths';
import type { Logger } from '../log';

export type JobStateFile = {
  /** Advisory "what this job is waiting for" text. May only ever promote to needs-input (R-305). */
  needs?: string;
  /** `needs` is a question about next steps, asked at the end of a turn (S-17). */
  turnEnded: boolean;
  /** Free-form progress text for the tooltip (R-711). */
  detail?: string;
  sessionId?: string;
  updatedAt?: number;
};

export class Tier2 {
  readonly configDir: string;

  constructor(private readonly log: Logger, env: NodeJS.ProcessEnv = process.env, home = os.homedir()) {
    this.configDir = claudeConfigDir(env, home);
  }

  get jobsDirectory(): string {
    return jobsDir(this.configDir);
  }

  async jobState(jobId: string): Promise<JobStateFile | undefined> {
    try {
      const raw = await fs.readFile(jobStatePath(this.configDir, jobId), 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        return undefined;
      }
      const value = parsed as Record<string, unknown>;
      const text = (key: string): string | undefined => {
        const v = value[key];
        return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
      };
      return {
        needs: text('needs') ?? text('waitingFor') ?? text('blockedOn'),
        turnEnded: value.needsAsk != null,
        detail: text('detail') ?? text('summary') ?? text('lastMessage'),
        sessionId: text('sessionId') ?? text('conversationId'),
        updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : undefined,
      };
    } catch {
      return undefined;
    }
  }

  /**
   * R-152's discriminator: a session that has never been prompted has no transcript. Existence only —
   * the file's *contents* are never parsed for state.
   */
  async hasTranscript(cwd: string, sessionId: string | undefined): Promise<boolean> {
    if (!sessionId) {
      return false;
    }
    try {
      await fs.stat(transcriptPath(this.configDir, cwd, sessionId));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Watch the jobs directory as a *poll trigger* (R-802). Failure is silently accepted: without it the
   * interval poll still shows everything, just later.
   */
  watchJobs(onChange: () => void): { dispose(): void } {
    let watcher: nodeFs.FSWatcher | undefined;
    try {
      watcher = nodeFs.watch(this.jobsDirectory, { recursive: true, persistent: false }, () => onChange());
      watcher.on('error', (error) => {
        this.log.debug(`jobs watcher error (ignored): ${String(error)}`);
      });
      this.log.debug(`watching ${this.jobsDirectory} for poll triggers`);
    } catch (error) {
      this.log.debug(`could not watch ${this.jobsDirectory} (ignored): ${String(error)}`);
    }
    return {
      dispose(): void {
        watcher?.close();
      },
    };
  }
}
