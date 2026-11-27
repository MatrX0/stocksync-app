import { z } from 'zod';
import { EpochMsSchema, UuidSchema } from './primitives';

export const ITEM_LIMITS = {
  skuMax: 64,
  barcodeMax: 128,
  nameMax: 200,
  categoryMax: 100,
  defaultMinStockThreshold: 5,
} as const;

const SkuSchema = z.string().trim().min(1, 'SKU is required').max(ITEM_LIMITS.skuMax);
const NameSchema = z.string().trim().min(1, 'Name is required').max(ITEM_LIMITS.nameMax);
const CategorySchema = z
  .string()
  .trim()
  .min(1, 'Category is required')
  .max(ITEM_LIMITS.categoryMax);
const ThresholdSchema = z
  .int('Threshold must be a whole number')
  .nonnegative('Threshold cannot be negative');

/** Full item record, mirrors the `items` table (SQLite) and `/items/{id}` (Firestore). */
export const ItemSchema = z.object({
  id: UuidSchema,
  sku: SkuSchema,
  barcode: z.string().trim().min(1).max(ITEM_LIMITS.barcodeMax).nullable(),
  name: NameSchema,
  category: CategorySchema,
  /** Optimistic local projection. Never sent to the server (Delta Ledger, ADR-002). */
  current_stock: z.int(),
  min_stock_threshold: ThresholdSchema,
  version: z.int().positive(),
  updated_at: EpochMsSchema,
  deleted_at: EpochMsSchema.nullable(),
});
export type Item = z.infer<typeof ItemSchema>;

/**
 * Item metadata as transmitted in ITEM sync operations.
 * `current_stock` is intentionally omitted: clients must never send absolute stock counts.
 * Conflicts are resolved server-side with Last-Write-Wins on `updated_at`.
 */
export const ItemSyncPayloadSchema = ItemSchema.omit({ current_stock: true });
export type ItemSyncPayload = z.infer<typeof ItemSyncPayloadSchema>;

/** User-editable item fields (Add / Edit Item form). */
export const ItemInputSchema = z.object({
  sku: SkuSchema,
  barcode: z
    .string()
    .trim()
    .max(ITEM_LIMITS.barcodeMax)
    .nullish()
    .transform((value) => (value ? value : null)),
  name: NameSchema,
  category: CategorySchema,
  min_stock_threshold: ThresholdSchema.default(ITEM_LIMITS.defaultMinStockThreshold),
});
/** Shape accepted by `ItemInputSchema` (before defaults / transforms). */
export type ItemInputDraft = z.input<typeof ItemInputSchema>;
/** Normalized, validated item input. */
export type ItemInput = z.output<typeof ItemInputSchema>;
