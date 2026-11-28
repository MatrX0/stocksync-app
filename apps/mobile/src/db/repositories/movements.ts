import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { MovementReasonSchema, MovementSyncPayloadSchema, type Item, type StockMovement } from '@stocksync/shared';
import { z } from 'zod';
import { items, stockMovements } from '../schema';
import type { RepositoryDeps } from '../types';
import { ItemNotFoundError } from './items';
import { enqueueSyncOperation } from './sync-queue';

/** Largest single adjustment accepted (guards against fat-finger input). */
export const MAX_ABS_DELTA = 99_999;

/** Raised when a movement would take stock below zero and the user did not confirm it. */
export class NegativeStockError extends Error {
  constructor(
    readonly itemId: string,
    readonly currentStock: number,
    readonly delta: number,
  ) {
    super(`Recording ${delta} would take stock from ${currentStock} to ${currentStock + delta}`);
    this.name = 'NegativeStockError';
  }
}

const RecordMovementInputSchema = z.object({
  itemId: z.string().min(1),
  delta: z
    .int('Amount must be a whole number')
    .refine((delta) => delta !== 0, 'Amount cannot be zero')
    .refine((delta) => Math.abs(delta) <= MAX_ABS_DELTA, `Amount must be within ±${MAX_ABS_DELTA}`),
  reason: MovementReasonSchema,
  userId: z.string().min(1),
  deviceId: z.string().min(1),
  /**
   * Negative stock is a soft rule: field staff may need to record a real-world discrepancy.
   * The caller must opt in explicitly (UI toggle); the movement is then flagged by nature
   * of the resulting negative count and reconciled by an AUDIT later (ADR-002).
   */
  allowNegative: z.boolean().default(false),
});

export type RecordMovementInput = z.input<typeof RecordMovementInputSchema>;

export interface RecordMovementResult {
  movement: StockMovement;
  /** The item with its new optimistic `current_stock`. */
  item: Item;
}

export function createMovementRepository(deps: RepositoryDeps) {
  const { db, generateId, now } = deps;

  /** Live-query builder: one item's ledger, newest first. */
  const byItemQuery = (itemId: string, limit = 20) =>
    db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.item_id, itemId))
      .orderBy(desc(stockMovements.created_at), desc(sql`rowid`))
      .limit(limit);

  return {
    /**
     * Delta Ledger write. In ONE SQLite transaction:
     *   1. insert an immutable `stock_movements` row (client UUIDv4 = server idempotency key),
     *   2. apply the delta to `items.current_stock` (optimistic local projection),
     *   3. enqueue a PENDING `MOVEMENT/CREATE` outbox entry.
     * Any failure rolls back all three. Absolute stock counts are never sent.
     */
    record(input: RecordMovementInput): RecordMovementResult {
      const { itemId, delta, reason, userId, deviceId, allowNegative } = RecordMovementInputSchema.parse(input);

      return db.transaction((tx) => {
        const item = tx
          .select()
          .from(items)
          .where(and(eq(items.id, itemId), isNull(items.deleted_at)))
          .get();
        if (!item) throw new ItemNotFoundError(itemId);

        const nextStock = item.current_stock + delta;
        if (nextStock < 0 && !allowNegative) throw new NegativeStockError(item.id, item.current_stock, delta);

        const movement: StockMovement = {
          id: generateId(),
          item_id: item.id,
          delta,
          reason,
          user_id: userId,
          device_id: deviceId,
          created_at: now(),
          synced_at: null,
        };
        tx.insert(stockMovements).values(movement).run();

        // Increment in SQL (not "set to N") so the write is a delta even at the storage layer.
        // Stock changes are not metadata edits: version / updated_at (LWW) stay untouched.
        tx.update(items)
          .set({ current_stock: sql`${items.current_stock} + ${delta}` })
          .where(eq(items.id, item.id))
          .run();

        enqueueSyncOperation(
          tx,
          { entity_type: 'MOVEMENT', action: 'CREATE', payload: MovementSyncPayloadSchema.parse(movement) },
          deps,
        );

        return { movement, item: { ...item, current_stock: nextStock } };
      });
    },

    byItemQuery,

    listByItem: (itemId: string, limit = 20): StockMovement[] => byItemQuery(itemId, limit).all(),

    /** Live-query builder: every movement since `since` (epoch ms), e.g. for 7-day velocity. */
    sinceQuery: (since: number) =>
      db.select().from(stockMovements).where(gte(stockMovements.created_at, since)),
  };
}

export type MovementRepository = ReturnType<typeof createMovementRepository>;
