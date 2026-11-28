import type { Item, SyncPullResponse, SyncPushRequest, SyncPushResponse } from '@stocksync/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createItemRepository } from '@/db/repositories/items';
import { createMovementRepository } from '@/db/repositories/movements';
import { applyPullPage, applyReconcilePage } from '@/db/repositories/pull';
import { createSyncOutbox, MAX_SYNC_RETRIES } from '@/db/repositories/sync-outbox';
import { createSyncQueueRepository } from '@/db/repositories/sync-queue';
import { items, stockMovements, syncQueue } from '@/db/schema';
import { createTestDatabase } from '@/db/testing/create-test-database';
import type { SyncDatabase } from '@/db/types';
import { SyncApiError, type SyncApi } from './api-client';
import { SyncEngine, type TimerPort } from './sync-engine';

const SERVER_TIME = 1_764_290_000_000;
const actor = { userId: 'uid-1', deviceId: 'device-1' };

let db: SyncDatabase;
let clock: number;

/** Manual timers: tests fire scheduled retries explicitly and inspect the delays. */
function manualTimers() {
  const scheduled: { cb: () => void; ms: number; handle: number }[] = [];
  let next = 1;
  const port: TimerPort = {
    set: (cb, ms) => {
      const handle = next++;
      scheduled.push({ cb, ms, handle });
      return handle;
    },
    clear: (handle) => {
      const index = scheduled.findIndex((t) => t.handle === handle);
      if (index >= 0) scheduled.splice(index, 1);
    },
  };
  return { port, scheduled, fire: () => scheduled.shift()?.cb() };
}

/** A tiny server stand-in: echoes APPLIED for every op unless a test overrides push/pull. */
function fakeApi(overrides: Partial<SyncApi> = {}) {
  const emptyPull = (since: number): SyncPullResponse => ({
    server_time: SERVER_TIME,
    items: [],
    movements: [],
    cursor: Math.max(since, SERVER_TIME),
    has_more: false,
  });
  const api = {
    push: vi.fn(
      overrides.push ??
        (async (req: SyncPushRequest): Promise<SyncPushResponse> => ({
          server_time: SERVER_TIME,
          results: req.operations.map((op) => ({ queue_id: op.queue_id, status: 'APPLIED' as const })),
          synced_ids: req.operations.map((op) => op.queue_id),
          failed_items: [],
        })),
    ),
    pull: vi.fn(overrides.pull ?? (async (since: number) => emptyPull(since))),
    pullItems: vi.fn(
      overrides.pullItems ?? (async (): Promise<SyncPullResponse> => ({ ...emptyPull(0), cursor: 0 })),
    ),
  };
  return api;
}

function setup(api: SyncApi | null, options: { online?: () => boolean } = {}) {
  const deps = { db, generateId: () => crypto.randomUUID(), now: () => clock };
  const itemRepo = createItemRepository(deps);
  const movementRepo = createMovementRepository(deps);
  const queue = createSyncQueueRepository(db);
  const outbox = createSyncOutbox(db);
  const timers = manualTimers();
  const engine = new SyncEngine({
    outbox,
    applyPull: (page) => applyPullPage(db, page),
    applyReconcile: (ids, page) => applyReconcilePage(db, ids, page, clock),
    getApi: () => api,
    deviceId: () => actor.deviceId,
    isOnline: options.online ?? (() => true),
    now: () => clock,
    timers: timers.port,
    pullOverlapMs: 10_000,
  });
  engine.start();
  const stockOf = (id: string) => db.select().from(items).where(eq(items.id, id)).get()?.current_stock;
  return { itemRepo, movementRepo, queue, outbox, engine, timers, stockOf };
}

const record = (s: ReturnType<typeof setup>, itemId: string, delta: number) =>
  s.movementRepo.record({ itemId, delta, reason: delta > 0 ? 'RESTOCK' : 'SALE', ...actor });

const newItem = (s: ReturnType<typeof setup>, sku = 'ELK-0042') =>
  s.itemRepo.create({ sku, name: `Item ${sku}`, category: 'Electrical', min_stock_threshold: 5 });

beforeEach(async () => {
  ({ db } = await createTestDatabase());
  clock = 1_764_280_000_000;
});

