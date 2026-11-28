import {
  ApiErrorSchema,
  AuditResponseSchema,
  LowStockReportResponseSchema,
  PushTokenRegisterResponseSchema,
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
import { MemoryPushTokenStore } from './services/low-stock-alerts';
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
      getItems: (ids) => memory.getItems(ids),
      activeItems: () => memory.activeItems(),
      movementsForItemSince: (i, s) => memory.movementsForItemSince(i, s),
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

describe('GET /api/v1/sync/pull?item_ids= (targeted reconcile)', () => {
  it('returns exactly the requested items (deleted included), no movements, cursor unchanged', async () => {
    await start();
    const kept = itemPayload({ sku: 'A-1' });
    const gone = itemPayload({ sku: 'B-2' });
    const other = itemPayload({ sku: 'C-3' });
    await pushReq([itemOp('CREATE', kept), itemOp('CREATE', gone), itemOp('CREATE', other), movementOp(kept.id, 4)]);
    await pushReq([itemOp('DELETE', { ...gone, deleted_at: 5_000, updated_at: 5_000, version: 2 })]);

    const unknown = uuid();
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/sync/pull?since=123&item_ids=${kept.id},${gone.id},${unknown}`,
      headers: auth(),
    });
    const body = SyncPullResponseSchema.parse(res.json());
    expect(body.items.map((i) => i.sku).sort()).toEqual(['A-1', 'B-2']);
    expect(body.items.find((i) => i.sku === 'A-1')?.current_stock).toBe(4);
    expect(body.items.find((i) => i.sku === 'B-2')?.deleted_at).toBe(5_000);
    expect(body).toMatchObject({ movements: [], cursor: 123, has_more: false });

    const bad = await app.inject({ method: 'GET', url: '/api/v1/sync/pull?item_ids=nope', headers: auth() });
    expect(bad.statusCode).toBe(400);
  });
});

describe('GET /api/v1/reports/low-stock', () => {
  it('requires auth and lists only active items at or below threshold, out of stock first', async () => {
    await start();
    expect((await app.inject({ method: 'GET', url: '/api/v1/reports/low-stock' })).statusCode).toBe(401);

    const healthy = itemPayload({ sku: 'OK-1', min_stock_threshold: 5 });
    const low = itemPayload({ sku: 'LOW-1', min_stock_threshold: 10 });
    const out = itemPayload({ sku: 'OUT-1', min_stock_threshold: 3 });
    const deleted = itemPayload({ sku: 'DEL-1', min_stock_threshold: 10 });
    await pushReq([
      itemOp('CREATE', healthy),
      itemOp('CREATE', low),
      itemOp('CREATE', out),
      itemOp('CREATE', deleted),
      movementOp(healthy.id, 50),
      movementOp(low.id, 10),
    ]);
    await pushReq([itemOp('DELETE', { ...deleted, deleted_at: 9_000, updated_at: 9_000, version: 2 })]);

    const res = await app.inject({ method: 'GET', url: '/api/v1/reports/low-stock', headers: auth() });
    expect(res.statusCode).toBe(200);
    const report = LowStockReportResponseSchema.parse(res.json());
    expect(report.total_items).toBe(3);
    expect(report.window_days).toBe(7);
    expect(report.items.map((e) => `${e.item.sku}:${e.status}`)).toEqual(['OUT-1:out', 'LOW-1:low']);
  });
});

describe('POST /api/v1/push-tokens', () => {
  it('registers a token for the verified user and 400s malformed bodies', async () => {
    const tokens = new MemoryPushTokenStore();
    app = await buildApp({ logLevel: 'silent', verifier: fakeVerifier, store: new MemorySyncStore(), signer: fakeSigner, pushTokens: tokens, clock: () => 42 });
    const token = 'fcm-token-'.padEnd(40, 'x');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/push-tokens',
      headers: auth('alice'),
      payload: { token, platform: 'android', device_id: 'dev-1' },
    });
    expect(PushTokenRegisterResponseSchema.parse(res.json())).toEqual({ registered: true, updated_at: 42 });
    expect(await tokens.list()).toEqual([{ token, uid: 'alice', platform: 'android', device_id: 'dev-1', updated_at: 42 }]);

    const bad = await app.inject({ method: 'POST', url: '/api/v1/push-tokens', headers: auth(), payload: { token: 'x', platform: 'web' } });
    expect(bad.statusCode).toBe(400);
  });
});

describe('low-stock push hook', () => {
  it('a push that crosses the threshold notifies once, after the response; a failing notifier never fails the sync', async () => {
    const seen: string[] = [];
    app = await buildApp({
      logLevel: 'silent',
      verifier: fakeVerifier,
      store: new MemorySyncStore(),
      signer: fakeSigner,
      notifier: {
        notify: async (alerts) => {
          seen.push(...alerts.map((a) => `${a.item.sku}:${a.previousStatus}->${a.status}`));
          throw new Error('FCM down');
        },
      },
    });
    const item = itemPayload({ sku: 'ELK-0107', min_stock_threshold: 12 });
    await pushReq([itemOp('CREATE', item), movementOp(item.id, 20)]); // 0 (out) → 20 healthy: no alert
    const res = await pushReq([movementOp(item.id, -9)]); // 20 → 11: healthy → low
    expect(res.statusCode).toBe(200);
    expect(SyncPushResponseSchema.parse(res.json()).results[0]).toMatchObject({ status: 'APPLIED', new_stock: 11 });
    await new Promise((resolve) => setImmediate(resolve));
    expect(seen).toEqual(['ELK-0107:healthy->low']);
  });
});

describe('config', () => {
  it('rejects an invalid PORT and requires a service account in production', () => {
    expect(() => loadEnv({ PORT: 'not-a-port' })).toThrow(/Invalid environment/);
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/FIREBASE_PRIVATE_KEY/);
    expect(loadEnv({ NODE_ENV: 'production', GOOGLE_APPLICATION_CREDENTIALS: './key.json' }).NODE_ENV).toBe('production');
    expect(loadEnv({ FIREBASE_PRIVATE_KEY: 'a\\nb', FIREBASE_CLIENT_EMAIL: 'x@y' }).FIREBASE_PRIVATE_KEY).toBe('a\nb');
  });
});
