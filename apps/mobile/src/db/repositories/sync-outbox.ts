import { MovementSyncPayloadSchema, type SyncPushResponse, type SyncQueueEntry } from '@stocksync/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { stockMovements, syncQueue, syncState } from '../schema';
import type { SyncDatabase } from '../types';
import { readReconcileIds } from './reconcile-state';

/** Max automatic attempts for transient (5xx / network) failures before an entry is FAILED. */
export const MAX_SYNC_RETRIES = 5;

export const SYNC_STATE_KEYS = { pullCursor: 'pull_cursor', lastSyncedAt: 'last_synced_at' } as const;

/**
 * Prefixes of the `last_error` texts this device writes itself, so the Sync Center can tell
 * why an entry failed (anything else on a FAILED entry is the server's own rejection reason).
 */
export const LOCAL_FAILURE_PREFIX = {
  unsendable: 'Stored change is invalid and cannot be sent: ',
  exhausted: 'Gave up after ',
} as const;

export interface PushOutcome {
  /** APPLIED / ALREADY_APPLIED / STALE — removed from the outbox. */
  synced: number;
  /** REJECTED — moved to FAILED (no automatic retry). */
  rejected: number;
  /** Not processed by the server (it stopped mid-batch) — back to PENDING. */
  unprocessed: number;
}

/**
 * Outbox state transitions used by the SyncEngine. Every transition is one transaction,
 * so the outbox can never be left half-updated by a crash or a lost response.
 */
