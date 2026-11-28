import {
  SYNC_PUSH_MAX_BATCH,
  SYNC_RECONCILE_MAX_ITEMS,
  toSyncOperation,
  type SyncOperation,
  type SyncPullResponse,
  type SyncQueueEntry,
} from '@stocksync/shared';
import type { PullApplyReport, ReconcileReport } from '@/db/repositories/pull';
import { LOCAL_FAILURE_PREFIX, MAX_SYNC_RETRIES, type SyncOutbox } from '@/db/repositories/sync-outbox';
import { SyncApiError, type SyncApi } from './api-client';
import { backoffDelay } from './backoff';

export type SyncTrigger = 'startup' | 'reconnect' | 'foreground' | 'manual' | 'local-change' | 'retry';

export type SyncEngineStatus = 'idle' | 'syncing' | 'waiting-retry' | 'offline' | 'disabled' | 'needs-sign-in';

export interface SyncEngineState {
  status: SyncEngineStatus;
  /** Server time of the last completed push + pull. */
  lastSyncedAt: number | null;
  lastError: string | null;
  /** When the next automatic retry fires (waiting-retry). */
  nextRetryAt: number | null;
  /** Items skipped by the last pull because they clash locally (e.g. duplicate SKU). */
  pullConflicts: number;
}

export interface SyncRunReport {
  outcome: 'synced' | 'offline' | 'disabled' | 'retry-scheduled' | 'failed' | 'needs-sign-in';
  pushed: number;
  rejected: number;
  pulledItems: number;
  pulledMovements: number;
  /** Items re-synced (or removed as local-only) by a targeted reconcile pull after a discard. */
  reconciled: number;
}

export interface TimerPort {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface SyncEngineDeps {
  outbox: SyncOutbox;
  applyPull: (page: SyncPullResponse) => PullApplyReport;
  /** Applies a targeted reconcile pull for `ids` (after discards). Omitted → no reconciliation. */
  applyReconcile?: (ids: readonly string[], page: SyncPullResponse) => ReconcileReport;
  /** null → sync disabled (no account / API not configured, e.g. demo mode). */
  getApi: () => SyncApi | null;
  deviceId: () => string;
  isOnline: () => boolean;
  now: () => number;
  timers?: TimerPort;
  onState?: (state: SyncEngineState) => void;
  batchSize?: number;
  pullPageLimit?: number;
  /** Safety valve per run; the next trigger continues from the stored cursor. */
  maxPullPages?: number;
  /** Re-read this much before the cursor: absorbs server clock skew / late commits (upserts are idempotent). */
  pullOverlapMs?: number;
}

const defaultTimers: TimerPort = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const emptyReport = (outcome: SyncRunReport['outcome']): SyncRunReport => ({
  outcome,
  pushed: 0,
  rejected: 0,
  pulledItems: 0,
  pulledMovements: 0,
  reconciled: 0,
});

/**
 * Mobile SyncEngine: drains the SQLite outbox to `POST /sync/push` in FIFO batches, then
 * pulls server changes from the stored cursor.
 *
 * - single-flight: concurrent triggers coalesce into one run (+ one follow-up run)
 * - transient failures (network, 5xx): entries return to PENDING and a retry is scheduled
 *   with exponential backoff; after MAX_SYNC_RETRIES attempts an entry becomes FAILED
 * - permanent rejections (4xx / REJECTED): FAILED with `last_error`, never retried automatically
 * - errors are never swallowed: every failure lands in `sync_queue.last_error` or `state.lastError`
 */
export class SyncEngine {
  private readonly timers: TimerPort;
  private running: Promise<SyncRunReport> | null = null;
  private rerunRequested = false;
  private consecutiveFailures = 0;
  private retryHandle: unknown = null;
  private state: SyncEngineState;

  constructor(private readonly deps: SyncEngineDeps) {
    this.timers = deps.timers ?? defaultTimers;
    this.state = { status: 'idle', lastSyncedAt: null, lastError: null, nextRetryAt: null, pullConflicts: 0 };
  }

  getState(): SyncEngineState {
    return this.state;
  }

  /** Call once at startup: recovers a push interrupted by a crash or app kill. */
  start(): void {
    this.deps.outbox.recoverInProgress();
    this.setState({ lastSyncedAt: this.deps.outbox.lastSyncedAt() });
  }

  stop(): void {
    this.clearRetry();
  }

