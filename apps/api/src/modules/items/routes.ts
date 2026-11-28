import { UploadUrlRequestSchema } from '@stocksync/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { SyncService } from '../../services/sync-service';
import { createUploadUrl, type UploadUrlSigner } from '../../services/upload-url-service';

export function itemRoutes(service: SyncService, signer: UploadUrlSigner, clock: () => number): FastifyPluginAsync {
  return async (app) => {
    /** Signed URL for a direct item-image upload to Firebase Storage (no file bytes pass through the API). */
    app.post('/items/upload-url', async (request, reply) => {
      const body = UploadUrlRequestSchema.parse(request.body);
      const item = await service.getItem(body.item_id);
      if (!item || item.deleted_at !== null) {
        return reply.code(404).send({ error: 'not_found', message: `Item ${body.item_id} not found` });
      }
      return reply.code(201).send(await createUploadUrl(signer, body, clock()));
    });
  };
}