export function createSyncOutbox(db: SyncDatabase) {
  const readState = (key: string): string | undefined =>
    db.select({ value: syncState.value }).from(syncState).where(eq(syncState.key, key)).get()?.value;

  return {
    /** After a crash mid-push: IN_PROGRESS → PENDING (safe — the server is idempotent). */
    recoverInProgress(): number {
      return db
        .update(syncQueue)
        .set({ status: 'PENDING' })
        .where(eq(syncQueue.status, 'IN_PROGRESS'))
        .returning({ id: syncQueue.id })
        .all().length;
    },

    /** Oldest PENDING entries (FIFO by rowid) → IN_PROGRESS, atomically. */
    claimBatch(limit: number): SyncQueueEntry[] {
      return db.transaction((tx) => {
        const batch = tx
          .select()
          .from(syncQueue)
          .where(eq(syncQueue.status, 'PENDING'))
          .orderBy(asc(sql`rowid`))
          .limit(limit)
          .all();
        if (batch.length === 0) return [];
        tx.update(syncQueue)
          .set({ status: 'IN_PROGRESS' })
          .where(inArray(syncQueue.id, batch.map((e) => e.id)))
          .run();
        return batch.map((entry) => ({ ...entry, status: 'IN_PROGRESS' as const }));
      });
    },

    /** An entry whose stored payload no longer satisfies the wire contract: FAILED locally, never sent. */
    markUnsendable(queueId: string, error: string): void {
      db.update(syncQueue)
        .set({ status: 'FAILED', last_error: error, retry_count: sql`${syncQueue.retry_count} + 1` })
        .where(eq(syncQueue.id, queueId))
        .run();
    },

    /**
     * Applies a push response in one transaction:
     *  - APPLIED / ALREADY_APPLIED / STALE → entry removed; a MOVEMENT's local row gets `synced_at`
     *  - REJECTED → FAILED with the server's reason (4xx-like: no automatic retry)
     *  - batch entries the server did not process → PENDING, counted as an attempt
     */
    applyPushResults(batch: SyncQueueEntry[], response: SyncPushResponse): PushOutcome {
      const byId = new Map(batch.map((entry) => [entry.id, entry]));
      return db.transaction((tx) => {
        const seen = new Set<string>();
        let synced = 0;
        let rejected = 0;
        for (const result of response.results) {
          const entry = byId.get(result.queue_id);
          if (!entry || seen.has(entry.id)) continue;
          seen.add(entry.id);
          if (result.status === 'REJECTED') {
            rejected += 1;
            tx.update(syncQueue)
              .set({
                status: 'FAILED',
                last_error: result.error ?? 'Rejected by the server',
                retry_count: sql`${syncQueue.retry_count} + 1`,
              })
              .where(eq(syncQueue.id, entry.id))
              .run();
            continue;
          }
          synced += 1;
          if (entry.entity_type === 'MOVEMENT') {
            const payload = MovementSyncPayloadSchema.safeParse(JSON.parse(entry.payload));
            if (payload.success) {
              tx.update(stockMovements)
                .set({ synced_at: response.server_time })
                .where(and(eq(stockMovements.id, payload.data.id), isNull(stockMovements.synced_at)))
                .run();
            }
          }
          tx.delete(syncQueue).where(eq(syncQueue.id, entry.id)).run();
        }

        const unprocessed = batch.filter((entry) => !seen.has(entry.id)).map((entry) => entry.id);
        if (unprocessed.length > 0) {
          tx.update(syncQueue)
            .set({
              status: 'PENDING',
              last_error: 'The server stopped before this change. It will be retried.',
              retry_count: sql`${syncQueue.retry_count} + 1`,
            })
            .where(inArray(syncQueue.id, unprocessed))
            .run();
        }
        return { synced, rejected, unprocessed: unprocessed.length };
      });
    },

    /**
     * Transient failure (network / 5xx): every entry in the batch counts one attempt.
     * Entries reaching MAX_SYNC_RETRIES become FAILED; the rest return to PENDING.
     */
    releaseForRetry(batch: SyncQueueEntry[], error: string): { failed: number } {
      const ids = batch.map((e) => e.id);
      if (ids.length === 0) return { failed: 0 };
      return db.transaction((tx) => {
        tx.update(syncQueue)
          .set({ status: 'PENDING', last_error: error, retry_count: sql`${syncQueue.retry_count} + 1` })
          .where(inArray(syncQueue.id, ids))
          .run();
        const exhausted = tx
          .update(syncQueue)
          .set({
            status: 'FAILED',
            last_error: `${LOCAL_FAILURE_PREFIX.exhausted}${MAX_SYNC_RETRIES} attempts. Last error: ${error}`,
          })
          .where(and(inArray(syncQueue.id, ids), sql`${syncQueue.retry_count} >= ${MAX_SYNC_RETRIES}`))
          .returning({ id: syncQueue.id })
          .all();
        return { failed: exhausted.length };
      });
    },

    /** Back to PENDING without counting an attempt (e.g. the session expired — not the change's fault). */
    returnToPending(batch: SyncQueueEntry[]): void {
      const ids = batch.map((e) => e.id);
      if (ids.length === 0) return;
      db.update(syncQueue).set({ status: 'PENDING' }).where(inArray(syncQueue.id, ids)).run();
    },

    /** Permanent failure for the whole batch (e.g. 400/403): FAILED, no automatic retry. */
    failBatch(batch: SyncQueueEntry[], error: string): void {
      const ids = batch.map((e) => e.id);
      if (ids.length === 0) return;
      db.update(syncQueue)
        .set({ status: 'FAILED', last_error: error, retry_count: sql`${syncQueue.retry_count} + 1` })
        .where(inArray(syncQueue.id, ids))
        .run();
    },

    pendingCount(): number {
      return (
        db.select({ n: sql<number>`count(*)` }).from(syncQueue).where(eq(syncQueue.status, 'PENDING')).get()?.n ?? 0
      );
    },

    pullCursor(): number {
      return Number(readState(SYNC_STATE_KEYS.pullCursor) ?? 0);
    },

    /** Items queued for a targeted reconcile pull (after a discard). */
    reconcileItemIds(): string[] {
      return readReconcileIds(db);
    },

    lastSyncedAt(): number | null {
      const value = readState(SYNC_STATE_KEYS.lastSyncedAt);
      return value === undefined ? null : Number(value);
    },
  };
}

export type SyncOutbox = ReturnType<typeof createSyncOutbox>;
