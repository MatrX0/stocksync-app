import { z } from 'zod';

/**
 * Each enum is exported three ways:
 * - `XSchema`  — Zod schema for validation
 * - `X`        — value object (`X.SALE === 'SALE'`) for use in code
 * - `type X`   — string literal union
 */

export const MovementReasonSchema = z.enum(['SALE', 'RESTOCK', 'DAMAGE', 'AUDIT']);
export const MovementReason = MovementReasonSchema.enum;
export type MovementReason = z.infer<typeof MovementReasonSchema>;

export const SyncEntityTypeSchema = z.enum(['ITEM', 'MOVEMENT']);
export const SyncEntityType = SyncEntityTypeSchema.enum;
export type SyncEntityType = z.infer<typeof SyncEntityTypeSchema>;

export const SyncActionSchema = z.enum(['CREATE', 'UPDATE', 'DELETE']);
export const SyncAction = SyncActionSchema.enum;
export type SyncAction = z.infer<typeof SyncActionSchema>;

/** Status of a local `sync_queue` row. Rows are removed once the server acknowledges them. */
export const SyncStatusSchema = z.enum(['PENDING', 'IN_PROGRESS', 'FAILED']);
export const SyncStatus = SyncStatusSchema.enum;
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

/** Role from Firebase Auth Custom Claims (`role`). A missing claim means `staff` (least privilege). */
export const UserRoleSchema = z.enum(['admin', 'staff']);
export const UserRole = UserRoleSchema.enum;
export type UserRole = z.infer<typeof UserRoleSchema>;

/**
 * Per-operation outcome returned by `POST /sync/push`.
 * - APPLIED          — mutation committed to Firestore.
 * - ALREADY_APPLIED  — idempotency hit (e.g. movement id already exists); nothing changed.
 * - STALE            — LWW rejected an item update because the server copy has a newer `updated_at`.
 * - REJECTED         — validation / authorization failure; must not be retried automatically.
 */
export const SyncResultStatusSchema = z.enum(['APPLIED', 'ALREADY_APPLIED', 'STALE', 'REJECTED']);
export const SyncResultStatus = SyncResultStatusSchema.enum;
export type SyncResultStatus = z.infer<typeof SyncResultStatusSchema>;
