import {
  compareRestockPriority,
  outflowVelocity,
  stockStatus,
  VELOCITY_WINDOW_DAYS,
  type LowStockEntry,
  type LowStockReportResponse,
} from '@stocksync/shared';
import type { SyncStore } from './sync-store';

const DAY_MS = 24 * 60 * 60 * 1000;

export class ReportService {
  constructor(
    private readonly store: SyncStore,
    private readonly clock: () => number = Date.now,
  ) {}

  /**
   * Active items at or below their threshold (shared `stockStatus` rule), with 7-day
   * consumption velocity from the ledger. Out of stock first, then soonest to run out.
   *
   * Firestore cannot compare two fields of a document, so active items are filtered in
   * memory (fine at warehouse scale); velocity uses one indexed query per low item.
   */
  async lowStock(windowDays = VELOCITY_WINDOW_DAYS): Promise<LowStockReportResponse> {
    const now = this.clock();
    const since = now - windowDays * DAY_MS;
    const active = await this.store.activeItems();
    const low = active.filter((item) => stockStatus(item) !== 'healthy');

    const entries = await Promise.all(
      low.map(async ({ server_updated_at: _cursor, ...item }): Promise<LowStockEntry> => {
        const movements = await this.store.movementsForItemSince(item.id, since);
        const velocity = outflowVelocity(item, movements, now, windowDays);
        return {
          item,
          status: stockStatus(item) === 'out' ? 'out' : 'low',
          units_out: velocity.unitsOut,
          daily_out: velocity.daily,
          velocity_per_day: velocity.perDay,
          days_of_cover: velocity.daysOfCover,
        };
      }),
    );
    entries.sort((a, b) =>
      compareRestockPriority({ status: a.status, daysOfCover: a.days_of_cover }, { status: b.status, daysOfCover: b.days_of_cover }),
    );
    return { generated_at: now, window_days: windowDays, total_items: active.length, items: entries };
  }
}
