import type { StockMovement } from '@stocksync/shared';
import { describe, expect, it } from 'vitest';
import { formatDelta, formatRelative } from './format';
import { debounceScan, type LastScan } from './scan-debounce';
import { outflowVelocity, previewAdjustment, stockGauge, stockStatus } from './stock';

const DAY = 86_400_000;
const NOW = 1_764_280_000_000;

describe('stock domain', () => {
  it('classifies stock status against the threshold', () => {
    expect(stockStatus({ current_stock: 0, min_stock_threshold: 5 })).toBe('out');
    expect(stockStatus({ current_stock: -3, min_stock_threshold: 5 })).toBe('out');
    expect(stockStatus({ current_stock: 5, min_stock_threshold: 5 })).toBe('low');
    expect(stockStatus({ current_stock: 6, min_stock_threshold: 5 })).toBe('healthy');
  });

  it('places the threshold marker at one third of the bar', () => {
    expect(stockGauge({ current_stock: 10, min_stock_threshold: 10 })).toEqual({ fill: 1 / 3, threshold: 1 / 3 });
    expect(stockGauge({ current_stock: 500, min_stock_threshold: 10 }).fill).toBe(1);
    expect(stockGauge({ current_stock: -4, min_stock_threshold: 10 }).fill).toBe(0);
  });

  it('previews an adjustment and flags negative stock and DAMAGE with a positive delta', () => {
    expect(previewAdjustment({ current_stock: 50, min_stock_threshold: 10 }, -5, 'SALE')).toMatchObject({
      current: 50,
      next: 45,
      nextStatus: 'healthy',
      goesNegative: false,
      reasonConflict: false,
    });
    expect(previewAdjustment({ current_stock: 2, min_stock_threshold: 10 }, -5, 'SALE').goesNegative).toBe(true);
    expect(previewAdjustment({ current_stock: 2, min_stock_threshold: 10 }, 3, 'DAMAGE').reasonConflict).toBe(true);
  });

  it('computes 7-day outflow velocity from the ledger, ignoring restocks and old movements', () => {
    const movement = (delta: number, daysAgo: number): StockMovement => ({
      id: crypto.randomUUID(),
      item_id: 'a',
      delta,
      reason: delta < 0 ? 'SALE' : 'RESTOCK',
      user_id: 'u',
      device_id: 'd',
      created_at: NOW - daysAgo * DAY,
      synced_at: null,
    });
    const v = outflowVelocity({ id: 'a', current_stock: 21 }, [movement(-7, 1.5), movement(-7, 3.5), movement(50, 2), movement(-100, 9)], NOW);
    expect(v.perDay).toBe(2);
    expect(v.daily.reduce((a, b) => a + b, 0)).toBe(14);
    expect(v.daysOfCover).toBeCloseTo(10.5);
    expect(outflowVelocity({ id: 'b', current_stock: 3 }, [], NOW).daysOfCover).toBeNull();
  });

  it('debounces a barcode held in view, accepting it again only after 1.5 s out of view', () => {
    let last: LastScan | null = null;
    const scan = (code: string, at: number) => {
      const decision = debounceScan(last, code, at, 1500);
      last = decision.last;
      return decision.accept;
    };
    expect(scan('A', 0)).toBe(true);
    expect(scan('A', 400)).toBe(false); // still in view
    expect(scan('A', 1800)).toBe(false); // continuously seen: window extends
    expect(scan('B', 1900)).toBe(true); // a different code is immediate
    expect(scan('B', 3500)).toBe(true); // 1.6 s without a sighting
  });

  it('formats deltas with a true minus sign and relative times', () => {
    expect(formatDelta(-5)).toBe('−5');
    expect(formatDelta(12)).toBe('+12');
    expect(formatRelative(NOW - 10_000, NOW)).toBe('just now');
    expect(formatRelative(NOW - 5 * 60_000, NOW)).toBe('5 min ago');
  });
});
