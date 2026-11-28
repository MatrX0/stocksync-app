import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { Env } from './config/env';
import { createAuthenticate, type TokenVerifier } from './middleware/auth';
import { auditRoutes } from './modules/audit/routes';
import { healthRoutes } from './modules/health/routes';
import { itemRoutes } from './modules/items/routes';
import { meRoutes } from './modules/me/routes';
import { pushTokenRoutes } from './modules/push-tokens/routes';
import { reportRoutes } from './modules/reports/routes';
import { syncRoutes } from './modules/sync/routes';
import {
  MemoryPushTokenStore,
  noopNotifier,
  type LowStockNotifier,
  type PushTokenStore,
} from './services/low-stock-alerts';
import { ReportService } from './services/report-service';
import { SyncService } from './services/sync-service';
import type { SyncStore } from './services/sync-store';
import type { UploadUrlSigner } from './services/upload-url-service';

export interface AppDeps {
  logLevel: Env['LOG_LEVEL'];
  verifier: TokenVerifier;
  store: SyncStore;
  signer: UploadUrlSigner;
  clock?: () => number;
  /** Low-stock push hook (FCM in production). Defaults to a no-op. */
  notifier?: LowStockNotifier | ((log: FastifyInstance['log']) => LowStockNotifier);
  /** FCM device tokens. Defaults to an in-memory store. */
  pushTokens?: PushTokenStore;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const clock = deps.clock ?? Date.now;
  const app = Fastify({ logger: { level: deps.logLevel }, bodyLimit: 1024 * 1024 });
  const notifier = typeof deps.notifier === 'function' ? deps.notifier(app.log) : (deps.notifier ?? noopNotifier);
  // Alerts are fire-and-forget after the sync transaction: a failure is logged, never surfaced to the device.
  const safeNotifier: LowStockNotifier = {
    notify: (alerts) =>
      notifier.notify(alerts).catch((error: unknown) => app.log.warn({ err: error }, 'low-stock notifier failed')),
  };
  const service = new SyncService(deps.store, clock, safeNotifier);
  const reports = new ReportService(deps.store, clock);
  const pushTokens = deps.pushTokens ?? new MemoryPushTokenStore();

  app.decorateRequest('user', null as never);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'invalid_request',
        message: 'Request failed validation',
        issues: error.issues.map((issue) => ({
          path: issue.path.filter((segment): segment is string | number => typeof segment !== 'symbol'),
          message: issue.message,
        })),
      });
    }
    const status = typeof (error as { statusCode?: unknown }).statusCode === 'number' ? (error as { statusCode: number }).statusCode : 500;
    if (status >= 500) request.log.error({ err: error }, 'request failed');
    return reply.code(status).send({
      error: status >= 500 ? 'internal' : 'bad_request',
      message: status >= 500 ? 'Internal server error' : (error as Error).message,
    });
  });

  await app.register(healthRoutes);

  // Everything under /api/v1 requires a verified Firebase ID token.
  await app.register(
    async (api) => {
      api.addHook('preHandler', createAuthenticate(deps.verifier));
      await api.register(meRoutes);
      await api.register(syncRoutes(service));
      await api.register(auditRoutes(service));
      await api.register(itemRoutes(service, deps.signer, clock));
      await api.register(reportRoutes(reports));
      await api.register(pushTokenRoutes(pushTokens, clock));
    },
    { prefix: '/api/v1' },
  );

  return app;
}
