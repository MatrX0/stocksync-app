import { ItemSyncPayloadSchema, MovementSyncPayloadSchema } from '@stocksync/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { syncQueue, syncState } from '../schema';
import type { SyncDatabase } from '../types';

/**
 * Items waiting for a targeted reconcile pull (`GET /sync/pull?item_ids=…`), stored as a
 * JSON array in `sync_state`. Written in the SAME transaction as the discard that caused
 * it, so the "re-check this item with the server" intent survives offline periods and
 * app restarts, exactly like an outbox entry.
 */
export const RECONCILE_STATE_KEY = 'reconcile_item_ids';

const IdListSchema = z.array(z.string().min(1));

export function readReconcileIds(tx: SyncDatabase): string[] {
  return parseReconcileIds(
    tx.select({ value: syncState.value }).from(syncState).where(eq(syncState.key, RECONCILE_STATE_KEY)).get()?.value,
  );
}

/** Stored JSON → id list (untrusted: anything malformed reads as empty). */
export function parseReconcileIds(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = IdListSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function writeReconcileIds(tx: SyncDatabase, ids: readonly string[]): void {
  if (ids.length === 0) {
    tx.delete(syncState).where(eq(syncState.key, RECONCILE_STATE_KEY)).run();
    return;
  }
  const value = JSON.stringify([...ids]);
  tx.insert(syncState)
    .values({ key: RECONCILE_STATE_KEY, value })
    .onConflictDoUpdate({ target: syncState.key, set: { value } })
    .run();
}

export function addReconcileIds(tx: SyncDatabase, ids: readonly string[]): void {
  const current = readReconcileIds(tx);
  const next = [...new Set([...current, ...ids])];
  if (next.length !== current.length) writeReconcileIds(tx, next);
}

export function removeReconcileIds(tx: SyncDatabase, ids: readonly string[]): void {
  const drop = new Set(ids);
  const current = readReconcileIds(tx);
  const next = current.filter((id) => !drop.has(id));
  if (next.length !== current.length) writeReconcileIds(tx, next);
}

export interface OutboxRefs {
  /** Queued ITEM entries for this item (any status). */
  items: number;
  /** Queued MOVEMENT entries for this item (any status). */
  movements: number;
}

/** Outbox entries per item id (payloads parsed with Zod, never trusted). */
export function outboxReferences(tx: SyncDatabase, itemIds?: readonly string[]): Map<string, OutboxRefs> {
  const refs = new Map<string, OutboxRefs>();
  const wanted = itemIds ? new Set(itemIds) : null;
  const rows = tx.select().from(syncQueue).all();
  for (const row of rows) {
    let raw: unknown;
    try {
      raw = JSON.parse(row.payload);
    } catch {
      continue;
    }
    const id =
      row.entity_type === 'ITEM'
        ? ItemSyncPayloadSchema.pick({ id: true }).safeParse(raw).data?.id
        : MovementSyncPayloadSchema.pick({ item_id: true }).safeParse(raw).data?.item_id;
    if (!id || (wanted && !wanted.has(id))) continue;
    const entry = refs.get(id) ?? { items: 0, movements: 0 };
    if (row.entity_type === 'ITEM') entry.items += 1;
    else entry.movements += 1;
    refs.set(id, entry);
  }
  return refs;
}
