import { z } from 'zod';
import { ItemSchema } from './item';
import { EpochMsSchema } from './primitives';
import { StockStatusSchema } from './stock';

// ---------------------------------------------------------------------------
// GET /api/v1/reports/low-stock
// ---------------------------------------------------------------------------

export const LowStockEntrySchema = z.object({
  /** Authoritative server copy (server `current_stock`). */
  item: ItemSchema,
  status: StockStatusSchema.exclude(['healthy']),
  /** Units removed (negative deltas) in the window, by client time. */
  units_out: z.int().nonnegative(),
  /** Units removed per day, oldest → newest (`window_days` buckets). */
  daily_out: z.array(z.int().nonnegative()),
  velocity_per_day: z.number().nonnegative(),
  /** Days until stock runs out at the current rate; null when nothing is moving. */
  days_of_cover: z.number().nonnegative().nullable(),
});
export type LowStockEntry = z.infer<typeof LowStockEntrySchema>;

/**
 * Active items at or below `min_stock_threshold` (see `stockStatus`), out of stock first,
 * then soonest to run out.
 */
export const LowStockReportResponseSchema = z.object({
  generated_at: EpochMsSchema,
  window_days: z.int().positive(),
  /** Active (non-deleted) items considered. */
  total_items: z.int().nonnegative(),
  items: z.array(LowStockEntrySchema),
});
export type LowStockReportResponse = z.infer<typeof LowStockReportResponseSchema>;
