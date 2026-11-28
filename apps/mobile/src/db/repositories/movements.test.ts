import { toSyncOperation } from '@stocksync/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { items, stockMovements, syncQueue } from '../schema';
import { createTestDatabase } from '../testing/create-test-database';
import type { SyncDatabase } from '../types';
import { createItemRepository, ItemNotFoundError } from './items';
import { createMovementRepository, NegativeStockError } from './movements';
import { createSyncQueueRepository } from './sync-queue';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let db: SyncDatabase;
let clock: number;
let idQueue: string[];
const generateId = () => idQueue.shift() ?? crypto.randomUUID();

const actor = { userId: 'firebase-uid-1', deviceId: 'device-a' };

function setup(initialStock = 50) {
  const deps = { db, generateId, now: () => clock };
  const itemRepo = createItemRepository(deps);
  const movementRepo = createMovementRepository(deps);
  const queue = createSyncQueueRepository(db);
  const item = itemRepo.create({ sku: 'ELK-0042', name: 'Copper cable', category: 'Electrical', min_stock_threshold: 10 });
  // Opening stock is itself a movement; clear the outbox so each test starts from a clean queue.
  if (initialStock !== 0) movementRepo.record({ itemId: item.id, delta: initialStock, reason: 'RESTOCK', ...actor });
  db.delete(syncQueue).run();
  const stockOf = () => db.select().from(items).where(eq(items.id, item.id)).get()!.current_stock;
  return { itemRepo, movementRepo, queue, item, stockOf };
}

beforeEach(async () => {
  ({ db } = await createTestDatabase());
  clock = 1_764_280_000_000;
  idQueue = [];
});

describe('movement repository (Delta Ledger)', () => {
  it('inserts an immutable movement, applies the delta optimistically and enqueues MOVEMENT/CREATE', () => {
    const { movementRepo, queue, item, stockOf } = setup(50);
    clock += 1000;

    const { movement, item: updated } = movementRepo.record({ itemId: item.id, delta: -5, reason: 'SALE', ...actor });

    expect(updated.current_stock).toBe(45);
    expect(stockOf()).toBe(45);
    expect(movement).toMatchObject({
      item_id: item.id,
      delta: -5,
      reason: 'SALE',
      user_id: 'firebase-uid-1',
      device_id: 'device-a',
      created_at: clock,
      synced_at: null,
    });
    expect(movement.id).toMatch(UUID_V4);
    expect(db.select().from(stockMovements).where(eq(stockMovements.id, movement.id)).get()).toEqual(movement);

    const [entry] = queue.list();
    expect(entry).toMatchObject({ entity_type: 'MOVEMENT', action: 'CREATE', status: 'PENDING', retry_count: 0 });
    const op = toSyncOperation(entry!);
    // The movement id IS the idempotency key the server deduplicates on.
    expect(op.payload).toEqual({ id: movement.id, item_id: item.id, delta: -5, reason: 'SALE', created_at: clock });
    // Never an absolute count; user/device come from the token / request envelope.
    const raw = JSON.parse(entry!.payload);
    expect(raw).not.toHaveProperty('current_stock');
    expect(raw).not.toHaveProperty('user_id');
  });

  it('keeps the projection equal to the sum of deltas over many movements, in FIFO outbox order', () => {
    const { movementRepo, queue, item, stockOf } = setup(50);
    const deltas = [-5, 20, -3, -12, 1];
    for (const delta of deltas) movementRepo.record({ itemId: item.id, delta, reason: delta > 0 ? 'RESTOCK' : 'SALE', ...actor });

    expect(stockOf()).toBe(50 + deltas.reduce((a, b) => a + b, 0));
    expect(queue.list().map((e) => JSON.parse(e.payload).delta)).toEqual(deltas);
    const ledgerSum = db.select().from(stockMovements).all().reduce((sum, m) => sum + m.delta, 0);
    expect(ledgerSum).toBe(stockOf());
  });

  it('does not touch item metadata version or updated_at (stock is not LWW metadata)', () => {
    const { movementRepo, itemRepo, item } = setup(50);
    const before = itemRepo.getById(item.id)!;
    clock += 60_000;
    movementRepo.record({ itemId: item.id, delta: -1, reason: 'SALE', ...actor });
    const after = itemRepo.getById(item.id)!;
    expect(after.version).toBe(before.version);
    expect(after.updated_at).toBe(before.updated_at);
  });

  it('rolls back the movement AND the stock change when the outbox insert fails', () => {
    const { movementRepo, queue, item, stockOf } = setup(50);
    const queueId = crypto.randomUUID();
    idQueue = [crypto.randomUUID(), queueId];
    movementRepo.record({ itemId: item.id, delta: -5, reason: 'SALE', ...actor });
    const movementsBefore = db.select().from(stockMovements).all().length;

    // Movement id is fresh, outbox id collides → the third write fails.
    const orphanMovementId = crypto.randomUUID();
    idQueue = [orphanMovementId, queueId];
    expect(() => movementRepo.record({ itemId: item.id, delta: -7, reason: 'SALE', ...actor })).toThrow();

    expect(stockOf()).toBe(45);
    expect(db.select().from(stockMovements).all()).toHaveLength(movementsBefore);
    expect(db.select().from(stockMovements).where(eq(stockMovements.id, orphanMovementId)).get()).toBeUndefined();
    expect(queue.list()).toHaveLength(1);
  });

  it('rolls back when the movement id already exists (idempotency key reuse)', () => {
    const { movementRepo, queue, item, stockOf } = setup(50);
    const movementId = crypto.randomUUID();
    idQueue = [movementId];
    movementRepo.record({ itemId: item.id, delta: -5, reason: 'SALE', ...actor });

    idQueue = [movementId];
    expect(() => movementRepo.record({ itemId: item.id, delta: -5, reason: 'SALE', ...actor })).toThrow();
    expect(stockOf()).toBe(45); // applied exactly once
    expect(queue.list()).toHaveLength(1);
  });

  it('blocks negative stock unless explicitly allowed, writing nothing when blocked', () => {
    const { movementRepo, queue, item, stockOf } = setup(3);
    expect(() => movementRepo.record({ itemId: item.id, delta: -5, reason: 'SALE', ...actor })).toThrow(NegativeStockError);
    expect(stockOf()).toBe(3);
    expect(queue.list()).toHaveLength(0);

    const { item: after } = movementRepo.record({
      itemId: item.id,
      delta: -5,
      reason: 'AUDIT',
      allowNegative: true,
      ...actor,
    });
    expect(after.current_stock).toBe(-2);
    expect(stockOf()).toBe(-2);
    expect(queue.list()).toHaveLength(1);
  });

  it('rejects zero, non-integer and out-of-range deltas, unknown reasons and deleted items', () => {
    const { movementRepo, itemRepo, queue, item } = setup(50);
    expect(() => movementRepo.record({ itemId: item.id, delta: 0, reason: 'SALE', ...actor })).toThrow(ZodError);
    expect(() => movementRepo.record({ itemId: item.id, delta: 1.5, reason: 'SALE', ...actor })).toThrow(ZodError);
    expect(() => movementRepo.record({ itemId: item.id, delta: 100_000, reason: 'RESTOCK', ...actor })).toThrow(ZodError);
    expect(() =>
      // @ts-expect-error — invalid reason on purpose
      movementRepo.record({ itemId: item.id, delta: -1, reason: 'THEFT', ...actor }),
    ).toThrow(ZodError);

    itemRepo.softDelete(item.id);
    db.delete(syncQueue).run();
    expect(() => movementRepo.record({ itemId: item.id, delta: -1, reason: 'SALE', ...actor })).toThrow(ItemNotFoundError);
    expect(queue.list()).toHaveLength(0);
  });

  it('lists an item ledger newest first', () => {
    const { movementRepo, item } = setup(50);
    clock += 1000;
    movementRepo.record({ itemId: item.id, delta: -1, reason: 'SALE', ...actor });
    clock += 1000;
    movementRepo.record({ itemId: item.id, delta: -2, reason: 'DAMAGE', ...actor });
    expect(movementRepo.listByItem(item.id, 2).map((m) => m.delta)).toEqual([-2, -1]);
  });
});

