import { SYNC_PUSH_MAX_BATCH, SyncPullQuerySchema, SyncPushRequestSchema } from '@stocksync/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { UnaddressableOperationError, type SyncService } from '../../services/sync-service';

/**
 * Envelope only: operations are validated one by one inside the service, so a single
 * malformed operation is REJECTED on its own instead of failing the whole batch.
 */
const PushEnvelopeSchema = z.object({
  device_id: SyncPushRequestSchema.shape.device_id,
  operations: z.array(z.unknown()).min(1).max(SYNC_PUSH_MAX_BATCH),
});

export function syncRoutes(service: SyncService): FastifyPluginAsync {
  return async (app) => {
    app.post('/sync/push', async (request, reply) => {
      const body = PushEnvelopeSchema.parse(request.body);
      try {
        return await service.push(body.operations, { uid: request.user.uid, deviceId: body.device_id });
      } catch (error) {
        if (error instanceof UnaddressableOperationError) {
          return reply.code(400).send({ error: 'invalid_request', message: error.message });
        }
        throw error;
      }
    });

    app.get('/sync/pull', async (request) => {
      const query = SyncPullQuerySchema.parse(request.query);
      // Targeted reconcile pull (after a discarded outbox entry): those items only, cursor unchanged.
      if (query.item_ids) return service.pullItems(query.item_ids, query.since);
      return service.pull(query.since, query.limit);
    });
  };
}
