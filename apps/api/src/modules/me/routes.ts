import type { FastifyPluginAsync } from 'fastify';

/** The verified caller: uid and role (from Custom Claims). */
export const meRoutes: FastifyPluginAsync = async (app) => {
  app.get('/me', async (request) => request.user);
};
