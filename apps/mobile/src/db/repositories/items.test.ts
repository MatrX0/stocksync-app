import { toSyncOperation, type ItemInputDraft } from '@stocksync/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { items, syncQueue } from '../schema';
import { createTestDatabase } from '../testing/create-test-database';
import type { SyncDatabase } from '../types';
import { createItemRepository, DuplicateSkuError, ItemNotFoundError } from './items';
import { createSyncQueueRepository } from './sync-queue';

const cable: ItemInputDraft = {
  sku: 'ELK-0042',
  barcode: '8690000000001',
  name: 'Copper cable 2.5mm',
  category: 'Electrical',
  min_stock_threshold: 10,
};

let db: SyncDatabase;
let clock: number;
let idQueue: string[];

/** Returns queued ids first (to force collisions), then fresh UUIDv4s. */
const generateId = () => idQueue.shift() ?? crypto.randomUUID();

function setup() {
  const deps = { db, generateId, now: () => clock };
  return { repo: createItemRepository(deps), queue: createSyncQueueRepository(db) };
}

beforeEach(async () => {
  ({ db } = await createTestDatabase());
  clock = 1_764_280_000_000;
  idQueue = [];
});

describe('item repository (offline CRUD + outbox)', () => {
  it('create writes the item and a PENDING ITEM/CREATE entry in one transaction', () => {
    const { repo, queue } = setup();
    const item = repo.create(cable);

    expect(item).toMatchObject({ sku: 'ELK-0042', current_stock: 0, version: 1, deleted_at: null });
    expect(item.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(repo.getById(item.id)).toEqual(item);

    const entries = queue.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      entity_type: 'ITEM',
      action: 'CREATE',
      status: 'PENDING',
      retry_count: 0,
      last_error: null,
    });
    const op = toSyncOperation(entries[0]!);
    expect(op.payload).toMatchObject({ id: item.id, version: 1 });
    // Delta Ledger: absolute stock never leaves the device.
    expect(JSON.parse(entries[0]!.payload)).not.toHaveProperty('current_stock');
  });

  it('update bumps version, keeps updated_at monotonic, and enqueues ITEM/UPDATE', () => {
    const { repo, queue } = setup();
    const created = repo.create(cable);

    clock -= 60_000; // device clock jumped backwards
    const updated = repo.update(created.id, { ...cable, name: 'Copper cable 4mm' });

    expect(updated.version).toBe(2);
    expect(updated.updated_at).toBeGreaterThan(created.updated_at);
    expect(repo.getById(created.id)?.name).toBe('Copper cable 4mm');
    expect(queue.list().map((e) => e.action)).toEqual(['CREATE', 'UPDATE']);
    expect(JSON.parse(queue.list()[1]!.payload)).toMatchObject({ name: 'Copper cable 4mm', version: 2 });
  });

  it('update with no changes does not enqueue anything', () => {
    const { repo, queue } = setup();
    const created = repo.create(cable);
    expect(repo.update(created.id, { ...cable, sku: ' ELK-0042 ' })).toEqual(created);
    expect(queue.countPending()).toBe(1);
  });

  it('softDelete keeps the row, hides it from reads, and enqueues ITEM/DELETE', () => {
    const { repo, queue } = setup();
    const created = repo.create(cable);
    clock += 1000;
    const deleted = repo.softDelete(created.id);

    expect(deleted.deleted_at).toBe(clock);
    expect(repo.getById(created.id)).toBeUndefined();
    expect(repo.list()).toEqual([]);
    expect(db.select().from(items).all()).toHaveLength(1); // never hard-deleted

    const last = queue.list().at(-1)!;
    expect(last.action).toBe('DELETE');
    expect(toSyncOperation(last).payload).toMatchObject({ deleted_at: clock, version: 2 });

    expect(() => repo.update(created.id, cable)).toThrow(ItemNotFoundError);
    expect(() => repo.softDelete(created.id)).toThrow(ItemNotFoundError);
  });

  it('rejects duplicate active SKUs without writing, but a deleted item frees its SKU', () => {
    const { repo, queue } = setup();
    const first = repo.create(cable);

    expect(() => repo.create({ ...cable, name: 'Other' })).toThrow(DuplicateSkuError);
    const second = repo.create({ ...cable, sku: 'ELK-0043' });
    expect(() => repo.update(second.id, cable)).toThrow(DuplicateSkuError);
    expect(queue.countPending()).toBe(2);

    repo.softDelete(first.id);
    expect(repo.create(cable).sku).toBe('ELK-0042');
  });

  it('rolls back the item insert when the outbox insert fails (atomicity)', () => {
    const { repo, queue } = setup();
    const queueId = crypto.randomUUID();
    const orphanItemId = crypto.randomUUID();

    idQueue = [crypto.randomUUID(), queueId];
    repo.create(cable);

    // Second create: item insert succeeds, then the outbox insert hits a PK collision.
    idQueue = [orphanItemId, queueId];
    expect(() => repo.create({ ...cable, sku: 'ELK-0043' })).toThrow();

    expect(db.select().from(items).all()).toHaveLength(1);
    expect(repo.getById(orphanItemId)).toBeUndefined();
    expect(db.select().from(syncQueue).all()).toHaveLength(1);
    expect(queue.countPending()).toBe(1);
  });

  it('validates input with the shared schema before touching the database', () => {
    const { repo, queue } = setup();
    expect(() => repo.create({ ...cable, name: '   ' })).toThrow(ZodError);
    expect(() => repo.create({ ...cable, min_stock_threshold: -1 })).toThrow(ZodError);
    expect(repo.list()).toEqual([]);
    expect(queue.countPending()).toBe(0);
  });

  it('search matches name/sku/barcode/category and treats LIKE wildcards literally', () => {
    const { repo } = setup();
    repo.create({ ...cable, sku: 'TX-1', name: '100% cotton rag', category: 'Cleaning', barcode: null });
    repo.create({ ...cable, sku: 'TX-2', name: '1000 cotton swabs', category: 'Cleaning', barcode: null });

    expect(repo.list('100%').map((i) => i.sku)).toEqual(['TX-1']);
    expect(repo.list('cotton').map((i) => i.sku)).toEqual(['TX-1', 'TX-2']);
    expect(repo.list('869000')).toEqual([]);
    expect(repo.list('tx-2').map((i) => i.sku)).toEqual(['TX-2']);
    expect(repo.list('  ')).toHaveLength(2);
  });
});
