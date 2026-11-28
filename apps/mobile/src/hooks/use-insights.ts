import type { Item } from '@stocksync/shared';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useMemo } from 'react';
import { itemRepository, movementRepository } from '@/db';
import { outflowVelocity, stockStatus, type StockStatus, type Velocity } from '@/domain/stock';
import { useNow } from '@/lib/use-now';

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
    critical.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'out' ? -1 : 1;
      return (a.velocity.daysOfCover ?? Infinity) - (b.velocity.daysOfCover ?? Infinity);
    });
    const unitsOut7d = movements.reduce((sum, m) => (m.delta < 0 && m.created_at >= now - WEEK ? sum - m.delta : sum), 0);
    return { isLoading, totalItems: items.length, lowStock, outOfStock, unitsOut7d, critical };
  }, [items, movements, now, isLoading]);
}
