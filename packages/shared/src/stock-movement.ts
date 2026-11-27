import { z } from 'zod';
import { MovementReasonSchema } from './enums';
import { EpochMsSchema, UuidSchema } from './primitives';

/** Immutable stock ledger entry (ADR-002). `id` is the server-side idempotency key (ADR-004). */
export const StockMovementSchema = z.object({
  id: UuidSchema,
  item_id: UuidSchema,
  delta: z.int().refine((delta) => delta !== 0, 'delta must be non-zero'),
  reason: MovementReasonSchema,
  /** Firebase UID of the actor. */
  user_id: z.string().min(1),
  device_id: z.string().min(1),
  /** Client clock at the moment of the movement. */
  created_at: EpochMsSchema,
  /** Set once the server has acknowledged the movement. */
  synced_at: EpochMsSchema.nullable(),
});
export type StockMovement = z.infer<typeof StockMovementSchema>;

/**
 * Movement as transmitted in MOVEMENT sync operations.
 * `user_id` is derived server-side from the verified Firebase ID token and
 * `device_id` is sent once at the request level, so neither is trusted from the payload.
 */
export const MovementSyncPayloadSchema = StockMovementSchema.pick({
  id: true,
  item_id: true,
  delta: true,
  reason: true,
  created_at: true,
});
export type MovementSyncPayload = z.infer<typeof MovementSyncPayloadSchema>;