  requestSync(trigger: SyncTrigger): Promise<SyncRunReport> {
    // A user action or a fresh connection deserves an immediate attempt, not the backoff wait.
    if (trigger === 'manual' || trigger === 'reconnect' || trigger === 'foreground') {
      this.consecutiveFailures = 0;
      this.clearRetry();
    }
    if (this.running) {
      this.rerunRequested = true;
      return this.running;
    }
    this.running = this.runLoop().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runLoop(): Promise<SyncRunReport> {
    let report: SyncRunReport;
    do {
      this.rerunRequested = false;
      report = await this.runOnce();
    } while (this.rerunRequested && report.outcome === 'synced');
    return report;
  }

  private async runOnce(): Promise<SyncRunReport> {
    const api = this.deps.getApi();
    if (!api) {
      this.setState({ status: 'disabled', lastError: null, nextRetryAt: null });
      return emptyReport('disabled');
    }
    if (!this.deps.isOnline()) {
      this.clearRetry();
      this.setState({ status: 'offline', nextRetryAt: null });
      return emptyReport('offline');
    }

    this.setState({ status: 'syncing' });
    const report = emptyReport('synced');

    // ---- push: FIFO batches until the outbox has no PENDING entries left ----
    for (;;) {
      const claimed = this.deps.outbox.claimBatch(this.deps.batchSize ?? SYNC_PUSH_MAX_BATCH);
      if (claimed.length === 0) break;

      const operations: SyncOperation[] = [];
      const batch: SyncQueueEntry[] = [];
      for (const entry of claimed) {
        try {
          operations.push(toSyncOperation(entry));
          batch.push(entry);
        } catch (error) {
          report.rejected += 1;
          this.deps.outbox.markUnsendable(entry.id, `${LOCAL_FAILURE_PREFIX.unsendable}${errorMessage(error)}`);
        }
      }
      if (operations.length === 0) continue;

      let response;
      try {
        response = await api.push({ device_id: this.deps.deviceId(), operations });
      } catch (error) {
        return this.handleFailure(error, batch, report);
      }
      const outcome = this.deps.outbox.applyPushResults(batch, response);
      report.pushed += outcome.synced;
      report.rejected += outcome.rejected;
      if (outcome.unprocessed > 0) {
        return this.scheduleRetry('The server stopped mid-batch; remaining changes will be retried.', report);
      }
    }

    let conflicts = 0;

    // ---- reconcile: items whose outbox entries were discarded re-read their server copy ----
    // After the push (the remaining queue is settled), before the cursor pull.
    const reconcileIds = this.deps.applyReconcile ? this.deps.outbox.reconcileItemIds() : [];
    for (let i = 0; i < reconcileIds.length; i += SYNC_RECONCILE_MAX_ITEMS) {
      const ids = reconcileIds.slice(i, i + SYNC_RECONCILE_MAX_ITEMS);
      let response: SyncPullResponse;
      try {
        response = await api.pullItems(ids);
      } catch (error) {
        return this.handleFailure(error, [], report); // ids stay queued in SQLite for the next run
      }
      const applied = this.deps.applyReconcile!(ids, response);
      report.reconciled += applied.refreshed + applied.removedLocalOnly.length;
      conflicts += applied.conflicts.length;
    }

    // ---- pull: from the stored cursor (with a small overlap), page by page ----
    const cursor = this.deps.outbox.pullCursor();
    let since = cursor > 0 ? Math.max(0, cursor - (this.deps.pullOverlapMs ?? 10_000)) : 0;
    for (let page = 0; page < (this.deps.maxPullPages ?? 20); page++) {
      let response: SyncPullResponse;
      try {
        response = await api.pull(since, this.deps.pullPageLimit ?? 500);
      } catch (error) {
        return this.handleFailure(error, [], report);
      }
      const applied = this.deps.applyPull(response);
      report.pulledItems += applied.items;
      report.pulledMovements += applied.movements;
      conflicts += applied.conflicts.length;
      since = response.cursor;
      if (!response.has_more) break;
    }

    this.consecutiveFailures = 0;
    this.setState({
      status: 'idle',
      lastSyncedAt: this.deps.outbox.lastSyncedAt(),
      lastError: conflicts > 0 ? `${conflicts} server item(s) clash with local items (same SKU) and were skipped.` : null,
      nextRetryAt: null,
      pullConflicts: conflicts,
    });
    // Changes recorded while this run was in flight go out right away.
    if (this.deps.outbox.pendingCount() > 0) this.rerunRequested = true;
    return report;
  }

  private handleFailure(error: unknown, batch: SyncQueueEntry[], report: SyncRunReport): SyncRunReport {
    const message = errorMessage(error);
    if (error instanceof SyncApiError && error.kind === 'auth') {
      // Not the change's fault: keep it queued, untouched, until the user signs in again.
      this.deps.outbox.returnToPending(batch);
      this.setState({ status: 'needs-sign-in', lastError: message, nextRetryAt: null });
      return { ...report, outcome: 'needs-sign-in' };
    }
    if (error instanceof SyncApiError && !error.retryable) {
      this.deps.outbox.failBatch(batch, message);
      this.setState({ status: 'idle', lastError: message, nextRetryAt: null });
      return { ...report, rejected: report.rejected + batch.length, outcome: 'failed' };
    }
    this.deps.outbox.releaseForRetry(batch, message);
    return this.scheduleRetry(message, report);
  }

  private scheduleRetry(message: string, report: SyncRunReport): SyncRunReport {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures > MAX_SYNC_RETRIES) {
      this.setState({ status: 'idle', lastError: `${message} Automatic retries paused; use Sync now.`, nextRetryAt: null });
      return { ...report, outcome: 'failed' };
    }
    const delay = backoffDelay(this.consecutiveFailures);
    this.clearRetry();
    this.retryHandle = this.timers.set(() => {
      this.retryHandle = null;
      void this.requestSync('retry');
    }, delay);
    this.setState({ status: 'waiting-retry', lastError: message, nextRetryAt: this.deps.now() + delay });
    return { ...report, outcome: 'retry-scheduled' };
  }

  private clearRetry(): void {
    if (this.retryHandle !== null) {
      this.timers.clear(this.retryHandle);
      this.retryHandle = null;
    }
  }

  private setState(patch: Partial<SyncEngineState>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onState?.(this.state);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
