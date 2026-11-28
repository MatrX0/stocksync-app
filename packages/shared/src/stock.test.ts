import { describe, expect, it } from 'vitest';
import { DEMO_CATALOG, demoHistory, demoOpeningMovement, ean13 } from './demo-catalog';
import { LowStockReportResponseSchema } from './reports';
import { compareRestockPriority, outflowVelocity, stockStatus, stockStatusWorsened } from './stock';
import { SyncPullQuerySchema } from './sync';

const DAY = 86_400_000;
const NOW = 1_764_280_000_000;
const A = '3b241101-e2bb-4255-8caf-4136c566a962';
const B = '9c858901-8a57-4791-81fe-4c455b099bc9';

describe('stock status rule (shared by UI, report and alerts)', () => {
  it('is LOW at or below the threshold, OUT at zero or below', () => {
    expect(stockStatus({ current_stock: 6, min_stock_threshold: 5 })).toBe('healthy');
    expect(stockStatus({ current_stock: 5, min_stock_threshold: 5 })).toBe('low');
    expect(stockStatus({ current_stock: 0, min_stock_threshold: 5 })).toBe('out');
    expect(stockStatus({ current_stock: -2, min_stock_threshold: 0 })).toBe('out');
  });

  it('only reports a worsening transition', () => {
    expect(stockStatusWorsened('healthy', 'low')).toBe(true);
    expect(stockStatusWorsened('low', 'out')).toBe(true);
    expect(stockStatusWorsened('low', 'low')).toBe(false);
    expect(stockStatusWorsened('out', 'low')).toBe(false);
  });

  it('computes 7-day outflow velocity and orders restock priority', () => {
    const m = (delta: number, daysAgo: number) => ({ item_id: 'x', delta, created_at: NOW - daysAgo * DAY });
    const v = outflowVelocity({ id: 'x', current_stock: 21 }, [m(-7, 1.5), m(-7, 3.5), m(50, 2), m(-100, 9)], NOW);
    expect(v).toMatchObject({ perDay: 2, unitsOut: 14 });
    expect(v.daysOfCover).toBeCloseTo(10.5);

    const rows = [
      { status: 'low' as const, daysOfCover: 9 },
      { status: 'low' as const, daysOfCover: null },
      { status: 'out' as const, daysOfCover: null },
      { status: 'low' as const, daysOfCover: 2 },
    ];
    expect(rows.sort(compareRestockPriority).map((r) => `${r.status}:${r.daysOfCover}`)).toEqual([
      'out:null',
      'low:2',
      'low:9',
      'low:null',
    ]);
  });
});

describe('targeted reconcile pull query', () => {
  it('parses, trims and de-duplicates item_ids', () => {
    expect(SyncPullQuerySchema.parse({ item_ids: `${A}, ${B},${A}` }).item_ids).toEqual([A, B]);
    expect(SyncPullQuerySchema.parse({}).item_ids).toBeUndefined();
  });

  it('rejects non-UUIDs and oversize lists', () => {
    expect(SyncPullQuerySchema.safeParse({ item_ids: 'nope' }).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => `3b241101-e2bb-4255-8caf-${String(i).padStart(12, '0')}`).join(',');
    expect(SyncPullQuerySchema.safeParse({ item_ids: many }).success).toBe(false);
  });
});

describe('demo catalog', () => {
  it('has 15 unique SKUs and valid EAN-13 barcodes', () => {
    expect(DEMO_CATALOG).toHaveLength(15);
    expect(new Set(DEMO_CATALOG.map((r) => r.sku)).size).toBe(15);
    expect(ean13('869000104201')).toMatch(/^\d{13}$/);
  });

  it('history + opening movement always add up to the target stock', () => {
    const history = demoHistory(NOW);
    expect(demoHistory(NOW)).toEqual(history); // deterministic
    for (const row of DEMO_CATALOG) {
      const opening = demoOpeningMovement(row.sku, row.stock, history, NOW);
      const net = history.filter((m) => m.sku === row.sku).reduce((s, m) => s + m.delta, 0) + (opening?.delta ?? 0);
      expect(net).toBe(row.stock);
      expect(history.every((m) => m.created_at < NOW && m.delta !== 0)).toBe(true);
    }
  });
});

describe('low-stock report contract', () => {
  it('accepts a well-formed report', () => {
    const report = {
      generated_at: NOW,
      window_days: 7,
      total_items: 1,
      items: [
        {
          item: {
            id: A,
            sku: 'ELK-0107',
            barcode: null,
            name: 'Breaker',
            category: 'Electrical',
            current_stock: 9,
            min_stock_threshold: 12,
            version: 1,
            updated_at: 1,
            deleted_at: null,
          },
          status: 'low',
          units_out: 14,
          daily_out: [2, 2, 2, 2, 2, 2, 2],
          velocity_per_day: 2,
          days_of_cover: 4.5,
        },
      ],
    };
    expect(LowStockReportResponseSchema.parse(report).items).toHaveLength(1);
    expect(LowStockReportResponseSchema.safeParse({ ...report, items: [{ ...report.items[0], status: 'healthy' }] }).success).toBe(
      false,
    );
  });
});
