import {
  DEMO_CATALOG,
  demoBarcode,
  demoHistory,
  demoOpeningMovement,
  SYNC_PUSH_MAX_BATCH,
  type SyncOperation,
} from '@stocksync/shared';
import { randomUUID } from 'node:crypto';
import type { SyncContext, SyncService } from './sync-service';
import type { SyncStore } from './sync-store';

const DAY = 24 * 60 * 60 * 1000;

export interface DemoSeedReport {
  created: string[];
  /** SKUs that already exist as active items (left untouched). */
  skipped: string[];
  movements: number;
}

/**
 * Seeds the 15-item demo warehouse (shared `DEMO_CATALOG`) into the server store.
 *
 * Everything goes through `SyncService.push` — the same validation, LWW, idempotency and
 * Delta Ledger rules as a real device — so stock is reached only through movements
 * (an opening RESTOCK/AUDIT plus 7 days of history). Idempotent by SKU: existing active
 * items are skipped, so re-running never duplicates stock.
 */
export async function seedDemoWarehouse(
  service: SyncService,
  store: SyncStore,
  options: { now: number; ctx?: SyncContext; generateId?: () => string },
): Promise<DemoSeedReport> {
  const { now } = options;
  const ctx = options.ctx ?? { uid: 'seed-script', deviceId: 'seed-script' };
  const id = options.generateId ?? randomUUID;
  const existing = new Set((await store.activeItems()).map((item) => item.sku));
  const history = demoHistory(now);

  const report: DemoSeedReport = { created: [], skipped: [], movements: 0 };
  const operations: SyncOperation[] = [];

  DEMO_CATALOG.forEach((row, index) => {
    if (existing.has(row.sku)) {
      report.skipped.push(row.sku);
      return;
    }
    const itemId = id();
    operations.push({
      queue_id: id(),
      entity_type: 'ITEM',
      action: 'CREATE',
      payload: {
        id: itemId,
        sku: row.sku,
        barcode: demoBarcode(row),
        name: row.name,
        category: row.category,
        min_stock_threshold: row.threshold,
        version: 1,
        updated_at: now - (10 + index) * DAY,
        deleted_at: null,
      },
    });
    const opening = demoOpeningMovement(row.sku, row.stock, history, now);
    const movements = [...(opening ? [opening] : []), ...history.filter((m) => m.sku === row.sku)].sort(
      (a, b) => a.created_at - b.created_at,
    );
    for (const m of movements) {
      operations.push({
        queue_id: id(),
        entity_type: 'MOVEMENT',
        action: 'CREATE',
        payload: { id: id(), item_id: itemId, delta: m.delta, reason: m.reason, created_at: m.created_at },
      });
    }
    report.created.push(row.sku);
    report.movements += movements.length;
  });

  // FIFO batches: every ITEM/CREATE precedes the movements that reference it.
  for (let i = 0; i < operations.length; i += SYNC_PUSH_MAX_BATCH) {
    const batch = operations.slice(i, i + SYNC_PUSH_MAX_BATCH);
    const response = await service.push(batch, ctx);
    if (response.results.length !== batch.length || response.failed_items.length > 0) {
      const reason = response.failed_items[0]?.reason ?? 'the server stopped mid-batch';
      throw new Error(`Demo seed aborted at operation ${i + response.results.length}: ${reason}`);
    }
  }
  return report;
}
