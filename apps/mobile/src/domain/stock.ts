import { stockStatus, type Item, type MovementReason, type StockStatus } from '@stocksync/shared';
import type { Tone } from '@/theme/tokens';

// The status rule and 7-day velocity live in @stocksync/shared so the app, the server
// low-stock report and the push alerts can never disagree on what "low" means.
export { compareRestockPriority, outflowVelocity, stockStatus, VELOCITY_WINDOW_DAYS } from '@stocksync/shared';
export type { StockStatus, Velocity } from '@stocksync/shared';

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
