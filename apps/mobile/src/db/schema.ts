import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type {
  Item,
  MovementReason,
  StockMovement,
  SyncAction,
  SyncEntityType,
  SyncQueueEntry,
  SyncStatus,
} from '@stocksync/shared';

// Column names are snake_case in both SQL and TypeScript so that rows match the
// shared contracts in @stocksync/shared 1:1 (see the compile-time checks below).
// Only `import type` is used from @stocksync/shared so drizzle-kit can load this file standalone.

export const items = sqliteTable(
  'items',
  {
    id: text('id').primaryKey(),
    sku: text('sku').notNull(),
    barcode: text('barcode'),
    name: text('name').notNull(),
    category: text('category').notNull(),
    current_stock: integer('current_stock').notNull().default(0),
    min_stock_threshold: integer('min_stock_threshold').notNull().default(5),
    version: integer('version').notNull().default(1),
    updated_at: integer('updated_at').notNull(),
    deleted_at: integer('deleted_at'),
  },
  (t) => [
    // SKU is unique among *active* items, so a soft-deleted item frees its SKU.
    uniqueIndex('items_sku_active_unique').on(t.sku).where(sql`deleted_at IS NULL`),
    index('items_barcode_idx').on(t.barcode),
    index('items_updated_at_idx').on(t.updated_at),
  ],
);

export const stockMovements = sqliteTable(
  'stock_movements',
  {
    id: text('id').primaryKey(),
    item_id: text('item_id')
      .notNull()
      .references(() => items.id),
    delta: integer('delta').notNull(),
    reason: text('reason').$type<MovementReason>().notNull(),
    user_id: text('user_id').notNull(),
    device_id: text('device_id').notNull(),
    created_at: integer('created_at').notNull(),
    synced_at: integer('synced_at'),
  },
  (t) => [index('stock_movements_item_created_idx').on(t.item_id, t.created_at)],
);

export const syncQueue = sqliteTable(
  'sync_queue',
  {
    id: text('id').primaryKey(),
    entity_type: text('entity_type').$type<SyncEntityType>().notNull(),
    action: text('action').$type<SyncAction>().notNull(),
    payload: text('payload').notNull(),
    status: text('status').$type<SyncStatus>().notNull().default('PENDING'),
    retry_count: integer('retry_count').notNull().default(0),
    last_error: text('last_error'),
    created_at: integer('created_at').notNull(),
  },
  // FIFO order is insertion order (rowid), not created_at: the device clock can jump
  // backwards, but causal order (CREATE before UPDATE) must be preserved. SQLite index
  // entries are ordered by rowid within each key, so this index also serves FIFO scans.
  (t) => [index('sync_queue_status_idx').on(t.status)],
);

/**
 * Small key/value table for sync bookkeeping (pull cursor, last successful sync).
 * Lives in SQLite — not AsyncStorage — so the cursor commits in the SAME transaction as
 * the pulled rows: a crash can never advance the cursor past data that was not stored.
 */
export const syncState = sqliteTable('sync_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export type ItemRow = typeof items.$inferSelect;
export type StockMovementRow = typeof stockMovements.$inferSelect;
export type SyncQueueRow = typeof syncQueue.$inferSelect;

// --- Compile-time contract checks: SQLite rows must match the shared DTOs exactly. ---
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export const schemaMatchesContracts: [
  Exact<ItemRow, Item>,
  Exact<StockMovementRow, StockMovement>,
  Exact<SyncQueueRow, SyncQueueEntry>,
] = [true, true, true];
