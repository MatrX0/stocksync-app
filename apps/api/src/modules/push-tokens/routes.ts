import { PushTokenRegisterRequestSchema, type PushTokenRegisterResponse } from '@stocksync/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { PushTokenStore } from '../../services/low-stock-alerts';

export function pushTokenRoutes(tokens: PushTokenStore, clock: () => number): FastifyPluginAsync {
  return async (app) => {
    /**
     * Registers (or refreshes) this device's FCM token for low-stock alerts.
     * Idempotent: the same token re-registered just moves `updated_at`.
     */
    app.post('/push-tokens', async (request): Promise<PushTokenRegisterResponse> => {
      const body = PushTokenRegisterRequestSchema.parse(request.body);
      const updatedAt = clock();
      await tokens.upsert({ ...body, uid: request.user.uid, updated_at: updatedAt });
      return { registered: true, updated_at: updatedAt };
    });
  };
}
