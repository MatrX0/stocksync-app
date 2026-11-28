import { describe, expect, it, vi } from 'vitest';
import { createHttpSyncApi, SyncApiError } from './api-client';

const pullBody = { server_time: 5, items: [], movements: [], cursor: 5, has_more: false };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function client(responses: Array<Response | Error>) {
  const tokens: boolean[] = [];
  const fetchImpl = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    if (next instanceof Error) throw next;
    return next;
  });
  const api = createHttpSyncApi({
    baseUrl: 'http://api.test/api/v1/',
    getToken: async (force) => {
      tokens.push(force);
      return force ? 'fresh-token' : 'cached-token';
    },
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  return { api, fetchImpl, tokens };
}

const kindOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(SyncApiError);
  return { kind: (error as SyncApiError).kind, retryable: (error as SyncApiError).retryable };
};

describe('HTTP sync client', () => {
  it('sends a bearer token and parses the response with the shared schema', async () => {
    const { api, fetchImpl } = client([json(200, pullBody)]);
    await expect(api.pull(42, 500)).resolves.toEqual(pullBody);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://api.test/api/v1/sync/pull?since=42&limit=500');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer cached-token');
  });

  it('refreshes the ID token once on 401, then gives up as an auth error', async () => {
    const ok = client([json(401, { error: 'unauthorized', message: 'expired' }), json(200, pullBody)]);
    await expect(ok.api.pull(0, 1)).resolves.toEqual(pullBody);
    expect(ok.tokens).toEqual([false, true]);

    const denied = client([json(401, {}), json(401, {})]);
    expect(await kindOf(denied.api.pull(0, 1))).toEqual({ kind: 'auth', retryable: false });
  });

  it('classifies failures: network / 5xx / 429 / bad body retry, other 4xx do not', async () => {
    expect(await kindOf(client([new TypeError('Network request failed')]).api.pull(0, 1))).toEqual({
      kind: 'network',
      retryable: true,
    });
    expect(await kindOf(client([json(503, { error: 'internal', message: 'down' })]).api.pull(0, 1))).toEqual({
      kind: 'server',
      retryable: true,
    });
    expect(await kindOf(client([json(429, {})]).api.pull(0, 1))).toMatchObject({ retryable: true });
    expect(await kindOf(client([json(200, { unexpected: true })]).api.pull(0, 1))).toEqual({
      kind: 'contract',
      retryable: true,
    });
    const rejected = await client([json(400, { error: 'invalid_request', message: 'device_id required' })])
      .api.pull(0, 1)
      .catch((e: SyncApiError) => e);
    expect(rejected).toMatchObject({ kind: 'rejected', retryable: false, status: 400 });
    expect((rejected as SyncApiError).message).toMatch(/device_id required/);
  });
});
