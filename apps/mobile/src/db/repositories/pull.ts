import type { Item, StockMovement, SyncPullResponse } from '@stocksync/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { items, stockMovements, syncState } from '../schema';
import type { SyncDatabase } from '../types';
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
