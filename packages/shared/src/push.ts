import { z } from 'zod';
import { EpochMsSchema } from './primitives';

// ---------------------------------------------------------------------------
// POST /api/v1/push-tokens — register this device for low-stock alerts (FCM)
// ---------------------------------------------------------------------------

export const PushPlatformSchema = z.enum(['android', 'ios']);
export type PushPlatform = z.infer<typeof PushPlatformSchema>;

export const PushTokenRegisterRequestSchema = z.object({
  /** FCM registration token (native device token from the Firebase Messaging SDK). */
  token: z.string().trim().min(20).max(4096),
  platform: PushPlatformSchema,
  device_id: z.string().trim().min(1).max(128),
});
export type PushTokenRegisterRequest = z.infer<typeof PushTokenRegisterRequestSchema>;

export const PushTokenRegisterResponseSchema = z.object({
  registered: z.literal(true),
  updated_at: EpochMsSchema,
});
export type PushTokenRegisterResponse = z.infer<typeof PushTokenRegisterResponseSchema>;

/** Payload `data` of a low-stock FCM message (all values are strings, per FCM). */
export const LowStockAlertDataSchema = z.object({
  type: z.literal('LOW_STOCK'),
  item_id: z.string(),
  sku: z.string(),
  status: z.enum(['low', 'out']),
  current_stock: z.string(),
  min_stock_threshold: z.string(),
});
export type LowStockAlertData = z.infer<typeof LowStockAlertDataSchema>;
