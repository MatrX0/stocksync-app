import { z } from 'zod';
import { ItemSchema } from './item';
import { EpochMsSchema, UuidSchema } from './primitives';
import { StockMovementSchema } from './stock-movement';

/** Error body returned by every API endpoint on 4xx/5xx. */
export const ApiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
  /** Zod issues for 400 responses. */
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() })).optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

// ---------------------------------------------------------------------------
// GET /api/v1/audit/:itemId
// ---------------------------------------------------------------------------

export const AUDIT_MAX_MOVEMENTS = 500;

export const AuditParamsSchema = z.object({ itemId: UuidSchema });

/** Full movement history of one item, newest first (by client time). */
export const AuditResponseSchema = z.object({
  item: ItemSchema,
  movements: z.array(StockMovementSchema),
  /** True when the history was cut at AUDIT_MAX_MOVEMENTS. */
  truncated: z.boolean(),
});
export type AuditResponse = z.infer<typeof AuditResponseSchema>;

// ---------------------------------------------------------------------------
// POST /api/v1/items/upload-url
// ---------------------------------------------------------------------------

export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const UPLOAD_URL_TTL_MS = 15 * 60 * 1000;

export const UploadUrlRequestSchema = z.object({
  item_id: UuidSchema,
  content_type: z.enum(IMAGE_CONTENT_TYPES),
});
export type UploadUrlRequest = z.infer<typeof UploadUrlRequestSchema>;

/**
 * V4 signed URL for a direct `PUT` to Firebase Storage. The client must send the same
 * `Content-Type` header it requested; the URL expires at `expires_at`.
 */
export const UploadUrlResponseSchema = z.object({
  upload_url: z.url(),
  method: z.literal('PUT'),
  object_path: z.string().min(1),
  content_type: z.enum(IMAGE_CONTENT_TYPES),
  expires_at: EpochMsSchema,
});
export type UploadUrlResponse = z.infer<typeof UploadUrlResponseSchema>;
