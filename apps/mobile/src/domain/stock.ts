import type { Item, MovementReason, StockMovement } from '@stocksync/shared';
import type { Tone } from '@/theme/tokens';

export type StockStatus = 'healthy' | 'low' | 'out';

export function stockStatus(item: Pick<Item, 'current_stock' | 'min_stock_threshold'>): StockStatus {
  if (item.current_stock <= 0) return 'out';
  if (item.current_stock <= item.min_stock_threshold) return 'low';
  return 'healthy';
}

export const STOCK_STATUS_TONE: Record<StockStatus, Tone> = {
  healthy: 'synced',
  low: 'pending',
  out: 'failed',
};

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  healthy: 'In stock',
  low: 'Low stock',
  out: 'Out of stock',
};

/**
 * Stock bar geometry. The bar's full width is 3× the low-stock threshold, so the
 * threshold marker always sits at the same place (one third) on every card.
 */
export function stockGauge(item: Pick<Item, 'current_stock' | 'min_stock_threshold'>) {
  const scale = Math.max(item.min_stock_threshold * 3, 1);
  return {
    fill: Math.min(Math.max(item.current_stock / scale, 0), 1),
    threshold: Math.min(item.min_stock_threshold / scale, 1),
  };
}

export const MOVEMENT_REASON_LABEL: Record<MovementReason, string> = {
  SALE: 'Sale',
  RESTOCK: 'Restock',
  DAMAGE: 'Damage',
  AUDIT: 'Audit',
};

/** Reason pre-selected for a delta until the user picks one explicitly. */
export function suggestedReason(delta: number): MovementReason {
  return delta > 0 ? 'RESTOCK' : 'SALE';
}

export interface AdjustmentPreview {
  current: number;
  next: number;
  delta: number;
  nextStatus: StockStatus;
  /** Negative stock is allowed (physical reality wins) but flagged for audit (ADR-002). */
  goesNegative: boolean;
  /** DAMAGE only ever removes stock. */
  reasonConflict: boolean;
}

export function previewAdjustment(
  item: Pick<Item, 'current_stock' | 'min_stock_threshold'>,
  delta: number,
  reason: MovementReason,
): AdjustmentPreview {
  const next = item.current_stock + delta;
  return {
    current: item.current_stock,
    next,
    delta,
    nextStatus: stockStatus({ current_stock: next, min_stock_threshold: item.min_stock_threshold }),
    goesNegative: next < 0,
    reasonConflict: reason === 'DAMAGE' && delta > 0,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface Velocity {
  /** Units removed per day, averaged over the window. */
  perDay: number;
  /** Units removed per day, oldest → newest. */
  daily: number[];
  /** Days until stock runs out at the current rate; null when nothing is moving. */
  daysOfCover: number | null;
}

/** Outflow velocity over the last `days` days, from the movement ledger. */
export function outflowVelocity(
  item: Pick<Item, 'id' | 'current_stock'>,
  movements: readonly StockMovement[],
  now: number,
  days = 7,
): Velocity {
  const start = now - days * DAY_MS;
  const daily = Array.from({ length: days }, () => 0);
  for (const movement of movements) {
    if (movement.item_id !== item.id || movement.delta >= 0 || movement.created_at < start) continue;
    const bucket = Math.min(Math.floor((movement.created_at - start) / DAY_MS), days - 1);
    daily[bucket] = (daily[bucket] ?? 0) - movement.delta;
  }
  const total = daily.reduce((sum, units) => sum + units, 0);
  const perDay = total / days;
  return {
    perDay,
    daily,
    daysOfCover: perDay > 0 ? Math.max(item.current_stock, 0) / perDay : null,
  };
}
