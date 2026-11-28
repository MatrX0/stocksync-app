import {
  ApiErrorSchema,
  AuditResponseSchema,
  SyncPullResponseSchema,
  SyncPushResponseSchema,
  UploadUrlResponseSchema,
  type SyncOperation,
} from '@stocksync/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { loadEnv } from './config/env';
import { roleFromClaims } from './middleware/auth';
import { MemorySyncStore } from './services/memory-sync-store';
import type { SyncStore } from './services/sync-store';
import { fakeClock, fakeSigner, fakeVerifier, itemOp, itemPayload, movementOp, uuid } from './test/fixtures';

let app: FastifyInstance;

async function start(store: SyncStore = new MemorySyncStore()) {
  app = await buildApp({ logLevel: 'silent', verifier: fakeVerifier, store, signer: fakeSigner, clock: fakeClock().now });
  return app;
}

afterEach(async () => app?.close());

const auth = (uid = 'staff-1', role?: string) => ({ authorization: `Bearer test:${uid}${role ? `:${role}` : ''}` });

const pushReq = (operations: unknown[], uid = 'staff-1', deviceId = 'device-a') =>
  app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth(uid), payload: { device_id: deviceId, operations } });

describe('auth middleware', () => {
  it('leaves /health public', async () => {
    await start();
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
  });

  it('401s a missing or invalid bearer token on every /api/v1 route', async () => {
    await start();
    for (const url of ['/api/v1/me', '/api/v1/sync/pull', `/api/v1/audit/${uuid()}`]) {
      const missing = await app.inject({ method: 'GET', url });
      expect(missing.statusCode).toBe(401);
      expect(missing.headers['www-authenticate']).toMatch(/Bearer/);
      expect(ApiErrorSchema.parse(missing.json()).error).toBe('unauthorized');
      expect((await app.inject({ method: 'GET', url, headers: { authorization: 'Bearer nope' } })).statusCode).toBe(401);
    }
  });

  it('extracts uid and role from Custom Claims (missing/unknown role → staff)', async () => {
    await start();
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: auth('boss', 'admin') })).json()).toMatchObject({
      uid: 'boss',
      role: 'admin',
    });
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: auth('worker') })).json().role).toBe('staff');
    expect(roleFromClaims({ role: 'superuser' })).toBe('staff');
  });
});

describe('POST /api/v1/sync/push', () => {
  it('end to end: concurrent −5 and −3 pushes from two devices settle at −8, each applied once', async () => {
    await start();
    const item = itemPayload();
    await pushReq([itemOp('CREATE', item), movementOp(item.id, 50)]);

    const sale = movementOp(item.id, -5);
    const [a, b] = await Promise.all([pushReq([sale], 'u-a', 'dev-a'), pushReq([movementOp(item.id, -3)], 'u-b', 'dev-b')]);
    expect(a.statusCode).toBe(200);
    expect(SyncPushResponseSchema.parse(b.json()).results[0]?.status).toBe('APPLIED');

    // Device A never saw its response and retries: no double count.
    const retry = SyncPushResponseSchema.parse((await pushReq([sale], 'u-a', 'dev-a')).json());
    expect(retry.results[0]?.status).toBe('ALREADY_APPLIED');

    const audit = AuditResponseSchema.parse(
      (await app.inject({ method: 'GET', url: `/api/v1/audit/${item.id}`, headers: auth() })).json(),
    );
    expect(audit.item.current_stock).toBe(42);
    expect(audit.movements.map((m) => m.delta).sort((x, y) => x - y)).toEqual([-5, -3, 50]);
  });

  it('400s a malformed envelope with Zod issues, and an operation without a queue_id', async () => {
    await start();
    const noDevice = await app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth(), payload: { operations: [{}] } });
    expect(noDevice.statusCode).toBe(400);
    expect(ApiErrorSchema.parse(noDevice.json()).issues?.[0]?.path).toEqual(['device_id']);

    const empty = await app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth(), payload: { device_id: 'd', operations: [] } });
    expect(empty.statusCode).toBe(400);

    const unaddressable = await pushReq([{ entity_type: 'ITEM' }]);
    expect(unaddressable.statusCode).toBe(400);
    expect(unaddressable.json().message).toMatch(/queue_id/);
  });

  it('returns partial results when the store fails mid-batch, 5xx when nothing could be processed', async () => {
    const memory = new MemorySyncStore();
    let calls = 0;
    const flaky: SyncStore = {
      ...memory,
      getItem: (id) => memory.getItem(id),
      itemsChangedSince: (s, l) => memory.itemsChangedSince(s, l),
      movementsSyncedSince: (s, l) => memory.movementsSyncedSince(s, l),
      movementsForItem: (i, l) => memory.movementsForItem(i, l),
      transaction: (work) => {
        calls += 1;
        if (calls >= 2) return Promise.reject(new Error('firestore unavailable'));
        return memory.transaction(work);
      },
    };
    await start(flaky);
    const item = itemPayload();
    const ops: SyncOperation[] = [itemOp('CREATE', item), movementOp(item.id, 5), movementOp(item.id, 6)];

    const partial = SyncPushResponseSchema.parse((await pushReq(ops)).json());
    expect(partial.results.map((r) => r.queue_id)).toEqual([ops[0]!.queue_id]); // rest stay PENDING on device

    const failed = await pushReq([movementOp(item.id, 5)]);
    expect(failed.statusCode).toBe(500);
    expect(failed.json()).toEqual({ error: 'internal', message: 'Internal server error' });
  });
});

