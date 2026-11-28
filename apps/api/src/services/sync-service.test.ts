import {
  LowStockReportResponseSchema,
  SyncPullResponseSchema,
  SyncPushResponseSchema,
  type SyncOperation,
} from '@stocksync/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeClock, itemOp, itemPayload, movementOp, uuid } from '../test/fixtures';
import { storeHarnesses } from '../test/stores';
import { MemorySyncStore } from './memory-sync-store';
import { ReportService } from './report-service';
import { SyncService, UnaddressableOperationError, type SyncContext } from './sync-service';
import type { SyncStore } from './sync-store';

const deviceA: SyncContext = { uid: 'user-a', deviceId: 'device-a' };
const deviceB: SyncContext = { uid: 'user-b', deviceId: 'device-b' };

for (const harness of storeHarnesses()) {
  describe(`SyncService on ${harness.name}`, () => {
    let store: SyncStore;
    let service: SyncService;

    const push = async (ops: SyncOperation[], ctx = deviceA) => SyncPushResponseSchema.parse(await service.push(ops, ctx));
    const stockOf = async (id: string) => (await store.getItem(id))?.current_stock;

    /** An item that exists on the server with `stock` units, via a RESTOCK movement. */
    async function seededItem(stock = 50) {
      const payload = itemPayload();
      await push([itemOp('CREATE', payload)]);
      if (stock !== 0) await push([movementOp(payload.id, stock)]);
      return payload;
    }

    beforeEach(async () => {
      store = await harness.create();
      service = new SyncService(store, fakeClock().now);
    });
    afterAll(() => harness.teardown());

    describe('(a) idempotency: a duplicate movement.id never double-applies its delta', () => {
      it('replayed push → ALREADY_APPLIED, stock changed once', async () => {
        const item = await seededItem(50);
        const op = movementOp(item.id, -5);

        const first = await push([op]);
        const retry = await push([op]); // e.g. the response was lost and the device retried

        expect(first.results[0]).toMatchObject({ status: 'APPLIED', new_stock: 45 });
        expect(retry.results[0]).toMatchObject({ status: 'ALREADY_APPLIED', new_stock: 45 });
        expect(retry.synced_ids).toEqual([op.queue_id]);
        expect(await stockOf(item.id)).toBe(45);
        expect(await store.movementsForItem(item.id, 10)).toHaveLength(2); // restock + one sale
      });

      it('the same movement twice in one batch applies once', async () => {
        const item = await seededItem(50);
        const op = movementOp(item.id, -5);
        const res = await push([op, { ...op, queue_id: uuid() }]);
        expect(res.results.map((r) => r.status)).toEqual(['APPLIED', 'ALREADY_APPLIED']);
        expect(await stockOf(item.id)).toBe(45);
      });

      it('concurrent duplicate pushes apply exactly once', async () => {
        const item = await seededItem(50);
        const op = movementOp(item.id, -5);
        const responses = await Promise.all([push([op]), push([op]), push([op])]);
        const statuses = responses.map((r) => r.results[0]?.status).sort();
        expect(statuses).toEqual(['ALREADY_APPLIED', 'ALREADY_APPLIED', 'APPLIED']);
        expect(await stockOf(item.id)).toBe(45);
      });

      it('rejects a reused movement id carrying different content, without touching stock', async () => {
        const item = await seededItem(50);
        const id = uuid();
        await push([movementOp(item.id, -5, { id })]);
        const res = await push([movementOp(item.id, -40, { id })]);
        expect(res.results[0]).toMatchObject({ status: 'REJECTED' });
        expect(res.failed_items[0]?.reason).toMatch(/already used/);
        expect(await stockOf(item.id)).toBe(45);
      });
    });

    describe('(b) delta ledger: concurrent deltas are additive, never lost', () => {
      it('−5 and −3 from two offline devices pushed at the same time → −8', async () => {
        const item = await seededItem(50);
        const [a, b] = await Promise.all([
          push([movementOp(item.id, -5)], deviceA),
          push([movementOp(item.id, -3)], deviceB),
        ]);
        expect(a.results[0]?.status).toBe('APPLIED');
        expect(b.results[0]?.status).toBe('APPLIED');
        expect(await stockOf(item.id)).toBe(42);

        const ledger = await store.movementsForItem(item.id, 10);
        expect(ledger.map((m) => m.delta).sort((x, y) => x - y)).toEqual([-5, -3, 50]);
        expect(ledger.find((m) => m.delta === -3)).toMatchObject({ user_id: 'user-b', device_id: 'device-b' });
        if (store instanceof MemorySyncStore) expect(store.stats.conflicts).toBeGreaterThan(0); // real contention happened
      });

      it('records negative stock instead of blocking it (flagged by the count, ADR-002)', async () => {
        const item = await seededItem(2);
        const res = await push([movementOp(item.id, -5)]);
        expect(res.results[0]).toMatchObject({ status: 'APPLIED', new_stock: -3 });
      });

      it('rejects a movement for an item the server does not know', async () => {
        const res = await push([movementOp(uuid(), -1)]);
        expect(res.results[0]).toMatchObject({ status: 'REJECTED' });
        expect(res.failed_items[0]?.reason).toMatch(/does not exist on the server/);
      });
    });

    describe('(c) Last-Write-Wins on item metadata', () => {
      it('an older ITEM update never overwrites a newer one', async () => {
        const created = itemPayload({ name: 'v1', updated_at: 1_000, version: 1 });
        await push([itemOp('CREATE', created)]);

        const newer = await push([itemOp('UPDATE', { ...created, name: 'v3 (newer)', updated_at: 3_000, version: 3 })]);
        const older = await push([itemOp('UPDATE', { ...created, name: 'v2 (older)', updated_at: 2_000, version: 2 })]);

        expect(newer.results[0]?.status).toBe('APPLIED');
        expect(older.results[0]).toMatchObject({ status: 'STALE' });
        expect(older.synced_ids).toHaveLength(1); // device drops it; pull brings the winner
        expect((await store.getItem(created.id))?.name).toBe('v3 (newer)');
      });

      it('a replay of the same version is ALREADY_APPLIED; ties break on version', async () => {
        const created = itemPayload({ updated_at: 5_000, version: 2 });
        await push([itemOp('CREATE', created)]);
        expect((await push([itemOp('UPDATE', created)])).results[0]?.status).toBe('ALREADY_APPLIED');
        const tie = await push([itemOp('UPDATE', { ...created, name: 'tie, higher version', version: 3 })]);
        expect(tie.results[0]?.status).toBe('APPLIED');
      });

      it('metadata updates never touch the server stock', async () => {
        const item = await seededItem(50);
        await push([itemOp('UPDATE', { ...item, name: 'renamed', updated_at: 9_000, version: 2 })]);
        expect(await store.getItem(item.id)).toMatchObject({ name: 'renamed', current_stock: 50 });
      });

      it('deletes are final: applied even against a newer edit, never resurrected', async () => {
        const created = itemPayload({ updated_at: 1_000 });
        await push([itemOp('CREATE', created)]);
        await push([itemOp('UPDATE', { ...created, name: 'edited later', updated_at: 5_000, version: 2 })]);

        const del = await push([itemOp('DELETE', { ...created, deleted_at: 3_000, updated_at: 3_000, version: 2 })]);
        expect(del.results[0]?.status).toBe('APPLIED');
        expect((await store.getItem(created.id))?.deleted_at).toBe(3_000);

        const revive = await push([itemOp('UPDATE', { ...created, name: 'revived?', updated_at: 9_000, version: 9 })]);
        expect(revive.results[0]?.status).toBe('STALE');
        expect((await store.getItem(created.id))?.deleted_at).toBe(3_000);
        expect((await push([itemOp('DELETE', { ...created, deleted_at: 4_000, updated_at: 4_000 })])).results[0]?.status).toBe(
          'ALREADY_APPLIED',
        );
      });
    });

    describe('batch semantics', () => {
      it('a bad operation is rejected on its own; valid ones in the same batch still apply', async () => {
        const item = itemPayload();
        const bad = { ...movementOp(item.id, 0) }; // zero delta fails the shared schema
        const res = await push([itemOp('CREATE', item), bad, movementOp(item.id, 7)]);
        expect(res.results.map((r) => r.status)).toEqual(['APPLIED', 'REJECTED', 'APPLIED']);
        expect(res.synced_ids).toHaveLength(2);
        expect(res.failed_items).toEqual([{ queue_id: bad.queue_id, reason: expect.stringMatching(/delta/) }]);
        expect(await stockOf(item.id)).toBe(7);
      });

      it('refuses the whole batch (nothing applied) when an operation has no queue_id', async () => {
        const item = itemPayload();
        await expect(service.push([itemOp('CREATE', item), { entity_type: 'ITEM' }], deviceA)).rejects.toThrow(
          UnaddressableOperationError,
        );
        expect(await store.getItem(item.id)).toBeNull();
      });

      it('never trusts client stock or user ids: stock starts at 0, user_id comes from the token', async () => {
        const item = itemPayload();
        await push([itemOp('CREATE', { ...item, current_stock: 999 } as typeof item)]);
        expect(await stockOf(item.id)).toBe(0);
        await push([movementOp(item.id, 3)], { uid: 'token-uid', deviceId: 'dev-9' });
        expect((await store.movementsForItem(item.id, 1))[0]).toMatchObject({ user_id: 'token-uid', device_id: 'dev-9' });
      });
    });

    describe('pull', () => {
      it('returns items and movements changed since the cursor; the cursor only moves forward', async () => {
        const item = await seededItem(10);
        const full = SyncPullResponseSchema.parse(await service.pull(0, 500));
        expect(full.items.map((i) => i.id)).toEqual([item.id]);
        expect(full.items[0]?.current_stock).toBe(10);
        expect(full.movements).toHaveLength(1);
        expect(full.has_more).toBe(false);

        const quiet = await service.pull(full.cursor, 500);
        expect(quiet.cursor).toBe(full.cursor); // inclusive: last record may repeat, cursor holds

        await push([movementOp(item.id, -4)]);
        const delta = await service.pull(full.cursor, 500);
        expect(delta.items[0]?.current_stock).toBe(6); // stock changes bump server_updated_at
        expect(delta.movements.some((m) => m.delta === -4)).toBe(true);
        expect(delta.cursor).toBeGreaterThan(full.cursor);
      });

      it('includes soft-deleted items so other devices can apply the delete', async () => {
        const item = await seededItem(0);
        const cursor = (await service.pull(0, 500)).cursor;
        await push([itemOp('DELETE', { ...item, deleted_at: 7_000, updated_at: 7_000, version: 2 })]);
        const res = await service.pull(cursor, 500);
        expect(res.items.find((i) => i.id === item.id)?.deleted_at).toBe(7_000);
      });

      it('targeted reconcile pull returns exactly the requested items, deleted included', async () => {
        const kept = await seededItem(7);
        const deleted = await seededItem(0);
        await push([itemOp('DELETE', { ...deleted, deleted_at: 8_000, updated_at: 8_000, version: 2 })]);
        const res = SyncPullResponseSchema.parse(await service.pullItems([kept.id, deleted.id, uuid()], 42));
        expect(res.items.map((i) => i.id).sort()).toEqual([kept.id, deleted.id].sort());
        expect(res.items.find((i) => i.id === kept.id)?.current_stock).toBe(7);
        expect(res).toMatchObject({ movements: [], cursor: 42, has_more: false });
      });

      it('low-stock queries: active items only, and one item’s movements since a time', async () => {
        const low = await seededItem(3);
        const gone = await seededItem(1);
        await push([itemOp('DELETE', { ...gone, deleted_at: 9_000, updated_at: 9_000, version: 2 })]);
        await push([movementOp(low.id, -1, { createdAt: 5_000 }), movementOp(low.id, -1, { createdAt: 50_000 })]);

        const active = await store.activeItems();
        expect(active.map((i) => i.id)).toEqual([low.id]);
        const recent = await store.movementsForItemSince(low.id, 10_000);
        expect(recent.map((m) => m.created_at)).toEqual([50_000]);

        const report = LowStockReportResponseSchema.parse(await new ReportService(store, () => 50_000 + 1).lowStock());
        expect(report.items.map((e) => [e.item.id, e.status, e.item.current_stock])).toEqual([[low.id, 'low', 1]]);
      });

      it('paginates without losing records', async () => {
        const ids = new Set<string>();
        for (let i = 0; i < 5; i++) ids.add((await seededItem(0)).id);

        const seen = new Set<string>();
        let cursor = 0;
        for (let page = 0; page < 10; page++) {
          const res = await service.pull(cursor, 2);
          res.items.forEach((i) => seen.add(i.id));
          cursor = res.cursor;
          if (!res.has_more) break;
        }
        expect(seen).toEqual(ids);
      });
    });
  });
}

describe('MemorySyncStore under heavy contention', () => {
  it('20 concurrent −1 deltas on one item → −20, with conflicts retried', async () => {
    const store = new MemorySyncStore();
    const service = new SyncService(store, fakeClock().now);
    const item = itemPayload();
    await service.push([itemOp('CREATE', item)], deviceA);
    await service.push([movementOp(item.id, 100)], deviceA);

    await Promise.all(
      Array.from({ length: 20 }, (_, i) => service.push([movementOp(item.id, -1)], { uid: `u${i}`, deviceId: `d${i}` })),
    );
    expect((await store.getItem(item.id))?.current_stock).toBe(80);
    expect(store.stats.conflicts).toBeGreaterThan(0);
  });
});
