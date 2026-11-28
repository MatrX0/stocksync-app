import { stockStatus, type Item, type LowStockReportResponse, type StockStatus } from '@stocksync/shared';

/** One item whose local view differs from the server's low-stock report. */
export interface StockMismatch {
  itemId: string;
  name: string;
  sku: string;
  /** null = not on this device (deleted here, or not pulled yet). */
  localStock: number | null;
  /** null = not in the server report, i.e. healthy on the server (count not reported). */
  serverStock: number | null;
  localStatus: StockStatus | null;
  serverStatus: StockStatus;
  /** This device has unsynced changes for the item: the difference is expected until it syncs. */
  pending: boolean;
}

export interface StockCheckResult {
  serverLow: number;
  serverOut: number;
  mismatches: StockMismatch[];
}

/**
 * Cross-checks the local low-stock view (SQLite, optimistic) against the authoritative
 * server report. Differences are normal while changes are unsynced (`pending`); anything
 * else means the device is behind and should sync.
 */
export function compareWithServer(
  localItems: readonly Item[],
  report: LowStockReportResponse,
  pendingItemIds: ReadonlySet<string>,
): StockCheckResult {
  const local = new Map(localItems.filter((i) => i.deleted_at === null).map((i) => [i.id, i]));
  const server = new Map(report.items.map((e) => [e.item.id, e]));
  const mismatches: StockMismatch[] = [];

  for (const entry of report.items) {
    const mine = local.get(entry.item.id);
    const localStatus = mine ? stockStatus(mine) : null;
    if (mine && localStatus === entry.status && mine.current_stock === entry.item.current_stock) continue;
    mismatches.push({
      itemId: entry.item.id,
      name: entry.item.name,
      sku: entry.item.sku,
      localStock: mine?.current_stock ?? null,
      serverStock: entry.item.current_stock,
      localStatus,
      serverStatus: entry.status,
      pending: pendingItemIds.has(entry.item.id),
    });
  }
  for (const mine of local.values()) {
    const localStatus = stockStatus(mine);
    if (localStatus === 'healthy' || server.has(mine.id)) continue;
    mismatches.push({
      itemId: mine.id,
      name: mine.name,
      sku: mine.sku,
      localStock: mine.current_stock,
      serverStock: null,
      localStatus,
      serverStatus: 'healthy',
      pending: pendingItemIds.has(mine.id),
    });
  }

  mismatches.sort((a, b) => Number(a.pending) - Number(b.pending) || a.name.localeCompare(b.name));
  return {
    serverLow: report.items.filter((e) => e.status === 'low').length,
    serverOut: report.items.filter((e) => e.status === 'out').length,
    mismatches,
  };
}
