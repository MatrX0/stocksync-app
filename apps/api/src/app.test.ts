import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { loadEnv } from './config/env';

describe('api', () => {
  const appPromise = buildApp({ LOG_LEVEL: 'silent' });
  afterAll(async () => (await appPromise).close());

  it('GET /health returns ok', async () => {
    const app = await appPromise;
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok' });
  });

  it('rejects an invalid PORT', () => {
    expect(() => loadEnv({ PORT: 'not-a-port' })).toThrow(/Invalid environment/);
  });
});