describe('sync queue maintenance', () => {
  it('discarding an unsynced movement removes it and reverses its delta atomically', () => {
    const { movementRepo, queue, item, stockOf } = setup(50);
    const { movement } = movementRepo.record({ itemId: item.id, delta: -8, reason: 'DAMAGE', ...actor });
    const [entry] = queue.list();

    expect(queue.discard(entry!.id)).toEqual({ discarded: true, revertedDelta: -8, reconcileItemId: null });
    expect(stockOf()).toBe(50);
    expect(db.select().from(stockMovements).where(eq(stockMovements.id, movement.id)).get()).toBeUndefined();
    expect(queue.list()).toHaveLength(0);
  });

  it('never reverses a movement the server already acknowledged', () => {
    const { movementRepo, queue, item, stockOf } = setup(50);
    const { movement } = movementRepo.record({ itemId: item.id, delta: -8, reason: 'SALE', ...actor });
    db.update(stockMovements).set({ synced_at: clock }).where(eq(stockMovements.id, movement.id)).run();

    expect(queue.discard(queue.list()[0]!.id)).toEqual({ discarded: true, revertedDelta: null, reconcileItemId: null });
    expect(stockOf()).toBe(42);
  });

  it('refuses to discard an IN_PROGRESS entry and retries FAILED entries', () => {
    const { movementRepo, queue, item } = setup(50);
    movementRepo.record({ itemId: item.id, delta: -1, reason: 'SALE', ...actor });
    const id = queue.list()[0]!.id;

    db.update(syncQueue).set({ status: 'IN_PROGRESS' }).run();
    expect(() => queue.discard(id)).toThrow(/being sent/);

    db.update(syncQueue).set({ status: 'FAILED', last_error: '503' }).run();
    expect(queue.retry(id)).toBe(true);
    expect(queue.list()[0]).toMatchObject({ status: 'PENDING', last_error: null });
    expect(queue.retry(id)).toBe(false); // not FAILED any more
  });
});
