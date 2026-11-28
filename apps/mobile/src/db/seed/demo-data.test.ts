import { toSyncOperation } from '@stocksync/shared';
import { describe, expect, it } from 'vitest';
import { eraseLocalData } from '../maintenance';
import { createItemRepository } from '../repositories/items';
import { createSyncQueueRepository } from '../repositories/sync-queue';
import { items, stockMovements } from '../schema';
import { createTestDatabase } from '../testing/create-test-database';
import { ean13, seedDemoData } from './demo-data';

describe('demo seed + scanner lookup', () => {
  it('seeds 15 items, synced history and genuine PENDING outbox entries; only into an empty DB', async () => {
    const { db } = await createTestDatabase();
    const deps = { db, generateId: () => crypto.randomUUID(), now: () => 1_764_280_000_000 };
    expect(seedDemoData({ ...deps, userId: 'demo-staff', deviceId: 'dev' })).toBe(true);
    expect(seedDemoData({ ...deps, userId: 'demo-staff', deviceId: 'dev' })).toBe(false);

    const all = db.select().from(items).all();
    expect(all).toHaveLength(15);
    expect(all.find((i) => i.sku === 'ELK-0042')?.current_stock).toBe(64);
    expect(all.find((i) => i.sku === 'PKG-0715')?.current_stock).toBe(320);

    const queue = createSyncQueueRepository(db).list();
    expect(queue.map((e) => `${e.entity_type}/${e.action}`)).toEqual([
      'MOVEMENT/CREATE',
      'MOVEMENT/CREATE',
      'MOVEMENT/CREATE',
      'MOVEMENT/CREATE',
      'ITEM/UPDATE',
    ]);
    for (const entry of queue) expect(() => toSyncOperation(entry)).not.toThrow();

    const unsynced = db.select().from(stockMovements).all().filter((m) => m.synced_at === null);
    expect(unsynced).toHaveLength(4);

    eraseLocalData(db);
    expect(db.select().from(items).all()).toHaveLength(0);
    expect(createSyncQueueRepository(db).list()).toHaveLength(0);
  });

  it('finds items by exact barcode or case-insensitive SKU, never deleted ones', async () => {
    const { db } = await createTestDatabase();
    const deps = { db, generateId: () => crypto.randomUUID(), now: () => 1_764_280_000_000 };
    seedDemoData({ ...deps, userId: 'u', deviceId: 'd' });
    const repo = createItemRepository(deps);

    expect(repo.findByCode(ean13('869000104201'))?.sku).toBe('ELK-0042');
    expect(repo.findByCode('  elk-0042 ')?.sku).toBe('ELK-0042');
    expect(repo.findByCode('8690000000000')).toBeUndefined();
    expect(repo.findByCode('')).toBeUndefined();
    expect(repo.sampleBarcode()).toMatch(/^\d{13}$/);

    const drill = repo.findByCode('TLS-0804')!;
    repo.softDelete(drill.id);
    expect(repo.findByCode('TLS-0804')).toBeUndefined();
  });
});
