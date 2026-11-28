import { and, asc, count, eq, isNull, sql } from 'drizzle-orm';
import {
  ItemSyncPayloadSchema,
  MovementSyncPayloadSchema,
  SyncOperationSchema,
  type SyncOperation,
  type SyncQueueEntry,
  type SyncStatus,
} from '@stocksync/shared';
import { items, stockMovements, syncQueue, syncState } from '../schema';
import type { RepositoryDeps, SyncDatabase } from '../types';
import { addReconcileIds, readReconcileIds, RECONCILE_STATE_KEY } from './reconcile-state';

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

  /** Live-query builder: entry counts per status (status banner, tab badge). */
  const statusCountsQuery = () =>
    db.select({ status: syncQueue.status, value: count() }).from(syncQueue).groupBy(syncQueue.status);

  function discard(queueId: string, options: DiscardOptions = {}): DiscardResult {
    return db.transaction((tx) => {
      const entry = tx.select().from(syncQueue).where(eq(syncQueue.id, queueId)).get();
      if (!entry) return { discarded: false, revertedDelta: null, reconcileItemId: null };
      if (entry.status === 'IN_PROGRESS') throw new SyncEntryBusyError(queueId);

      // Parsed leniently: an entry whose payload is corrupt (FAILED as unsendable) must
      // still be discardable — that is the only way out for it.
      const raw = safeJson(entry.payload);
      let revertedDelta: number | null = null;
      let itemId: string | null;
      if (entry.entity_type === 'ITEM') {
        itemId = ItemSyncPayloadSchema.pick({ id: true }).safeParse(raw).data?.id ?? null;
      } else {
        const payload = MovementSyncPayloadSchema.safeParse(raw).data;
        itemId = payload?.item_id ?? null;
        const local = payload
          ? tx
              .select()
              .from(stockMovements)
              .where(and(eq(stockMovements.id, payload.id), isNull(stockMovements.synced_at)))
              .get()
          : undefined;
        if (local) {
          tx.delete(stockMovements).where(eq(stockMovements.id, local.id)).run();
          tx.update(items)
            .set({ current_stock: sql`${items.current_stock} - ${local.delta}` })
            .where(eq(items.id, local.item_id))
            .run();
          revertedDelta = local.delta;
        }
      }
      tx.delete(syncQueue).where(eq(syncQueue.id, queueId)).run();
      const reconcileItemId = options.reconcile && itemId ? itemId : null;
      if (reconcileItemId) addReconcileIds(tx, [reconcileItemId]);
      return { discarded: true, revertedDelta, reconcileItemId };
    });
  }

  return {
    entriesQuery,
    pendingCountQuery,
    statusCountsQuery,
    list: (status?: SyncStatus): SyncQueueEntry[] => entriesQuery(status).all(),
    countPending: (): number => pendingCountQuery().get()?.value ?? 0,

    /**
     * FAILED → PENDING so the SyncEngine picks it up again, with a fresh budget of
     * automatic attempts (a manual retry is a new decision). Returns whether a row changed.
     */
    retry(queueId: string): boolean {
      const changed = db
        .update(syncQueue)
        .set({ status: 'PENDING', last_error: null, retry_count: 0 })
        .where(and(eq(syncQueue.id, queueId), eq(syncQueue.status, 'FAILED')))
        .returning({ id: syncQueue.id })
        .all();
      return changed.length > 0;
    },

    retryAllFailed(): number {
      return db
        .update(syncQueue)
        .set({ status: 'PENDING', last_error: null, retry_count: 0 })
        .where(eq(syncQueue.status, 'FAILED'))
        .returning({ id: syncQueue.id })
        .all().length;
    },

    /**
     * Drops an outbox entry that will never reach the server, in one transaction.
     *
     * For a MOVEMENT that the server never acknowledged (`synced_at IS NULL`) the local
     * movement row is removed and its delta reversed on `items.current_stock`, so the
     * projection matches what the server will hold. Such a movement never entered the
     * ledger of record, so this does not break ledger immutability. Acknowledged movements
     * are never touched. ITEM entries only lose their outbox row.
     *
     * With `reconcile` (accounts that sync), the affected item is queued for a targeted
     * reconcile pull in the SAME transaction: the next sync re-reads its server copy
     * (metadata and stock), so the device converges on what the server actually holds.
     */
    discard,

    /** Discards every FAILED entry (each in its own transaction, same rules as `discard`). */
    discardAllFailed(options: DiscardOptions = {}): number {
      return entriesQuery('FAILED')
        .all()
        .filter((entry) => discard(entry.id, options).discarded).length;
    },

    /** Items waiting for a targeted reconcile pull (shown in the Sync Center). */
    pendingReconcileIds: (): string[] => readReconcileIds(db),

    /** Live-query builder for the reconcile set row (parse with `parseReconcileIds`). */
    reconcileStateQuery: () => db.select().from(syncState).where(eq(syncState.key, RECONCILE_STATE_KEY)),
  };
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export interface DiscardOptions {
  /** Queue the affected item for a targeted reconcile pull (accounts that sync). */
  reconcile?: boolean;
}

export interface DiscardResult {
  discarded: boolean;
  /** The delta that was reversed on local stock, for MOVEMENT entries. */
  revertedDelta: number | null;
  /** Item queued for a targeted reconcile pull (null when not requested / not resolvable). */
  reconcileItemId: string | null;
}

/** An entry that is currently being sent cannot be discarded. */
export class SyncEntryBusyError extends Error {
  constructor(readonly queueId: string) {
    super(`Sync entry ${queueId} is being sent and cannot be discarded right now`);
    this.name = 'SyncEntryBusyError';
  }
}

export type SyncQueueRepository = ReturnType<typeof createSyncQueueRepository>;
