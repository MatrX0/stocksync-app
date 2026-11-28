import type { Item, MovementReason, StockMovement } from '@stocksync/shared';
import { isNull } from 'drizzle-orm';
import { items, stockMovements } from '../schema';
import { createItemRepository } from '../repositories/items';
import { createMovementRepository } from '../repositories/movements';
import type { RepositoryDeps } from '../types';

/**
 * Realistic warehouse demo data written into the *real* local database.
 *
 * - Catalog items and 7 days of history are inserted as already-synced data, exactly as
 *   a future `/sync/pull` would store them (no outbox entries).
 * - A few recent offline changes are then made through the real repositories, so their
 *   outbox entries are genuine PENDING operations.
 * Deterministic (seeded PRNG): the demo looks the same on every device.
 */

interface CatalogRow {
  sku: string;
  name: string;
  category: string;
  /** Stock after the seeded pending movements are applied. */
  stock: number;
  threshold: number;
  dailyOut: number;
  /** 12-digit EAN prefix; check digit is computed. null = no barcode. */
  ean12: string | null;
}

const CATALOG: CatalogRow[] = [
  { sku: 'ELK-0042', name: 'Copper cable 2.5 mm²', category: 'Electrical', stock: 64, threshold: 20, dailyOut: 6, ean12: '869000104201' },
  { sku: 'ELK-0107', name: 'Circuit breaker 16 A', category: 'Electrical', stock: 9, threshold: 12, dailyOut: 2.2, ean12: '869000110702' },
  { sku: 'ELK-0213', name: 'LED panel 60 × 60', category: 'Electrical', stock: 38, threshold: 10, dailyOut: 1.4, ean12: '869000121303' },
  { sku: 'PLB-0310', name: 'PVC elbow 90°, 50 mm', category: 'Plumbing', stock: 140, threshold: 40, dailyOut: 12, ean12: '869000131004' },
  { sku: 'PLB-0322', name: 'Ball valve ½″', category: 'Plumbing', stock: 0, threshold: 8, dailyOut: 1.3, ean12: '869000132205' },
  { sku: 'PLB-0415', name: 'PTFE tape, 12 m roll', category: 'Plumbing', stock: 7, threshold: 25, dailyOut: 4.1, ean12: '869000141506' },
  { sku: 'FST-0501', name: 'Hex bolt M10 × 50', category: 'Fasteners', stock: 860, threshold: 200, dailyOut: 46, ean12: '869000150107' },
  { sku: 'FST-0518', name: 'Wall anchor 8 mm', category: 'Fasteners', stock: 1200, threshold: 300, dailyOut: 58, ean12: '869000151808' },
  { sku: 'FST-0533', name: 'Self-tapping screw 4 × 30', category: 'Fasteners', stock: 150, threshold: 250, dailyOut: 34, ean12: '869000153309' },
  { sku: 'SAF-0601', name: 'Safety gloves, size L', category: 'Safety', stock: 42, threshold: 30, dailyOut: 3.6, ean12: '869000160100' },
  { sku: 'SAF-0612', name: 'Hard hat, white', category: 'Safety', stock: 0, threshold: 5, dailyOut: 0.7, ean12: '869000161201' },
  { sku: 'SAF-0630', name: 'Hi-vis vest', category: 'Safety', stock: 18, threshold: 10, dailyOut: 1.1, ean12: '869000163002' },
  { sku: 'PKG-0702', name: 'Stretch film 23 µm', category: 'Packaging', stock: 4, threshold: 6, dailyOut: 1.2, ean12: '869000170203' },
  { sku: 'PKG-0715', name: 'Carton box 40 × 30 × 30', category: 'Packaging', stock: 320, threshold: 100, dailyOut: 21, ean12: '869000171504' },
  { sku: 'TLS-0804', name: 'Cordless drill 18 V', category: 'Tools', stock: 6, threshold: 3, dailyOut: 0.3, ean12: null },
];

