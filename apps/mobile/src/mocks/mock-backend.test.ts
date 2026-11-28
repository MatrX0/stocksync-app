import { toSyncOperation } from '@stocksync/shared';
import { describe, expect, it } from 'vitest';
import { DuplicateSkuError } from '@/db/repositories/items';
import { createMockBackend } from './mock-backend';

function setup() {
  let clock = 1_764_280_000_000;
  const backend = createMockBackend({
    generateId: () => crypto.randomUUID(),
    now: () => clock,
    delay: async () => {
      clock += 1000;
    },
    autoSyncDelayMs: null,
    hydrateDelayMs: 0,
    syncLatencyMs: 1000,
  });
  const state = () => backend.store.getState();
  const bySku = (sku: string) => {
    const item = state().items.find((i) => i.sku === sku);
    if (!item) throw new Error(sku);
    return item;
  };
  return { backend, state, bySku, tick: (ms: number) => (clock += ms) };
}

describe('mock backend', () => {
  it('seeds 15 items, a 7-day ledger, pending and failed outbox entries', () => {
    const { state } = setup();
    expect(state().items).toHaveLength(15);
    expect(state().movements.length).toBeGreaterThan(50);
    const statuses = state().queue.map((e) => e.status);
    expect(statuses.filter((s) => s === 'PENDING')).toHaveLength(4);
    expect(statuses.filter((s) => s === 'FAILED')).toHaveLength(2);
    // Every seeded entry satisfies the wire contract.
    for (const entry of state().queue) expect(() => toSyncOperation(entry)).not.toThrow();
  });

  it('adjustStock records a delta movement, updates the projection and enqueues it atomically', () => {
    const { backend, state, bySku } = setup();
    const before = bySku('ELK-0042');
    const queued = state().queue.length;

    const movement = backend.actions.adjustStock({
      itemId: before.id,
      delta: -5,
      reason: 'SALE',
      userId: 'u1',
    });

    expect(bySku('ELK-0042').current_stock).toBe(before.current_stock - 5);
    expect(state().movements[0]).toEqual(movement);
    const entry = state().queue.at(-1)!;
    expect(state().queue).toHaveLength(queued + 1);
    expect(toSyncOperation(entry)).toMatchObject({
      entity_type: 'MOVEMENT',
      payload: { id: movement.id, delta: -5, reason: 'SALE' },
    });
    expect(JSON.parse(entry.payload)).not.toHaveProperty('current_stock');
  });

  it('rejects a zero delta without touching state', () => {
    const { backend, state, bySku } = setup();
    const snapshot = state();
    expect(() =>
      backend.actions.adjustStock({ itemId: bySku('ELK-0042').id, delta: 0, reason: 'SALE', userId: 'u1' }),
    ).toThrow();
    expect(state()).toBe(snapshot);
  });

  it('does not sync while offline, then applies FIFO and keeps 4xx rejections FAILED', async () => {
    const { backend, state } = setup();
    backend.actions.setSimulatedOffline(true);
    expect(await backend.actions.syncNow()).toEqual({ status: 'offline' });

    backend.actions.setSimulatedOffline(false);
    const result = await backend.actions.syncNow();
    expect(result).toEqual({ status: 'done', applied: 4, failed: 0 });
    expect(state().queue.map((e) => e.status)).toEqual(['FAILED', 'FAILED']);

    // Retrying: the 503 succeeds, the 403 is rejected again.
    backend.actions.retryAllFailed();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state().queue).toHaveLength(1);
    expect(state().queue[0]).toMatchObject({ status: 'FAILED', retry_count: 2 });
    expect(state().queue[0]?.last_error).toMatch(/403/);
  });

  it('marks applied movements as synced', async () => {
    const { backend, state } = setup();
    const unsynced = state().movements.filter((m) => m.synced_at === null).length;
    expect(unsynced).toBe(5); // 6 outbox entries, one of which is an ITEM edit
    await backend.actions.syncNow();
    // Only the two FAILED entries' movements remain unsynced.
    expect(state().movements.filter((m) => m.synced_at === null)).toHaveLength(2);
  });

  it('returns in-flight entries to PENDING when the connection drops mid-sync', async () => {
    let release: () => void = () => undefined;
    const backend = createMockBackend({
      generateId: () => crypto.randomUUID(),
      now: () => 1_764_280_000_000,
      delay: () => new Promise<void>((resolve) => (release = resolve)),
      autoSyncDelayMs: null,
      hydrateDelayMs: 0,
      syncLatencyMs: 1000,
    });
    const run = backend.actions.syncNow();
    expect(backend.store.getState().queue.filter((e) => e.status === 'IN_PROGRESS')).toHaveLength(4);
    backend.actions.setSimulatedOffline(true);
    release();
    expect(await run).toEqual({ status: 'interrupted' });
    const pending = backend.store.getState().queue.filter((e) => e.status === 'PENDING');
    expect(pending).toHaveLength(4);
    expect(pending[0]?.last_error).toMatch(/Connection lost/);
  });

  it('discarding a movement reverts the local stock projection', () => {
    const { backend, state, bySku } = setup();
    const hardHat = bySku('SAF-0612');
    const rejected = state().queue.find((e) => e.last_error?.includes('403'))!;
    backend.actions.discard(rejected.id);
    expect(bySku('SAF-0612').current_stock).toBe(hardHat.current_stock + 2);
    expect(state().queue.find((e) => e.id === rejected.id)).toBeUndefined();
  });

  it('item create/update/delete follow repository semantics', () => {
    const { backend, state, bySku } = setup();
    expect(() =>
      backend.actions.createItem({ sku: 'ELK-0042', name: 'Dup', category: 'X' }),
    ).toThrow(DuplicateSkuError);

    const created = backend.actions.createItem({ sku: 'NEW-1', name: 'Pallet wrap', category: 'Packaging' });
    expect(created.current_stock).toBe(0);
    const updated = backend.actions.updateItem(created.id, {
      sku: 'NEW-1',
      name: 'Pallet wrap 500 mm',
      category: 'Packaging',
    });
    expect(updated.version).toBe(2);
    backend.actions.deleteItem(created.id);
    expect(bySku('NEW-1').deleted_at).not.toBeNull();
    expect(state().queue.slice(-3).map((e) => e.action)).toEqual(['CREATE', 'UPDATE', 'DELETE']);
  });
});