describe('SyncEngine push', () => {
  it('sends the outbox FIFO, clears applied entries and marks movements synced', async () => {
    const api = fakeApi();
    const s = setup(api);
    const item = newItem(s);
    record(s, item.id, 50);
    record(s, item.id, -5);

    const report = await s.engine.requestSync('manual');

    expect(report).toMatchObject({ outcome: 'synced', pushed: 3, rejected: 0 });
    const sent = api.push.mock.calls[0]![0];
    expect(sent.device_id).toBe('device-1');
    expect(sent.operations.map((op) => `${op.entity_type}/${op.action}`)).toEqual([
      'ITEM/CREATE',
      'MOVEMENT/CREATE',
      'MOVEMENT/CREATE',
    ]);
    expect(s.queue.list()).toHaveLength(0);
    expect(db.select().from(stockMovements).all().every((m) => m.synced_at === SERVER_TIME)).toBe(true);
    expect(s.engine.getState()).toMatchObject({ status: 'idle', lastSyncedAt: SERVER_TIME, lastError: null });
  });

  it('REJECTED → FAILED with the reason; STALE and ALREADY_APPLIED are dropped', async () => {
    const api = fakeApi({
      push: async (req) => {
        const [a, b, c] = req.operations;
        return {
          server_time: SERVER_TIME,
          results: [
            { queue_id: a!.queue_id, status: 'STALE', error: 'newer on server' },
            { queue_id: b!.queue_id, status: 'REJECTED', error: 'Item does not exist on the server' },
            { queue_id: c!.queue_id, status: 'ALREADY_APPLIED' },
          ],
          synced_ids: [a!.queue_id, c!.queue_id],
          failed_items: [{ queue_id: b!.queue_id, reason: 'Item does not exist on the server' }],
        };
      },
    });
    const s = setup(api);
    const item = newItem(s);
    record(s, item.id, 5);
    record(s, item.id, -1);

    const report = await s.engine.requestSync('manual');
    expect(report).toMatchObject({ pushed: 2, rejected: 1 });
    expect(s.queue.list()).toEqual([
      expect.objectContaining({ status: 'FAILED', last_error: 'Item does not exist on the server', retry_count: 1 }),
    ]);
    expect(s.timers.scheduled).toHaveLength(0); // rejections are never retried automatically
  });

  it('network errors: back to PENDING with backoff 2 s → 4 s → 8 s → 16 s, then FAILED after 5 attempts', async () => {
    const api = fakeApi({
      push: async () => {
        throw new SyncApiError('network', 'Server unreachable');
      },
    });
    const s = setup(api);
    const item = newItem(s);

    await s.engine.requestSync('startup');
    expect(s.queue.list()[0]).toMatchObject({ status: 'PENDING', retry_count: 1, last_error: 'Server unreachable' });
    expect(s.engine.getState()).toMatchObject({ status: 'waiting-retry', nextRetryAt: clock + 2_000 });

    const delays: number[] = [];
    while (s.timers.scheduled.length > 0 && s.queue.list()[0]?.status === 'PENDING') {
      delays.push(s.timers.scheduled[0]!.ms);
      s.timers.fire(); // the scheduled retry callback → requestSync('retry')
      await new Promise((resolve) => setTimeout(resolve, 10)); // let that run settle
    }
    expect(delays).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(api.push).toHaveBeenCalledTimes(MAX_SYNC_RETRIES);
    expect(s.queue.list()[0]).toMatchObject({ status: 'FAILED', retry_count: MAX_SYNC_RETRIES });
    expect(s.queue.list()[0]?.last_error).toMatch(/Gave up after 5 attempts/);
    expect(item.id).toBeDefined();
  });

  it('a 4xx rejection of the whole request → FAILED immediately, no retry', async () => {
    const s = setup(
      fakeApi({
        push: async () => {
          throw new SyncApiError('rejected', 'Rejected (403): forbidden', 403);
        },
      }),
    );
    newItem(s);
    const report = await s.engine.requestSync('manual');
    expect(report.outcome).toBe('failed');
    expect(s.queue.list()[0]).toMatchObject({ status: 'FAILED', last_error: 'Rejected (403): forbidden' });
    expect(s.timers.scheduled).toHaveLength(0);
  });

  it('an expired session keeps changes PENDING (no attempt counted) and asks to sign in', async () => {
    const s = setup(
      fakeApi({
        push: async () => {
          throw new SyncApiError('auth', 'Your session expired.', 401);
        },
      }),
    );
    newItem(s);
    expect((await s.engine.requestSync('manual')).outcome).toBe('needs-sign-in');
    expect(s.queue.list()[0]).toMatchObject({ status: 'PENDING', retry_count: 0 });
    expect(s.engine.getState().status).toBe('needs-sign-in');
  });

  it('entries the server did not process (it stopped mid-batch) return to PENDING and retry', async () => {
    const s = setup(
      fakeApi({
        push: async (req) => ({
          server_time: SERVER_TIME,
          results: [{ queue_id: req.operations[0]!.queue_id, status: 'APPLIED' }],
          synced_ids: [req.operations[0]!.queue_id],
          failed_items: [],
        }),
      }),
    );
    const item = newItem(s);
    record(s, item.id, 3);
    await s.engine.requestSync('manual');
    expect(s.queue.list()).toEqual([expect.objectContaining({ entity_type: 'MOVEMENT', status: 'PENDING', retry_count: 1 })]);
    expect(s.timers.scheduled[0]?.ms).toBe(2_000);
  });

  it('never sends a corrupt stored payload; it is FAILED locally', async () => {
    const api = fakeApi();
    const s = setup(api);
    const item = newItem(s);
    db.update(syncQueue).set({ payload: '{"broken":' }).run();
    record(s, item.id, 1);
    await s.engine.requestSync('manual');
    expect(api.push.mock.calls[0]![0].operations).toHaveLength(1);
    expect(s.queue.list()[0]).toMatchObject({ status: 'FAILED', last_error: expect.stringMatching(/invalid/) });
  });

  it('does nothing offline or without an account', async () => {
    const offlineApi = fakeApi();
    const offline = setup(offlineApi, { online: () => false });
    newItem(offline);
    expect((await offline.engine.requestSync('manual')).outcome).toBe('offline');
    expect(offlineApi.push).not.toHaveBeenCalled();
    expect(offline.queue.list()[0]?.status).toBe('PENDING');

    const disabled = setup(null);
    expect((await disabled.engine.requestSync('manual')).outcome).toBe('disabled');
    expect(disabled.engine.getState().status).toBe('disabled');
  });

  it('coalesces concurrent triggers into one run (single flight)', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = fakeApi();
    const api = fakeApi({
      push: async (req) => {
        await gate;
        return base.push(req);
      },
    });
    const s = setup(api);
    newItem(s);
    const runs = [s.engine.requestSync('reconnect'), s.engine.requestSync('foreground'), s.engine.requestSync('manual')];
    release();
    await Promise.all(runs);
    expect(api.push).toHaveBeenCalledTimes(1);
  });

  it('recovers entries left IN_PROGRESS by a crash', async () => {
    const s = setup(fakeApi());
    newItem(s);
    db.update(syncQueue).set({ status: 'IN_PROGRESS' }).run();
    s.engine.start();
    expect(s.queue.list()[0]?.status).toBe('PENDING');
  });
});

