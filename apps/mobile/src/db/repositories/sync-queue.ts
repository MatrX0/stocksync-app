import { asc, count, eq, sql } from 'drizzle-orm';
import {
  SyncOperationSchema,
  type SyncOperation,
  type SyncQueueEntry,
  type SyncStatus,
} from '@stocksync/shared';
import { syncQueue } from '../schema';
import type { RepositoryDeps, SyncDatabase } from '../types';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A sync operation before it has been assigned an outbox id. */
export type OutboxOperation = DistributiveOmit<SyncOperation, 'queue_id'>;

/**
 * Appends a PENDING operation to the outbox.
 *
 * Must be called with the *transaction* handle of the mutation it describes, so the
 * domain write and the outbox row commit or roll back together (CLAUDE.md §3.2).
 * The operation is validated against the wire contract before it is persisted, so an
 * invalid payload aborts the whole transaction instead of poisoning the queue.
 */
export function enqueueSyncOperation(
  tx: SyncDatabase,
  operation: OutboxOperation,
  deps: Pick<RepositoryDeps, 'generateId' | 'now'>,
): SyncQueueEntry {
  const validated = SyncOperationSchema.parse({ ...operation, queue_id: deps.generateId() });

  const entry: SyncQueueEntry = {
    id: validated.queue_id,
    entity_type: validated.entity_type,
    action: validated.action,
    payload: JSON.stringify(validated.payload),
    status: 'PENDING',
    retry_count: 0,
    last_error: null,
    created_at: deps.now(),
  };
  tx.insert(syncQueue).values(entry).run();
  return entry;
}

export function createSyncQueueRepository(db: SyncDatabase) {
  /**
   * Live-query builder for the outbox in FIFO (causal) order.
   * Ordered by rowid — insertion order — never by `created_at`, which follows the
   * device clock and can go backwards.
   */
  const entriesQuery = (status?: SyncStatus) =>
    db
      .select()
      .from(syncQueue)
      .where(status ? eq(syncQueue.status, status) : undefined)
      .orderBy(asc(sql`rowid`));

  /** Live-query builder for the number of PENDING operations. */
  const pendingCountQuery = () =>
    db.select({ value: count() }).from(syncQueue).where(eq(syncQueue.status, 'PENDING'));

  return {
    entriesQuery,
    pendingCountQuery,
    list: (status?: SyncStatus): SyncQueueEntry[] => entriesQuery(status).all(),
    countPending: (): number => pendingCountQuery().get()?.value ?? 0,
  };
}

export type SyncQueueRepository = ReturnType<typeof createSyncQueueRepository>;
