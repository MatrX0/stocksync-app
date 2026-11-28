import type { Item, MovementReason, StockMovement, SyncQueueEntry } from '@stocksync/shared';

/**
 * Realistic warehouse demo data. Deterministic (seeded PRNG) so the demo looks the
 * same every launch. Timestamps are relative to `now`.
 */

interface CatalogRow {
  sku: string;
  name: string;
  category: string;
  stock: number;
  threshold: number;
  /** Average units removed per day (drives the 7-day velocity history). */
  dailyOut: number;
  /** 12-digit EAN prefix; the check digit is computed. null = no barcode. */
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

/** GS1 EAN-13 check digit. */
export function ean13(prefix12: string): string {
  const sum = prefix12
    .split('')
    .reduce((acc, digit, index) => acc + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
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

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const DEMO_DEVICE_ID = 'demo-device-7f3a';
export const DEMO_USER_ID = 'demo-staff';

export interface SeedData {
  items: Item[];
  movements: StockMovement[];
  queue: SyncQueueEntry[];
  /** Queue ids the mock server rejects with a 4xx (manual discard required). */
  rejections: Record<string, string>;
}

export function createSeedData(deps: { generateId: () => string; now: number }): SeedData {
  const { generateId, now } = deps;
  const random = prng(20261128);

  const items: Item[] = CATALOG.map((row, index) => ({
    id: generateId(),
    sku: row.sku,
    barcode: row.ean12 ? ean13(row.ean12) : null,
    name: row.name,
    category: row.category,
    current_stock: row.stock,
    min_stock_threshold: row.threshold,
    version: 1 + (index % 3),
    updated_at: now - (10 + index) * DAY,
    deleted_at: null,
  }));
  const bySku = new Map(items.map((item) => [item.sku, item]));
  const item = (sku: string): Item => {
    const found = bySku.get(sku);
    if (!found) throw new Error(`seed: unknown SKU ${sku}`);
    return found;
  };

  // --- 7 days of synced ledger history (drives velocity indicators) ---
  const movements: StockMovement[] = [];
  CATALOG.forEach((row) => {
    const target = item(row.sku);
    for (let day = 7; day >= 1; day--) {
      const units = Math.round(row.dailyOut * (0.55 + random() * 0.9));
      if (units <= 0) continue;
      const parts = units > 3 && random() > 0.4 ? 2 : 1;
      for (let part = 0; part < parts; part++) {
        const share = parts === 1 ? units : part === 0 ? Math.ceil(units / 2) : Math.floor(units / 2);
        if (share <= 0) continue;
        const reason: MovementReason = random() < 0.06 ? 'DAMAGE' : 'SALE';
        const createdAt = now - day * DAY + (8 + part * 5 + random() * 3) * HOUR;
        movements.push({
          id: generateId(),
          item_id: target.id,
          delta: -share,
          reason,
          user_id: DEMO_USER_ID,
          device_id: DEMO_DEVICE_ID,
          created_at: Math.round(createdAt),
          synced_at: Math.round(createdAt + 40_000),
        });
      }
    }
    if (row.stock > row.threshold * 2) {
      const createdAt = now - 5 * DAY + 7 * HOUR;
      movements.push({
        id: generateId(),
        item_id: target.id,
        delta: Math.round(row.dailyOut * 6),
        reason: 'RESTOCK',
        user_id: DEMO_USER_ID,
        device_id: DEMO_DEVICE_ID,
        created_at: createdAt,
        synced_at: createdAt + 35_000,
      });
    }
  });

  // --- Outbox: recent offline work that has not reached the server yet ---
  const queue: SyncQueueEntry[] = [];
  const rejections: Record<string, string> = {};

  const queueMovement = (
    sku: string,
    delta: number,
    reason: MovementReason,
    minutesAgo: number,
    failure?: { error: string; retries: number; rejected?: boolean },
  ) => {
    const createdAt = now - minutesAgo * MINUTE;
    const movement: StockMovement = {
      id: generateId(),
      item_id: item(sku).id,
      delta,
      reason,
      user_id: DEMO_USER_ID,
      device_id: DEMO_DEVICE_ID,
      created_at: createdAt,
      synced_at: null,
    };
    movements.push(movement);
    const entry: SyncQueueEntry = {
      id: generateId(),
      entity_type: 'MOVEMENT',
      action: 'CREATE',
      payload: JSON.stringify({
        id: movement.id,
        item_id: movement.item_id,
        delta: movement.delta,
        reason: movement.reason,
        created_at: movement.created_at,
      }),
      status: failure ? 'FAILED' : 'PENDING',
      retry_count: failure?.retries ?? 0,
      last_error: failure?.error ?? null,
      created_at: createdAt,
    };
    queue.push(entry);
    if (failure?.rejected) rejections[entry.id] = failure.error;
  };

  queueMovement('PLB-0310', -12, 'SALE', 96, {
    error: 'Server unavailable (503). Gave up after 5 automatic retries.',
    retries: 5,
  });
  queueMovement('SAF-0612', -2, 'DAMAGE', 74, {
    error:
      'Rejected (403): your role cannot record damage write-offs. Ask a supervisor to record it, then discard this change.',
    retries: 1,
    rejected: true,
  });
  queueMovement('ELK-0042', -5, 'SALE', 18);
  queueMovement('FST-0501', -20, 'SALE', 11);

  // An offline metadata edit (threshold raised), queued as ITEM/UPDATE.
  const gloves = item('SAF-0601');
  gloves.version += 1;
  gloves.updated_at = now - 7 * MINUTE;
  const { current_stock: _stock, ...glovesPayload } = gloves;
  queue.push({
    id: generateId(),
    entity_type: 'ITEM',
    action: 'UPDATE',
    payload: JSON.stringify(glovesPayload),
    status: 'PENDING',
    retry_count: 0,
    last_error: null,
    created_at: gloves.updated_at,
  });

  queueMovement('PKG-0715', 40, 'RESTOCK', 3);

  movements.sort((a, b) => b.created_at - a.created_at);
  return { items, movements, queue, rejections };
}
