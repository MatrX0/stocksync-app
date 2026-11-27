import Fastify, { type FastifyInstance } from 'fastify';
import type { Env } from './config/env';
import { healthRoutes } from './modules/health/routes';

export async function buildApp(env: Pick<Env, 'LOG_LEVEL'>): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: env.LOG_LEVEL } });

  await app.register(healthRoutes);
  // Phase 3: Firebase JWT middleware + /api/v1/sync/{push,pull} modules are registered here.

  return app;
}
