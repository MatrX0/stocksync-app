import type { Item, LowStockReportResponse } from '@stocksync/shared';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { itemRepository, movementRepository } from '@/db';
import { compareRestockPriority, outflowVelocity, stockStatus, type StockStatus, type Velocity } from '@/domain/stock';
import { compareWithServer, type StockCheckResult } from '@/domain/stock-check';
import { useNow } from '@/lib/use-now';
import { getReportsApi, SyncApiError, useSyncEngineStore } from '@/sync';
import { useItemIdsWithPendingChanges } from './use-inventory';
import { useNetworkStatus } from './use-network-status';

const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;

export interface CriticalItem {
  item: Item;
  status: Exclude<StockStatus, 'healthy'>;
  velocity: Velocity;
}

export interface Insights {
  isLoading: boolean;
  totalItems: number;
  lowStock: number;
  outOfStock: number;
  /** Units removed (sales + damage) in the last 7 days. */
  unitsOut7d: number;
  /** Low and out-of-stock items, soonest to run out first. */
  critical: CriticalItem[];
  /** Every active local item (for the server cross-check). */
  items: Item[];
}

/** KPIs and restock priorities from local `items` + the last 7 days of `stock_movements`. */
export function useInsights(): Insights {
  const now = useNow(5 * 60_000);
  // Hour-aligned window keeps the live query stable between refreshes.
  const since = Math.floor((now - WEEK) / HOUR) * HOUR;
  const itemsQuery = useLiveQuery(itemRepository.activeItemsQuery());
  const movementsQuery = useLiveQuery(movementRepository.sinceQuery(since), [since]);
  const items = itemsQuery.data;
  const movements = movementsQuery.data;
  const isLoading = itemsQuery.updatedAt === undefined || movementsQuery.updatedAt === undefined;

  return useMemo(() => {
    const critical: CriticalItem[] = [];
    let lowStock = 0;
    let outOfStock = 0;
    for (const item of items) {
      const status = stockStatus(item);
      if (status === 'healthy') continue;
      if (status === 'low') lowStock += 1;
      else outOfStock += 1;
      critical.push({ item, status, velocity: outflowVelocity(item, movements, now) });
    }
    critical.sort((a, b) =>
      compareRestockPriority(
        { status: a.status, daysOfCover: a.velocity.daysOfCover },
        { status: b.status, daysOfCover: b.velocity.daysOfCover },
      ),
    );
    const unitsOut7d = movements.reduce((sum, m) => (m.delta < 0 && m.created_at >= now - WEEK ? sum - m.delta : sum), 0);
    return { isLoading, totalItems: items.length, lowStock, outOfStock, unitsOut7d, critical, items };
  }, [items, movements, now, isLoading]);
}

export type ServerStockCheck =
  /** Demo session / no API configured: there is no server to compare with. */
  | { state: 'unavailable' }
  | { state: 'offline' }
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | ({ state: 'ready'; checkedAt: number } & StockCheckResult);

type FetchState =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'report'; report: LowStockReportResponse };

/**
 * Cross-checks the local low-stock view with `GET /reports/low-stock`. Local SQLite stays
 * the UI's source of truth; this only *verifies* it. Re-runs after every completed sync.
 */
export function useServerStockCheck(localItems: readonly Item[]): ServerStockCheck & { refresh: () => void } {
  const { isOnline } = useNetworkStatus();
  const lastSyncedAt = useSyncEngineStore((s) => s.lastSyncedAt);
  const pending = useItemIdsWithPendingChanges();
  const api = getReportsApi();
  const [fetched, setFetched] = useState<FetchState>({ state: 'loading' });
  const [nonce, setNonce] = useState(0);

  // Fetch on mount, on reconnect, after every completed sync and on refresh.
  useEffect(() => {
    if (!api || !isOnline) return;
    let cancelled = false;
    api
      .lowStockReport()
      .then((report) => {
        if (!cancelled) setFetched({ state: 'report', report });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof SyncApiError ? error.message : 'The server report could not be loaded.';
        setFetched({ state: 'error', message });
      });
    return () => {
      cancelled = true;
    };
  }, [api, isOnline, lastSyncedAt, nonce]);

  // Re-compared (without re-fetching) whenever the local data changes.
  const view = useMemo<ServerStockCheck>(() => {
    if (!api) return { state: 'unavailable' };
    if (!isOnline) return { state: 'offline' };
    if (fetched.state !== 'report') return fetched;
    return { state: 'ready', checkedAt: fetched.report.generated_at, ...compareWithServer(localItems, fetched.report, pending) };
  }, [api, isOnline, fetched, localItems, pending]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { ...view, refresh };
}
