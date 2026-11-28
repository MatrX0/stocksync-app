import {
  DEMO_CATALOG,
  DEMO_SEED,
  demoBarcode,
  demoHistory,
  prng,
  type Item,
  type MovementReason,
  type StockMovement,
} from '@stocksync/shared';
import { isNull } from 'drizzle-orm';
import { items, stockMovements } from '../schema';
import { createItemRepository } from '../repositories/items';
import { createMovementRepository } from '../repositories/movements';
import type { RepositoryDeps } from '../types';

/**
 * Realistic warehouse demo data written into the *real* local database (demo sessions).
 * The catalog (15 items, EAN-13 barcodes) and its 7-day history come from
 * `@stocksync/shared`, the same data `pnpm --filter api seed:demo` writes to Firestore.
 *
 * - Catalog items and 7 days of history are inserted as already-synced data, exactly as
 *   a `/sync/pull` would store them (no outbox entries).
 * - A few recent offline changes are then made through the real repositories, so their
 *   outbox entries are genuine PENDING operations.
 * Deterministic (seeded PRNG): the demo looks the same on every device.
 */

export { ean13 } from '@stocksync/shared';

/** Recent offline work, recorded through the real repository (→ PENDING outbox entries). */
const PENDING_MOVEMENTS: { sku: string; delta: number; reason: MovementReason }[] = [
  { sku: 'PLB-0310', delta: -12, reason: 'SALE' },
  { sku: 'ELK-0042', delta: -5, reason: 'SALE' },
  { sku: 'FST-0501', delta: -20, reason: 'SALE' },
  { sku: 'PKG-0715', delta: 40, reason: 'RESTOCK' },
];

const DAY = 24 * 3_600_000;

export interface SeedContext extends RepositoryDeps {
  userId: string;
  deviceId: string;
}

/** Seeds only an empty database; returns false (and writes nothing) otherwise. */
export function seedDemoData(ctx: SeedContext): boolean {
  const { db, generateId, now } = ctx;
  if (db.select({ id: items.id }).from(items).where(isNull(items.deleted_at)).limit(1).get()) return false;

  const start = now();
  const pendingBySku = new Map<string, number>();
  for (const p of PENDING_MOVEMENTS) pendingBySku.set(p.sku, (pendingBySku.get(p.sku) ?? 0) + p.delta);

  const seededItems: Item[] = DEMO_CATALOG.map((row, index) => ({
    id: generateId(),
    sku: row.sku,
    barcode: demoBarcode(row),
    name: row.name,
    category: row.category,
    // Pending deltas are applied by the repository below, landing on `row.stock`.
    current_stock: row.stock - (pendingBySku.get(row.sku) ?? 0),
    min_stock_threshold: row.threshold,
    version: 1 + (index % 3),
    updated_at: start - (10 + index) * DAY,
    deleted_at: null,
  }));
  const bySku = new Map(seededItems.map((item) => [item.sku, item]));

  const history: StockMovement[] = demoHistory(start, prng(DEMO_SEED)).map((plan) => ({
    id: generateId(),
    item_id: bySku.get(plan.sku)!.id,
    delta: plan.delta,
    reason: plan.reason,
    user_id: ctx.userId,
    device_id: ctx.deviceId,
    created_at: plan.created_at,
    synced_at: plan.created_at + 40_000,
  }));

  db.transaction((tx) => {
    for (const item of seededItems) tx.insert(items).values(item).run();
    for (const movement of history) tx.insert(stockMovements).values(movement).run();
  });

  const movementRepository = createMovementRepository(ctx);
  const itemRepository = createItemRepository(ctx);
  for (const pending of PENDING_MOVEMENTS) {
    movementRepository.record({
      itemId: bySku.get(pending.sku)!.id,
      delta: pending.delta,
      reason: pending.reason,
      userId: ctx.userId,
      deviceId: ctx.deviceId,
    });
  }
  // An offline metadata edit: gloves threshold raised (ITEM/UPDATE in the outbox).
  const gloves = bySku.get('SAF-0601')!;
  itemRepository.update(gloves.id, { ...gloves, min_stock_threshold: 35 });
  return true;
}
