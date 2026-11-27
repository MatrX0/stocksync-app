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

export const SyncPushResponseSchema = z.object({
  server_time: EpochMsSchema,
  results: z.array(SyncOperationResultSchema),
});
export type SyncPushResponse = z.infer<typeof SyncPushResponseSchema>;

// ---------------------------------------------------------------------------
// GET /api/v1/sync/pull?since={epochMs}
// ---------------------------------------------------------------------------

export const SyncPullQuerySchema = z.object({
  since: z.coerce.number().int().nonnegative(),
});
export type SyncPullQuery = z.infer<typeof SyncPullQuerySchema>;

/** Everything modified after `since`, including soft-deleted items (`deleted_at` set). */
export const SyncPullResponseSchema = z.object({
  server_time: EpochMsSchema,
  items: z.array(ItemSchema),
  movements: z.array(StockMovementSchema),
});
export type SyncPullResponse = z.infer<typeof SyncPullResponseSchema>;
