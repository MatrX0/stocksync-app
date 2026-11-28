import { useMemo } from 'react';
import { useStore } from 'zustand';
import { outflowVelocity, stockStatus, type StockStatus, type Velocity } from '@/domain/stock';
import { mockBackend } from '@/mocks';
import type { MockState } from '@/mocks/mock-backend';
import type { Item } from '@stocksync/shared';

const DAY = 86_400_000;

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

const selectItems = (s: MockState) => s.items;
const selectMovements = (s: MockState) => s.movements;
const selectHydrated = (s: MockState) => s.hydrated;

/** Phase 3: aggregate queries over local SQLite (`items` + `stock_movements`). */
export function useInsights(): Insights {
  const items = useStore(mockBackend.store, selectItems);
  const movements = useStore(mockBackend.store, selectMovements);
  const hydrated = useStore(mockBackend.store, selectHydrated);

  return useMemo(() => {
    const now = Date.now();
    const active = items.filter((item) => item.deleted_at === null);
    const critical: CriticalItem[] = [];
    let lowStock = 0;
    let outOfStock = 0;
    for (const item of active) {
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
    const since = now - 7 * DAY;
    const unitsOut7d = movements.reduce(
      (sum, m) => (m.delta < 0 && m.created_at >= since ? sum - m.delta : sum),
      0,
    );
    return { isLoading: !hydrated, totalItems: active.length, lowStock, outOfStock, unitsOut7d, critical };
  }, [items, movements, hydrated]);
}
