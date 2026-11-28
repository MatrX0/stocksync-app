import type { Item, StockMovement, SyncPullResponse } from '@stocksync/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { items, stockMovements, syncState } from '../schema';
import type { SyncDatabase } from '../types';
import { outboxReferences, removeReconcileIds } from './reconcile-state';
import { SYNC_STATE_KEYS } from './sync-outbox';

export interface PullApplyReport {
  items: number;
  movements: number;
  /** Server items skipped because they clash with a different local item (e.g. same SKU). */
  conflicts: string[];
}

/** Sum of this device's not-yet-acknowledged deltas for one item. */
function pendingDelta(tx: SyncDatabase, itemId: string): number {
  return (
    tx
      .select({ sum: sql<number>`coalesce(sum(${stockMovements.delta}), 0)` })
      .from(stockMovements)
      .where(and(eq(stockMovements.item_id, itemId), isNull(stockMovements.synced_at)))
      .get()?.sum ?? 0
  );
}

/** Local Last-Write-Wins mirror of the server rule; deletes are final. */
function serverMetadataWins(local: Item, server: Item): boolean {
  if (server.deleted_at !== null) return true;
  if (local.deleted_at !== null) return false;
  return server.updated_at > local.updated_at || (server.updated_at === local.updated_at && server.version >= local.version);
}

/**
 * Upserts one pull page and advances the cursor — all in ONE transaction, so data and
 * cursor can never disagree. Each record runs in a savepoint: a record that cannot be
 * stored locally (e.g. a SKU clash) is skipped and reported instead of aborting the page.
 *
 * Stock reconciliation: local `current_stock` = authoritative server stock + this
 * device's own pending (unsynced) deltas. Server stock already contains every
 * acknowledged movement, including other devices'.
 */
export function applyPullPage(db: SyncDatabase, page: SyncPullResponse): PullApplyReport {
  return db.transaction((tx) => {
    const report: PullApplyReport = { items: 0, movements: 0, conflicts: [] };

    // Pass 1 — acknowledge our own movements the server already has (e.g. a push whose
    // response was lost). Must run before stock reconciliation, otherwise their delta
    // would be counted twice: once in server stock and once as "pending".
    for (const movement of page.movements) {
      tx.update(stockMovements)
        .set({ synced_at: movement.synced_at })
        .where(and(eq(stockMovements.id, movement.id), isNull(stockMovements.synced_at)))
        .run();
    }

    // Pass 2 — items (metadata LWW + stock reconciliation).
    for (const server of page.items) {
      try {
        tx.transaction((sp) => {
          const local = sp.select().from(items).where(eq(items.id, server.id)).get();
          const stock = server.current_stock + pendingDelta(sp, server.id);
          if (!local) {
            sp.insert(items).values({ ...server, current_stock: stock }).run();
          } else if (serverMetadataWins(local, server)) {
            sp.update(items).set({ ...server, current_stock: stock }).where(eq(items.id, server.id)).run();
          } else {
            // A newer local edit is still waiting to be pushed: keep its metadata, refresh stock only.
            sp.update(items).set({ current_stock: stock }).where(eq(items.id, server.id)).run();
          }
        });
        report.items += 1;
      } catch {
        report.conflicts.push(server.id);
      }
    }

    // Pass 3 — ledger rows from other devices (after items, for the foreign key).
    for (const movement of page.movements as StockMovement[]) {
      try {
        tx.transaction((sp) => {
          sp.insert(stockMovements).values(movement).onConflictDoNothing({ target: stockMovements.id }).run();
        });
        report.movements += 1;
      } catch {
        // Movement for an item this device does not have (it was skipped above): ignore.
      }
    }

    tx.insert(syncState)
      .values({ key: SYNC_STATE_KEYS.pullCursor, value: String(page.cursor) })
      .onConflictDoUpdate({ target: syncState.key, set: { value: String(page.cursor) } })
      .run();
    tx.insert(syncState)
      .values({ key: SYNC_STATE_KEYS.lastSyncedAt, value: String(page.server_time) })
      .onConflictDoUpdate({ target: syncState.key, set: { value: String(page.server_time) } })
      .run();
    return report;
  });
}

export interface ReconcileReport {
  /** Items re-synced from the server copy. */
  refreshed: number;
  /** Local-only items (unknown to the server, nothing left queued) soft-deleted on this device. */
  removedLocalOnly: string[];
  /** Server items that could not be stored locally (e.g. SKU clash). */
  conflicts: string[];
}

/**
 * Applies a targeted reconcile pull (`item_ids`) after outbox entries were discarded.
 * One transaction; the pull cursor is NOT touched (this page says nothing about other items).
 *
 * For each requested item:
 * - server has it → server metadata replaces the local copy, unless another ITEM change for
 *   it is still queued (then normal LWW, so that newer edit is not lost); stock is
 *   reconciled as usual: server stock + this device's own unacknowledged deltas.
 * - server does not have it and nothing for it is queued any more → it only ever existed
 *   on this device (its CREATE was discarded): soft-deleted locally, with no outbox entry.
 * - server does not have it but work is still queued → left alone (a later discard re-queues it).
 * Every requested id leaves the reconcile set in the same transaction.
 */
export function applyReconcilePage(
  db: SyncDatabase,
  requestedIds: readonly string[],
  page: SyncPullResponse,
  now: number,
): ReconcileReport {
  return db.transaction((tx) => {
    const report: ReconcileReport = { refreshed: 0, removedLocalOnly: [], conflicts: [] };
    const requested = new Set(requestedIds);
    const refs = outboxReferences(tx, requestedIds);
    const returned = new Set<string>();

    for (const server of page.items) {
      if (!requested.has(server.id)) continue;
      returned.add(server.id);
      try {
        tx.transaction((sp) => {
          const local = sp.select().from(items).where(eq(items.id, server.id)).get();
          const stock = server.current_stock + pendingDelta(sp, server.id);
          const queuedEdit = (refs.get(server.id)?.items ?? 0) > 0;
          if (!local) {
            sp.insert(items).values({ ...server, current_stock: stock }).run();
          } else if (!queuedEdit || serverMetadataWins(local, server)) {
            sp.update(items).set({ ...server, current_stock: stock }).where(eq(items.id, server.id)).run();
          } else {
            sp.update(items).set({ current_stock: stock }).where(eq(items.id, server.id)).run();
          }
        });
        report.refreshed += 1;
      } catch {
        report.conflicts.push(server.id);
      }
    }

    for (const id of requestedIds) {
      if (returned.has(id) || refs.has(id)) continue;
      const local = tx
        .select()
        .from(items)
        .where(and(eq(items.id, id), isNull(items.deleted_at)))
        .get();
      if (!local) continue;
      const timestamp = Math.max(now, local.updated_at + 1);
      tx.update(items)
        .set({ deleted_at: timestamp, updated_at: timestamp, version: local.version + 1 })
        .where(eq(items.id, id))
        .run();
      report.removedLocalOnly.push(id);
    }

    removeReconcileIds(tx, requestedIds);
    return report;
  });
}
