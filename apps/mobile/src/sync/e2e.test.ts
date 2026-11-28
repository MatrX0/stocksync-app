/**
 * End-to-end: two simulated devices (own SQLite each) ↔ the real API ↔ Firestore + Auth emulators.
 * Covers the README "Testing Offline Resilience" scenarios. Skipped unless the stack is running:
 *
 *   STOCKSYNC_E2E_API_URL=http://127.0.0.1:4100/api/v1
 *   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
 *
 * See README → "End-to-end sync test" for how to start the stack.
 */
import { SyncPushResponseSchema } from '@stocksync/shared';
import { describe, expect, it } from 'vitest';
import { createItemRepository } from '@/db/repositories/items';
import { createMovementRepository } from '@/db/repositories/movements';
import { applyPullPage, applyReconcilePage } from '@/db/repositories/pull';
import { createSyncOutbox } from '@/db/repositories/sync-outbox';
import { createSyncQueueRepository } from '@/db/repositories/sync-queue';
import { createTestDatabase } from '@/db/testing/create-test-database';
import { createHttpSyncApi } from './api-client';
import { SyncEngine } from './sync-engine';

const API_URL = process.env.STOCKSYNC_E2E_API_URL;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;

async function emulatorIdToken(email: string): Promise<string> {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'correct-horse-battery', returnSecureToken: true }),
    },
  );
  if (!res.ok) throw new Error(`Auth emulator sign-up failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { idToken: string }).idToken;
}

async function device(name: string, token: string) {
  const { db } = await createTestDatabase();
  const deps = { db, generateId: () => crypto.randomUUID(), now: Date.now };
  let online = true;
  const engine = new SyncEngine({
    outbox: createSyncOutbox(db),
    applyPull: (page) => applyPullPage(db, page),
    applyReconcile: (ids, page) => applyReconcilePage(db, ids, page, Date.now()),
    getApi: () => createHttpSyncApi({ baseUrl: API_URL!, getToken: async () => token }),
    deviceId: () => name,
    isOnline: () => online,
    now: Date.now,
    timers: { set: () => 0, clear: () => undefined }, // no automatic retries inside the test
  });
  engine.start();
  return {
    items: createItemRepository(deps),
    movements: createMovementRepository(deps),
    queue: createSyncQueueRepository(db),
    engine,
    api: createHttpSyncApi({ baseUrl: API_URL!, getToken: async () => token }),
    setOnline: (value: boolean) => (online = value),
  };
}

describe.skipIf(!API_URL || !AUTH_HOST)('end-to-end sync (API + Firestore + Auth emulators)', () => {
  it('offline work syncs, concurrent deltas add up, and replays never double-count', async () => {
    const run = crypto.randomUUID().slice(0, 8);
    const tokenA = await emulatorIdToken(`staff-a-${run}@example.com`);
    const tokenB = await emulatorIdToken(`staff-b-${run}@example.com`);
    const a = await device(`device-a-${run}`, tokenA);
    const b = await device(`device-b-${run}`, tokenB);
    const act = (uid: string, d: string) => ({ userId: uid, deviceId: d });

    // 1. Airplane mode on A: create an item, restock 50, sell −5 three times.
    a.setOnline(false);
    const item = a.items.create({ sku: `E2E-${run}`, name: 'E2E cable', category: 'Electrical', min_stock_threshold: 5 });
    a.movements.record({ itemId: item.id, delta: 50, reason: 'RESTOCK', ...act('a', 'device-a') });
    for (let i = 0; i < 3; i++) a.movements.record({ itemId: item.id, delta: -5, reason: 'SALE', ...act('a', 'device-a') });
    expect((await a.engine.requestSync('manual')).outcome).toBe('offline');
    expect(a.queue.list()).toHaveLength(5);

    a.setOnline(true);
    const firstSync = await a.engine.requestSync('reconnect');
    expect(firstSync).toMatchObject({ outcome: 'synced', pushed: 5, rejected: 0 });
    expect(a.queue.list()).toHaveLength(0);
    expect(a.items.getById(item.id)?.current_stock).toBe(35);

    // A second device sees it via pull.
    await b.engine.requestSync('startup');
    expect(b.items.getById(item.id)?.current_stock).toBe(35);

    // 2. Both offline: A −3, B −2 on the same item; both reconnect.
    a.setOnline(false);
    b.setOnline(false);
    a.movements.record({ itemId: item.id, delta: -3, reason: 'SALE', ...act('a', 'device-a') });
    b.movements.record({ itemId: item.id, delta: -2, reason: 'DAMAGE', ...act('b', 'device-b') });
    a.setOnline(true);
    b.setOnline(true);
    await Promise.all([a.engine.requestSync('reconnect'), b.engine.requestSync('reconnect')]);
    await Promise.all([a.engine.requestSync('manual'), b.engine.requestSync('manual')]); // pull the other side
    expect(a.items.getById(item.id)?.current_stock).toBe(30);
    expect(b.items.getById(item.id)?.current_stock).toBe(30);

    // 3. Replay an already-applied push verbatim: 200 OK, ALREADY_APPLIED, stock unchanged.
    const movement = a.movements.listByItem(item.id, 1)[0]!;
    const replay = await fetch(`${API_URL}/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: `device-a-${run}`,
        operations: [
          {
            queue_id: crypto.randomUUID(),
            entity_type: 'MOVEMENT',
            action: 'CREATE',
            payload: {
              id: movement.id,
              item_id: movement.item_id,
              delta: movement.delta,
              reason: movement.reason,
              created_at: movement.created_at,
            },
          },
        ],
      }),
    });
    expect(replay.status).toBe(200);
    const body = SyncPushResponseSchema.parse(await replay.json());
    expect(body.results[0]).toMatchObject({ status: 'ALREADY_APPLIED', new_stock: 30 });

    await a.engine.requestSync('manual');
    expect(a.items.getById(item.id)?.current_stock).toBe(30);
  }, 60_000);

  it('Sync Center: a rejected change is discarded and the device reconciles with the real server', async () => {
    const run = crypto.randomUUID().slice(0, 8);
    const a = await device(`device-c-${run}`, await emulatorIdToken(`staff-c-${run}@example.com`));
    const act = { userId: 'c', deviceId: 'device-c' };

    // A synced item, then a local-only one whose CREATE is dropped before it is ever sent.
    const synced = a.items.create({ sku: `REC-${run}`, name: 'Reconciled', category: 'Test', min_stock_threshold: 10 });
    a.movements.record({ itemId: synced.id, delta: 12, reason: 'RESTOCK', ...act });
    await a.engine.requestSync('manual');

    const orphan = a.items.create({ sku: `ORP-${run}`, name: 'Orphan', category: 'Test', min_stock_threshold: 1 });
    a.movements.record({ itemId: orphan.id, delta: 5, reason: 'RESTOCK', ...act });
    a.queue.discard(a.queue.list().find((e) => e.entity_type === 'ITEM')!.id, { reconcile: true });

    // The server rejects the movement (unknown item) → FAILED with its exact error.
    const first = await a.engine.requestSync('manual');
    expect(first.rejected).toBe(1);
    const [failed] = a.queue.list('FAILED');
    expect(failed?.last_error).toMatch(/does not exist on the server/);
    expect(a.items.getById(orphan.id)).toBeDefined(); // still referenced by a queued movement

    // Discard it → targeted pull → the server has never heard of the item: removed locally.
    a.queue.discard(failed!.id, { reconcile: true });
    const second = await a.engine.requestSync('manual');
    expect(second).toMatchObject({ outcome: 'synced', reconciled: 1 });
    expect(a.items.getById(orphan.id)).toBeUndefined();
    expect(a.queue.list()).toHaveLength(0);

    // Crossing the threshold on the server shows up in the low-stock report.
    a.movements.record({ itemId: synced.id, delta: -4, reason: 'SALE', ...act });
    await a.engine.requestSync('manual');
    const report = await a.api.lowStockReport();
    const entry = report.items.find((e) => e.item.id === synced.id);
    expect(entry).toMatchObject({ status: 'low', units_out: 4 });
    expect(entry?.item.current_stock).toBe(8);
  }, 60_000);
});