/** Recent offline work, recorded through the real repository (→ PENDING outbox entries). */
const PENDING_MOVEMENTS: { sku: string; delta: number; reason: MovementReason }[] = [
  { sku: 'PLB-0310', delta: -12, reason: 'SALE' },
  { sku: 'ELK-0042', delta: -5, reason: 'SALE' },
  { sku: 'FST-0501', delta: -20, reason: 'SALE' },
  { sku: 'PKG-0715', delta: 40, reason: 'RESTOCK' },
];

/** GS1 EAN-13 check digit. */
export function ean13(prefix12: string): string {
  const sum = prefix12.split('').reduce((acc, digit, i) => acc + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
  return `${prefix12}${(10 - (sum % 10)) % 10}`;
}

/** Mulberry32 — tiny deterministic PRNG. */
function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface SeedContext extends RepositoryDeps {
  userId: string;
  deviceId: string;
}

/** Seeds only an empty database; returns false (and writes nothing) otherwise. */
export function seedDemoData(ctx: SeedContext): boolean {
  const { db, generateId, now } = ctx;
  if (db.select({ id: items.id }).from(items).where(isNull(items.deleted_at)).limit(1).get()) return false;

  const start = now();
  const random = prng(20261128);
  const pendingBySku = new Map<string, number>();
  for (const p of PENDING_MOVEMENTS) pendingBySku.set(p.sku, (pendingBySku.get(p.sku) ?? 0) + p.delta);

  const seededItems: Item[] = CATALOG.map((row, index) => ({
    id: generateId(),
    sku: row.sku,
    barcode: row.ean12 ? ean13(row.ean12) : null,
    name: row.name,
    category: row.category,
    // Pending deltas are applied by the repository below, landing on `row.stock`.
    current_stock: row.stock - (pendingBySku.get(row.sku) ?? 0),
    min_stock_threshold: row.threshold,
    version: 1 + (index % 3),
    updated_at: start - (10 + index) * DAY,
    deleted_at: null,
  }));

  const history: StockMovement[] = [];
  CATALOG.forEach((row, index) => {
    const itemId = seededItems[index]!.id;
    const synced = (createdAt: number) => Math.round(createdAt + 40_000);
    for (let day = 7; day >= 1; day--) {
      const units = Math.round(row.dailyOut * (0.55 + random() * 0.9));
      if (units <= 0) continue;
      const parts = units > 3 && random() > 0.4 ? 2 : 1;
      for (let part = 0; part < parts; part++) {
        const share = parts === 1 ? units : part === 0 ? Math.ceil(units / 2) : Math.floor(units / 2);
        if (share <= 0) continue;
        const createdAt = Math.round(start - day * DAY + (8 + part * 5 + random() * 3) * HOUR);
        history.push({
          id: generateId(),
          item_id: itemId,
          delta: -share,
          reason: random() < 0.06 ? 'DAMAGE' : 'SALE',
          user_id: ctx.userId,
          device_id: ctx.deviceId,
          created_at: createdAt,
          synced_at: synced(createdAt),
        });
      }
    }
    if (row.stock > row.threshold * 2) {
      const createdAt = start - 5 * DAY + 7 * HOUR;
      history.push({
        id: generateId(),
        item_id: itemId,
        delta: Math.round(row.dailyOut * 6),
        reason: 'RESTOCK',
        user_id: ctx.userId,
        device_id: ctx.deviceId,
        created_at: createdAt,
        synced_at: synced(createdAt),
      });
    }
  });

  db.transaction((tx) => {
    for (const item of seededItems) tx.insert(items).values(item).run();
    for (const movement of history) tx.insert(stockMovements).values(movement).run();
  });

  const movementRepository = createMovementRepository(ctx);
  const itemRepository = createItemRepository(ctx);
  const bySku = new Map(seededItems.map((item) => [item.sku, item]));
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
