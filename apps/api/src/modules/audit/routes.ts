import { AUDIT_MAX_MOVEMENTS, AuditParamsSchema } from '@stocksync/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { SyncService } from '../../services/sync-service';

export function auditRoutes(service: SyncService): FastifyPluginAsync {
  return async (app) => {
    /** Full movement history of one item (who, when, which device, why). */
    app.get('/audit/:itemId', async (request, reply) => {
      const { itemId } = AuditParamsSchema.parse(request.params);
      const audit = await service.audit(itemId, AUDIT_MAX_MOVEMENTS);
      if (!audit) return reply.code(404).send({ error: 'not_found', message: `Item ${itemId} not found` });
      return audit;
    });
  };
}