describe('GET /api/v1/sync/pull', () => {
  it('accepts an epoch-ms or ISO cursor and rejects garbage', async () => {
    await start();
    const item = itemPayload();
    await pushReq([itemOp('CREATE', item)]);

    const iso = await app.inject({ method: 'GET', url: '/api/v1/sync/pull?since=2000-01-01T00:00:00Z', headers: auth() });
    expect(SyncPullResponseSchema.parse(iso.json()).items.map((i) => i.id)).toEqual([item.id]);

    const ms = await app.inject({ method: 'GET', url: '/api/v1/sync/pull?since=0&limit=10', headers: auth() });
    expect(SyncPullResponseSchema.parse(ms.json()).has_more).toBe(false);

    expect((await app.inject({ method: 'GET', url: '/api/v1/sync/pull?since=soon', headers: auth() })).statusCode).toBe(400);
  });
});

describe('GET /api/v1/audit/:itemId', () => {
  it('404s unknown items and 400s non-UUID ids', async () => {
    await start();
    expect((await app.inject({ method: 'GET', url: `/api/v1/audit/${uuid()}`, headers: auth() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/audit/not-a-uuid', headers: auth() })).statusCode).toBe(400);
  });

  it('lists who/when/which device/why, newest first', async () => {
    await start();
    const item = itemPayload();
    await pushReq([itemOp('CREATE', item), movementOp(item.id, 10, { createdAt: 1_000 })], 'alice', 'dev-1');
    await pushReq([movementOp(item.id, -2, { reason: 'DAMAGE', createdAt: 2_000 })], 'bob', 'dev-2');
    const audit = AuditResponseSchema.parse(
      (await app.inject({ method: 'GET', url: `/api/v1/audit/${item.id}`, headers: auth() })).json(),
    );
    expect(audit.movements[0]).toMatchObject({ delta: -2, reason: 'DAMAGE', user_id: 'bob', device_id: 'dev-2' });
    expect(audit.truncated).toBe(false);
  });
});

describe('POST /api/v1/items/upload-url', () => {
  it('signs a PUT for an existing item, 404s unknown items, 400s bad content types', async () => {
    await start();
    const item = itemPayload();
    await pushReq([itemOp('CREATE', item)]);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/items/upload-url',
      headers: auth(),
      payload: { item_id: item.id, content_type: 'image/webp' },
    });
    expect(res.statusCode).toBe(201);
    const body = UploadUrlResponseSchema.parse(res.json());
    expect(body.object_path).toMatch(new RegExp(`^items/${item.id}/[0-9a-f-]{36}\\.webp$`));
    expect(body.method).toBe('PUT');

    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/items/upload-url',
      headers: auth(),
      payload: { item_id: uuid(), content_type: 'image/png' },
    });
    expect(unknown.statusCode).toBe(404);

    const pdf = await app.inject({
      method: 'POST',
      url: '/api/v1/items/upload-url',
      headers: auth(),
      payload: { item_id: item.id, content_type: 'application/pdf' },
    });
    expect(pdf.statusCode).toBe(400);
  });
});

describe('config', () => {
  it('rejects an invalid PORT and requires a service account in production', () => {
    expect(() => loadEnv({ PORT: 'not-a-port' })).toThrow(/Invalid environment/);
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/FIREBASE_PRIVATE_KEY/);
    expect(loadEnv({ FIREBASE_PRIVATE_KEY: 'a\\nb', FIREBASE_CLIENT_EMAIL: 'x@y' }).FIREBASE_PRIVATE_KEY).toBe('a\nb');
  });
});