describe('SyncEngine pull', () => {
  const serverItem = (overrides: Partial<Item> & Pick<Item, 'id'>): Item => ({
    sku: 'SRV-1',
    barcode: null,
    name: 'From server',
    category: 'Tools',
    current_stock: 0,
    min_stock_threshold: 5,
    version: 1,
    updated_at: 1_000,
    deleted_at: null,
    ...overrides,
  });

  it('reconciles stock = server stock + this device’s unsynced deltas, and stores the cursor', async () => {
    const s = setup(null);
    const item = newItem(s);
    // The item and a +50 restock already synced; a −5 sale is still pending on this device.
    record(s, item.id, 50);
    db.delete(syncQueue).run();
    db.update(stockMovements).set({ synced_at: 1 }).run();
    record(s, item.id, -5);

    applyPullPage(db, {
      server_time: SERVER_TIME,
      items: [{ ...item, current_stock: 40 }], // includes another device's changes
      movements: [],
      cursor: SERVER_TIME - 5,
      has_more: false,
    });
    expect(s.stockOf(item.id)).toBe(35);
    expect(s.outbox.pullCursor()).toBe(SERVER_TIME - 5);
    expect(s.outbox.lastSyncedAt()).toBe(SERVER_TIME);
  });

  it('a movement applied on the server whose response was lost is not double-counted', async () => {
    const s = setup(null);
    const item = newItem(s);
    const { movement } = record(s, item.id, 8); // local stock 8, synced_at null
    applyPullPage(db, {
      server_time: SERVER_TIME,
      items: [{ ...item, current_stock: 8 }], // server already applied it
      movements: [{ ...movement, synced_at: SERVER_TIME }],
      cursor: SERVER_TIME,
      has_more: false,
    });
    expect(s.stockOf(item.id)).toBe(8); // not 16

    expect(db.select().from(stockMovements).where(eq(stockMovements.id, movement.id)).get()?.synced_at).toBe(SERVER_TIME);
  });

  it('applies newer server metadata, keeps a newer local edit, and applies server deletes', async () => {
    const s = setup(null);
    const older = newItem(s, 'A-1');
    const newerLocal = newItem(s, 'B-1');
    const toDelete = newItem(s, 'C-1');
    clock += 10_000;
    s.itemRepo.update(newerLocal.id, { ...newerLocal, name: 'local edit (newest)' });

    applyPullPage(db, {
      server_time: SERVER_TIME,
      items: [
        { ...older, name: 'server rename', updated_at: older.updated_at + 1, version: 2 },
        { ...newerLocal, name: 'stale server name', updated_at: newerLocal.updated_at + 1 },
        { ...toDelete, deleted_at: 5, updated_at: 5 },
      ],
      movements: [],
      cursor: SERVER_TIME,
      has_more: false,
    });
    expect(s.itemRepo.getById(older.id)?.name).toBe('server rename');
    expect(s.itemRepo.getById(newerLocal.id)?.name).toBe('local edit (newest)');
    expect(s.itemRepo.getById(toDelete.id)).toBeUndefined(); // soft-deleted locally
  });

  it('inserts items and movements from other devices; a SKU clash is skipped, not fatal', async () => {
    const s = setup(null);
    newItem(s, 'DUP-1');
    const remote = serverItem({ id: crypto.randomUUID(), sku: 'NEW-9', current_stock: 12 });
    const clash = serverItem({ id: crypto.randomUUID(), sku: 'DUP-1' });

    const report = applyPullPage(db, {
      server_time: SERVER_TIME,
      items: [clash, remote],
      movements: [
        {
          id: crypto.randomUUID(),
          item_id: remote.id,
          delta: 12,
          reason: 'RESTOCK',
          user_id: 'other-user',
          device_id: 'other-device',
          created_at: 2_000,
          synced_at: SERVER_TIME,
        },
      ],
      cursor: SERVER_TIME,
      has_more: false,
    });
    expect(report).toEqual({ items: 1, movements: 1, conflicts: [clash.id] });
    expect(s.itemRepo.getById(remote.id)?.current_stock).toBe(12);
  });

  it('pages until has_more is false, re-reading a small overlap before the cursor', async () => {
    const calls: number[] = [];
    const api = fakeApi({
      pull: async (since) => {
        calls.push(since);
        return { server_time: SERVER_TIME, items: [], movements: [], cursor: since + 100, has_more: calls.length < 3 };
      },
    });
    const s = setup(api);
    await s.engine.requestSync('manual');
    expect(calls).toEqual([0, 100, 200]);
    expect(s.outbox.pullCursor()).toBe(300);

    calls.length = 0;
    await s.engine.requestSync('manual');
    expect(calls[0]).toBe(0); // 300 − 10 s overlap, floored at 0
  });
});

