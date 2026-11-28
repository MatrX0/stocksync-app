import type { Item, LowStockReportResponse } from '@stocksync/shared';
import { describe, expect, it } from 'vitest';
import { compareWithServer } from './stock-check';

const item = (sku: string, stock: number, threshold = 10): Item => ({
  id: `00000000-0000-4000-8000-${sku.padStart(12, '0')}`,
  sku,
  barcode: null,
  name: `Item ${sku}`,
  category: 'Test',
  current_stock: stock,
  min_stock_threshold: threshold,
  version: 1,
  updated_at: 1,
  deleted_at: null,
});

const report = (entries: { item: Item; status: 'low' | 'out' }[]): LowStockReportResponse => ({
  generated_at: 1,
  window_days: 7,
  total_items: 10,
  items: entries.map((e) => ({ ...e, units_out: 0, daily_out: [0, 0, 0, 0, 0, 0, 0], velocity_per_day: 0, days_of_cover: null })),
});

describe('compareWithServer', () => {
  it('agrees when local and server show the same low items and counts', () => {
    const low = item('1', 4);
    const result = compareWithServer([low, item('2', 50)], report([{ item: low, status: 'low' }]), new Set());
    expect(result).toEqual({ serverLow: 1, serverOut: 0, mismatches: [] });
  });

  it('flags differences, marking those explained by unsynced local changes', () => {
    const sold = item('1', 3); // server still at 12 (healthy) — the sale is not synced yet
    const restockedHere = item('2', 40);
    const behind = item('3', 9); // server says 0: another device sold out, not pulled yet
    const result = compareWithServer(
      [sold, restockedHere, behind],
      report([
        { item: { ...restockedHere, current_stock: 2 }, status: 'low' },
        { item: { ...behind, current_stock: 0 }, status: 'out' },
      ]),
      new Set([sold.id, restockedHere.id]),
    );
    expect(result.mismatches.map((m) => `${m.sku}:${m.localStatus}/${m.serverStatus}:${m.pending}`)).toEqual([
      '3:low/out:false',
      '1:low/healthy:true',
      '2:healthy/low:true',
    ]);
    expect(result.serverOut).toBe(1);
  });
});
