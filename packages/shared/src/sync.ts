import { z } from 'zod';
import {
  SyncActionSchema,
  SyncEntityTypeSchema,
  SyncResultStatusSchema,
  SyncStatusSchema,
} from './enums';
import { ItemSchema, ItemSyncPayloadSchema } from './item';
import { EpochMsSchema, UuidSchema } from './primitives';
import { MovementSyncPayloadSchema, StockMovementSchema } from './stock-movement';

/** Maximum number of operations accepted in a single `POST /sync/push` batch. */
export const SYNC_PUSH_MAX_BATCH = 100;

// ---------------------------------------------------------------------------
// Local outbox (mobile only)
// ---------------------------------------------------------------------------

/** Row of the mobile `sync_queue` table (Transactional Outbox, ADR-001). */
export const SyncQueueEntrySchema = z.object({
  id: UuidSchema,
  entity_type: SyncEntityTypeSchema,
  action: SyncActionSchema,
  /** JSON-serialized `ItemSyncPayload` or `MovementSyncPayload`. */
  payload: z.string().min(2),
  status: SyncStatusSchema,
  retry_count: z.int().nonnegative(),
  last_error: z.string().nullable(),
  created_at: EpochMsSchema,
});
export type SyncQueueEntry = z.infer<typeof SyncQueueEntrySchema>;

// ---------------------------------------------------------------------------
// Wire operations
// ---------------------------------------------------------------------------

export const ItemSyncOperationSchema = z
  .object({
    queue_id: UuidSchema,
    entity_type: z.literal('ITEM'),
    action: SyncActionSchema,
    payload: ItemSyncPayloadSchema,
  })
  .refine((op) => (op.action === 'DELETE') === (op.payload.deleted_at !== null), {
    message: 'ITEM DELETE operations (and only those) must carry a non-null deleted_at',
    path: ['payload', 'deleted_at'],
  });
export type ItemSyncOperation = z.infer<typeof ItemSyncOperationSchema>;

/** Movements are immutable ledger entries: CREATE is the only valid action. */
export const MovementSyncOperationSchema = z.object({
  queue_id: UuidSchema,
  entity_type: z.literal('MOVEMENT'),
  action: z.literal('CREATE'),
  payload: MovementSyncPayloadSchema,
});
export type MovementSyncOperation = z.infer<typeof MovementSyncOperationSchema>;

export const SyncOperationSchema = z.discriminatedUnion('entity_type', [
  ItemSyncOperationSchema,
  MovementSyncOperationSchema,
]);
export type SyncOperation = z.infer<typeof SyncOperationSchema>;

/**
 * Converts a persisted outbox row into a validated wire operation.
 * The row's `payload` column is untrusted JSON, so it is parsed with Zod (CLAUDE.md §6).
 */
export function toSyncOperation(entry: SyncQueueEntry): SyncOperation {
  let payload: unknown;
  try {
    payload = JSON.parse(entry.payload);
  } catch (cause) {
    throw new Error(`sync_queue entry ${entry.id} has a malformed JSON payload`, { cause });
  }
  return SyncOperationSchema.parse({
    queue_id: entry.id,
    entity_type: entry.entity_type,
    action: entry.action,
    payload,
  });
}

// ---------------------------------------------------------------------------
// POST /api/v1/sync/push
// ---------------------------------------------------------------------------

export const SyncPushRequestSchema = z.object({
  device_id: z.string().trim().min(1).max(128),
  operations: z.array(SyncOperationSchema).min(1).max(SYNC_PUSH_MAX_BATCH),
});
export type SyncPushRequest = z.infer<typeof SyncPushRequestSchema>;

export const SyncOperationResultSchema = z.object({
  queue_id: UuidSchema,
  status: SyncResultStatusSchema,
  /** Authoritative server stock after applying a MOVEMENT. */
  new_stock: z.int().optional(),
  /** Human-readable reason for STALE / REJECTED results. */
  error: z.string().optional(),
});
export type SyncOperationResult = z.infer<typeof SyncOperationResultSchema>;

export const SyncFailedItemSchema = z.object({
  queue_id: UuidSchema,
  reason: z.string(),
});
export type SyncFailedItem = z.infer<typeof SyncFailedItemSchema>;

