import { z } from 'zod';
import type { Item } from './item';
import type { StockMovement } from './stock-movement';

/**
 * Stock status rules shared by the mobile UI (list, Insights), the server report
 * (`GET /reports/low-stock`) and the low-stock push trigger, so every surface agrees.
 *
 * An item is LOW once it reaches its minimum (`current_stock <= min_stock_threshold`):
 * the threshold is the lowest acceptable level, so hitting it is already the alert.
 * Zero or negative stock is OUT (negative counts are recorded, then fixed by an AUDIT).
 */
export const StockStatusSchema = z.enum(['healthy', 'low', 'out']);
export const StockStatus = StockStatusSchema.enum;
export type StockStatus = z.infer<typeof StockStatusSchema>;

export function stockStatus(item: Pick<Item, 'current_stock' | 'min_stock_threshold'>): StockStatus {
  if (item.current_stock <= 0) return 'out';
  if (item.current_stock <= item.min_stock_threshold) return 'low';
  return 'healthy';
}

const SEVERITY: Record<StockStatus, number> = { healthy: 0, low: 1, out: 2 };

/** True when `next` is a worse status than `previous` (healthy → low, healthy/low → out). */
export function stockStatusWorsened(previous: StockStatus, next: StockStatus): boolean {
  return SEVERITY[next] > SEVERITY[previous];
}

/** Consumption velocity window used everywhere (Insights, report, alerts). */
export const VELOCITY_WINDOW_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface Velocity {
  /** Units removed per day, averaged over the window. */
  perDay: number;
  /** Units removed per day, oldest → newest. */
  daily: number[];
  /** Total units removed in the window. */
  unitsOut: number;
  /** Days until stock runs out at the current rate; null when nothing is moving. */
  daysOfCover: number | null;
}

/**
 * Outflow velocity over the last `days` days, from the movement ledger (by client time).
 * Every negative delta counts as outflow (SALE, DAMAGE, a negative AUDIT); restocks are ignored.
 */
export function outflowVelocity(
  item: Pick<Item, 'id' | 'current_stock'>,
  movements: readonly Pick<StockMovement, 'item_id' | 'delta' | 'created_at'>[],
  now: number,
  days = VELOCITY_WINDOW_DAYS,
): Velocity {
  const start = now - days * DAY_MS;
  const daily = Array.from({ length: days }, () => 0);
  for (const movement of movements) {
    if (movement.item_id !== item.id || movement.delta >= 0 || movement.created_at < start) continue;
    const bucket = Math.min(Math.floor((movement.created_at - start) / DAY_MS), days - 1);
    daily[bucket] = (daily[bucket] ?? 0) - movement.delta;
  }
  const unitsOut = daily.reduce((sum, units) => sum + units, 0);
  const perDay = unitsOut / days;
  return {
    perDay,
    daily,
    unitsOut,
    daysOfCover: perDay > 0 ? Math.max(item.current_stock, 0) / perDay : null,
  };
}

/** Restock priority: out of stock first, then whoever runs out soonest. */
export function compareRestockPriority(
  a: { status: StockStatus; daysOfCover: number | null },
  b: { status: StockStatus; daysOfCover: number | null },
): number {
  if (a.status !== b.status) return SEVERITY[b.status] - SEVERITY[a.status];
  return (a.daysOfCover ?? Infinity) - (b.daysOfCover ?? Infinity);
}
