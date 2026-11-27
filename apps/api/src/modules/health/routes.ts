import type { FastifyPluginAsync } from 'fastify';

export interface HealthResponse {
  status: 'ok';
  server_time: number;
}

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    server_time: Date.now(),
  }));
};