describe('SyncEngine reconcile after discard (Sync Center)', () => {
  /** Push fake that REJECTS every operation, like a server refusing a change. */
  const rejectingPush = async (req: SyncPushRequest): Promise<SyncPushResponse> => ({
    server_time: SERVER_TIME,
    results: req.operations.map((op) => ({ queue_id: op.queue_id, status: 'REJECTED' as const, error: 'Forbidden by policy' })),
    synced_ids: [],
    failed_items: req.operations.map((op) => ({ queue_id: op.queue_id, reason: 'Forbidden by policy' })),
  });

  const page = (items: Item[]): SyncPullResponse => ({ server_time: SERVER_TIME, items, movements: [], cursor: 0, has_more: false });

  it('a discarded, rejected edit is replaced by the server copy via a targeted pull; the cursor does not move', async () => {
    const serverCopy: Item[] = [];
    const api = fakeApi({ pullItems: async () => page(serverCopy) });
    const s = setup(api);
    const item = newItem(s);
    await s.engine.requestSync('manual'); // CREATE applied by the default fake
    const cursorBefore = s.outbox.pullCursor();
    serverCopy.push({ ...item, name: 'Server name', current_stock: 40, version: 1 });

    api.push.mockImplementation(rejectingPush);
    s.itemRepo.update(item.id, { ...item, name: 'Rejected local rename' });
    await s.engine.requestSync('manual');
    const [failed] = s.queue.list('FAILED');
    expect(failed?.last_error).toBe('Forbidden by policy');

    expect(s.queue.discard(failed!.id, { reconcile: true })).toMatchObject({ discarded: true, reconcileItemId: item.id });
    expect(s.outbox.reconcileItemIds()).toEqual([item.id]);

    const report = await s.engine.requestSync('manual');
    expect(api.pullItems).toHaveBeenCalledWith([item.id]);
    expect(report.reconciled).toBe(1);
    expect(s.itemRepo.getById(item.id)).toMatchObject({ name: 'Server name', current_stock: 40 });
    expect(s.outbox.reconcileItemIds()).toEqual([]);
    expect(s.outbox.pullCursor()).toBe(cursorBefore);
  });

  it('a discarded movement re-reads server stock, keeping this device’s other pending deltas', async () => {
    const serverCopy: Item[] = [];
    const api = fakeApi({ pullItems: async () => page(serverCopy) });
    const s = setup(api);
    const item = newItem(s);
    record(s, item.id, 30);
    await s.engine.requestSync('manual');
    serverCopy.push({ ...item, current_stock: 25 }); // another device sold 5 meanwhile

    const bad = record(s, item.id, -8);
    s.queue.discard(s.queue.list().find((e) => e.payload.includes(bad.movement.id))!.id, { reconcile: true });
    record(s, item.id, -2); // still pending, not yet sent

    s.engine.stop();
    const offline = setup(api, { online: () => false });
    await offline.engine.requestSync('manual');
    expect(api.pullItems).not.toHaveBeenCalled(); // offline: the intent waits in SQLite
    expect(s.outbox.reconcileItemIds()).toEqual([item.id]);

    // Reconcile runs after the push, so the −2 is acknowledged first: 25 − 2 on the server.
    serverCopy[0] = { ...item, current_stock: 23 };
    await s.engine.requestSync('manual');
    expect(s.stockOf(item.id)).toBe(23);
  });

  it('a discarded CREATE the server never accepted removes the local-only item (soft delete, no outbox)', async () => {
    const api = fakeApi({ push: rejectingPush, pullItems: async () => page([]) });
    const s = setup(api);
    const item = newItem(s, 'LOCAL-ONLY');
    record(s, item.id, 5);
    await s.engine.requestSync('manual');
    const [create, movement] = s.queue.list('FAILED');

    s.queue.discard(create!.id, { reconcile: true });
    await s.engine.requestSync('manual');
    expect(s.itemRepo.getById(item.id)).toBeDefined(); // its movement is still queued: kept

    s.queue.discard(movement!.id, { reconcile: true });
    const report = await s.engine.requestSync('manual');
    expect(report.reconciled).toBe(1);
    expect(s.itemRepo.getById(item.id)).toBeUndefined();
    expect(db.select().from(items).where(eq(items.id, item.id)).get()?.deleted_at).toBeGreaterThanOrEqual(clock);
    expect(s.queue.list()).toEqual([]);
  });

  it('keeps reconcile ids when the targeted pull fails, and never queues them without the option (demo)', async () => {
    const api = fakeApi({
      push: rejectingPush,
      pullItems: async () => {
        throw new SyncApiError('network', 'Server unreachable');
      },
    });
    const s = setup(api);
    const item = newItem(s);
    await s.engine.requestSync('manual');
    s.queue.discard(s.queue.list('FAILED')[0]!.id, { reconcile: true });
    expect((await s.engine.requestSync('manual')).outcome).toBe('retry-scheduled');
    expect(s.outbox.reconcileItemIds()).toEqual([item.id]);

    const other = newItem(s, 'DEMO-1');
    expect(s.queue.discard(s.queue.list('PENDING').at(-1)!.id)).toMatchObject({ reconcileItemId: null });
    expect(s.outbox.reconcileItemIds()).not.toContain(other.id);
  });

  it('a corrupt outbox entry can still be discarded; a manual retry restarts the attempt budget', async () => {
    const s = setup(fakeApi());
    const item = newItem(s);
    const [entry] = s.queue.list();
    db.update(syncQueue).set({ payload: '{broken', status: 'FAILED', retry_count: MAX_SYNC_RETRIES }).where(eq(syncQueue.id, entry!.id)).run();
    expect(s.queue.retry(entry!.id)).toBe(true);
    expect(s.queue.list()[0]).toMatchObject({ status: 'PENDING', retry_count: 0 });

    db.update(syncQueue).set({ status: 'FAILED' }).where(eq(syncQueue.id, entry!.id)).run();
    expect(s.queue.discardAllFailed({ reconcile: true })).toBe(1);
    expect(s.queue.list()).toEqual([]);
    expect(s.itemRepo.getById(item.id)).toBeDefined();
  });
});