/**
 * Per-operation results so one bad entry never blocks the valid ones.
 *
 * - `results` has one entry per operation the server *processed*, in request order.
 * - `synced_ids` — queue ids the client can drop from its outbox (APPLIED, ALREADY_APPLIED, STALE).
 * - `failed_items` — permanently rejected operations (REJECTED) with the reason.
 *
 * If the server hits a transient error mid-batch it stops (to keep FIFO order) and omits
 * the remaining operations from `results`; the client keeps them PENDING and retries.
 */
export const SyncPushResponseSchema = z.object({
  server_time: EpochMsSchema,
  results: z.array(SyncOperationResultSchema),
  synced_ids: z.array(UuidSchema),
  failed_items: z.array(SyncFailedItemSchema),
});
export type SyncPushResponse = z.infer<typeof SyncPushResponseSchema>;

// ---------------------------------------------------------------------------
// GET /api/v1/sync/pull?since={epochMs | ISO-8601}
// ---------------------------------------------------------------------------

export const SYNC_PULL_DEFAULT_LIMIT = 500;
export const SYNC_PULL_MAX_LIMIT = 1000;

/**
 * Pull cursor. JSON and SQLite use epoch ms (CLAUDE.md §6); an ISO-8601 timestamp is
 * also accepted at the query-string boundary and normalized to epoch ms. Omitted = 0
 * (full pull for a new device).
 */
export const SyncCursorSchema = z
  .union([z.string(), z.number()])
  .optional()
  .transform((value, ctx): number => {
    if (value === undefined || value === '') return 0;
    if (typeof value === 'number' || /^\d+$/.test(value)) {
      const ms = Number(value);
      if (Number.isSafeInteger(ms) && ms >= 0) return ms;
    } else {
      const ms = Date.parse(value);
      if (!Number.isNaN(ms) && /^\d{4}-\d{2}-\d{2}T/.test(value)) return ms;
    }
    ctx.addIssue({ code: 'custom', message: 'since must be epoch milliseconds or an ISO-8601 timestamp' });
    return z.NEVER;
  });

/** Max item ids in one targeted (reconcile) pull. */
export const SYNC_RECONCILE_MAX_ITEMS = 100;

/**
 * `item_ids=<uuid>,<uuid>` — targeted reconcile pull. Comma-separated in the query string,
 * normalized to a de-duplicated array.
 */
export const SyncPullItemIdsSchema = z
  .string()
  .optional()
  .transform((value) => (value ? [...new Set(value.split(',').map((id) => id.trim()).filter(Boolean))] : undefined))
  .pipe(z.array(UuidSchema).min(1).max(SYNC_RECONCILE_MAX_ITEMS).optional());

export const SyncPullQuerySchema = z.object({
  since: SyncCursorSchema,
  limit: z.coerce.number().int().min(1).max(SYNC_PULL_MAX_LIMIT).default(SYNC_PULL_DEFAULT_LIMIT),
  /**
   * Targeted reconcile pull: when set, the response holds the current server copy of
   * exactly these items (soft-deleted included; unknown ids are simply absent), no
   * movements, `cursor` = `since` and `has_more` = false. Clients use it to re-sync items
   * after discarding a failed outbox entry and must NOT advance their pull cursor with it.
   */
  item_ids: SyncPullItemIdsSchema,
});
export type SyncPullQuery = z.infer<typeof SyncPullQuerySchema>;

/**
 * Server changes at or after `since` (soft-deleted items included, `deleted_at` set).
 * Items carry the authoritative server `current_stock`.
 *
 * `cursor` is the value to send as `since` next time (server clock, never the device's).
 * The range is inclusive, so a page boundary never skips records that share a timestamp;
 * clients must upsert idempotently. `has_more` = call again immediately with `cursor`.
 */
export const SyncPullResponseSchema = z.object({
  server_time: EpochMsSchema,
  items: z.array(ItemSchema),
  movements: z.array(StockMovementSchema),
  cursor: EpochMsSchema,
  has_more: z.boolean(),
});
export type SyncPullResponse = z.infer<typeof SyncPullResponseSchema>;
