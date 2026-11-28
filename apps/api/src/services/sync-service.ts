import {
  stockStatus,
  stockStatusWorsened,
  SyncOperationSchema,
  UuidSchema,
  type ItemSyncOperation,
  type Item,
  type MovementSyncOperation,
  type StockMovement,
  type SyncOperation,
  type SyncOperationResult,
  type SyncPullResponse,
  type SyncPushResponse,
} from '@stocksync/shared';
import { z } from 'zod';
import { noopNotifier, type LowStockAlert, type LowStockNotifier } from './low-stock-alerts';
import type { ServerItem, SyncStore } from './sync-store';

export interface SyncContext {
  /** Verified Firebase UID — the only trusted source of `user_id`. */
  uid: string;
  deviceId: string;
}

/** Thrown when an operation cannot even be addressed (no valid queue_id) → whole request 400. */
export class UnaddressableOperationError extends Error {
  constructor(readonly index: number) {
    super(`operations[${index}] has no valid queue_id`);
    this.name = 'UnaddressableOperationError';
  }
}

const QueueIdOnly = z.object({ queue_id: UuidSchema });

const toItem = ({ server_updated_at: _cursor, ...item }: ServerItem): Item => item;

const sameMovement = (a: StockMovement, p: MovementSyncOperation['payload']) =>
  a.item_id === p.item_id && a.delta === p.delta && a.reason === p.reason && a.created_at === p.created_at;

interface Applied {
  result: SyncOperationResult;
  /** Set when a committed MOVEMENT made the item's stock status worse. */
  alert?: LowStockAlert;
}

export class SyncService {
  constructor(
    private readonly store: SyncStore,
    private readonly clock: () => number = Date.now,
    /** Low-stock push hook; called after the batch, outside every transaction. */
    private readonly notifier: LowStockNotifier = noopNotifier,
  ) {}

  /**
   * Applies a push batch in FIFO order, one Firestore transaction per operation.
   *
   * - Invalid operations are REJECTED individually; valid ones still apply.
   * - A transient (infrastructure) error stops the batch: already-processed results are
   *   returned and the rest stay PENDING on the device, preserving causal order
   *   (e.g. ITEM/CREATE before the MOVEMENTs that reference it). If nothing could be
   *   processed the error propagates (→ 5xx, retried with backoff).
   */
  async push(operations: unknown[], ctx: SyncContext): Promise<SyncPushResponse> {
    // Address every operation up front so a 400 never leaves a half-applied batch.
    const queueIds = operations.map((raw, index) => {
      const parsed = QueueIdOnly.safeParse(raw);
      if (!parsed.success) throw new UnaddressableOperationError(index);
      return parsed.data.queue_id;
    });

    const results: SyncOperationResult[] = [];
    const alerts: LowStockAlert[] = [];
    for (const [index, raw] of operations.entries()) {
      const queueId = queueIds[index]!;
      const parsed = SyncOperationSchema.safeParse(raw);
      if (!parsed.success) {
        results.push({ queue_id: queueId, status: 'REJECTED', error: z.prettifyError(parsed.error) });
        continue;
      }
      try {
        const applied = await this.applyOne(parsed.data, ctx);
        results.push(applied.result);
        if (applied.alert) alerts.push(applied.alert);
      } catch (error) {
        if (results.length === 0) throw error;
        break; // transient failure: stop here, keep FIFO order for the rest
      }
    }

    // Side effects only after commit (transactions may be retried). Fire-and-forget:
    // a push notification must never delay or fail the sync response.
    if (alerts.length > 0) void this.notifier.notify(alerts);

    return {
      server_time: this.clock(),
      results,
      synced_ids: results.filter((r) => r.status !== 'REJECTED').map((r) => r.queue_id),
      failed_items: results
        .filter((r) => r.status === 'REJECTED')
        .map((r) => ({ queue_id: r.queue_id, reason: r.error ?? 'Rejected' })),
    };
  }

  async apply(operation: SyncOperation, ctx: SyncContext): Promise<SyncOperationResult> {
    return (await this.applyOne(operation, ctx)).result;
  }

  private async applyOne(operation: SyncOperation, ctx: SyncContext): Promise<Applied> {
    if (operation.entity_type === 'ITEM') return { result: await this.applyItem(operation) };
    const { result, before, after } = await this.applyMovement(operation, ctx);
    if (result.status !== 'APPLIED' || !before || !after || after.deleted_at !== null) return { result };
    const previousStatus = stockStatus(before);
    const status = stockStatus(after);
    if (status === 'healthy' || !stockStatusWorsened(previousStatus, status)) return { result };
    return {
      result,
      alert: { item: toItem(after), previousStatus, status, movementId: operation.payload.id, uid: ctx.uid, deviceId: ctx.deviceId },
    };
  }

  /**
   * Delta Ledger + idempotency. Inside one transaction:
   *   movement exists → ALREADY_APPLIED (stock untouched — retries never double-count);
   *   otherwise create the movement and apply `current_stock += delta` atomically.
   * Concurrent deltas on the same item serialize through the transaction (−5 and −3 → −8).
   */
  private applyMovement(
    op: MovementSyncOperation,
    ctx: SyncContext,
  ): Promise<{ result: SyncOperationResult; before?: ServerItem; after?: ServerItem }> {
    const p = op.payload;
    return this.store.transaction(async (tx) => {
      const existing = await tx.getMovement(p.id);
      const item = await tx.getItem(p.item_id);

      if (existing) {
        if (!sameMovement(existing, p)) {
          return {
            result: {
              queue_id: op.queue_id,
              status: 'REJECTED',
              error: `Movement id ${p.id} was already used for a different movement`,
            },
          };
        }
        return {
          result: { queue_id: op.queue_id, status: 'ALREADY_APPLIED', ...(item ? { new_stock: item.current_stock } : {}) },
        };
      }
      if (!item) {
        return {
          result: {
            queue_id: op.queue_id,
            status: 'REJECTED',
            error: `Item ${p.item_id} does not exist on the server. Its ITEM change must sync first.`,
          },
        };
      }

      const now = this.clock();
      const newStock = item.current_stock + p.delta; // negative stock is recorded, not blocked (ADR-002)
      const after: ServerItem = { ...item, current_stock: newStock, server_updated_at: now };
      tx.createMovement({ ...p, user_id: ctx.uid, device_id: ctx.deviceId, synced_at: now });
      tx.putItem(after);
      return { result: { queue_id: op.queue_id, status: 'APPLIED', new_stock: newStock }, before: item, after };
    });
  }

  /**
   * Item metadata: Last-Write-Wins on the client `updated_at` (ties broken by `version`).
   * Soft deletes are final: a delete always applies, and a deleted item is never
   * resurrected by a later (or older) edit. `current_stock` is never taken from the
   * client — it only changes through movements.
   */
  private applyItem(op: ItemSyncOperation): Promise<SyncOperationResult> {
    const p = op.payload;
    return this.store.transaction(async (tx) => {
      const existing = await tx.getItem(p.id);
      const now = this.clock();

      if (!existing) {
        tx.putItem({ ...p, current_stock: 0, server_updated_at: now });
        return { queue_id: op.queue_id, status: 'APPLIED', new_stock: 0 };
      }

      const incomingDeleted = p.deleted_at !== null;
      const existingDeleted = existing.deleted_at !== null;

      if (existingDeleted && !incomingDeleted) {
        return { queue_id: op.queue_id, status: 'STALE', error: 'Item was deleted on the server; deletions are final.' };
      }
      if (existingDeleted && incomingDeleted) {
        return { queue_id: op.queue_id, status: 'ALREADY_APPLIED', new_stock: existing.current_stock };
      }
      if (incomingDeleted) {
        tx.putItem({
          ...existing,
          deleted_at: p.deleted_at,
          version: Math.max(existing.version, p.version),
          updated_at: Math.max(existing.updated_at, p.updated_at),
          server_updated_at: now,
        });
        return { queue_id: op.queue_id, status: 'APPLIED', new_stock: existing.current_stock };
      }

      const newer = p.updated_at > existing.updated_at || (p.updated_at === existing.updated_at && p.version > existing.version);
      if (!newer) {
        const replay = p.updated_at === existing.updated_at && p.version === existing.version;
        return replay
          ? { queue_id: op.queue_id, status: 'ALREADY_APPLIED', new_stock: existing.current_stock }
          : {
              queue_id: op.queue_id,
              status: 'STALE',
              error: `Server copy is newer (updated_at ${existing.updated_at} > ${p.updated_at}); keeping it.`,
            };
      }

      tx.putItem({ ...p, current_stock: existing.current_stock, server_updated_at: now });
      return { queue_id: op.queue_id, status: 'APPLIED', new_stock: existing.current_stock };
    });
  }

  /**
   * Changes at or after `since` (inclusive range; clients upsert idempotently).
   * With pagination the cursor never passes a record that was not returned.
   */
  async pull(since: number, limit: number): Promise<SyncPullResponse> {
    const serverTime = this.clock();
    const [items, movements] = await Promise.all([
      this.store.itemsChangedSince(since, limit + 1),
      this.store.movementsSyncedSince(since, limit + 1),
    ]);
    const itemsTruncated = items.length > limit;
    const movementsTruncated = movements.length > limit;
    const pageItems = items.slice(0, limit);
    const pageMovements = movements.slice(0, limit);

    const lastItem = pageItems.at(-1)?.server_updated_at;
    const lastMovement = pageMovements.at(-1)?.synced_at;
    let cursor: number;
    if (itemsTruncated || movementsTruncated) {
      const bounds = [itemsTruncated ? lastItem : undefined, movementsTruncated ? lastMovement : undefined].filter(
        (v): v is number => v !== undefined,
      );
      cursor = Math.min(...bounds);
      // Guard: more than `limit` records in one millisecond must not stall pagination.
      if (cursor <= since) cursor = since + 1;
    } else {
      cursor = Math.max(since, lastItem ?? since, lastMovement ?? since);
    }

    return {
      server_time: serverTime,
      items: pageItems.map(toItem),
      movements: pageMovements,
      cursor,
      has_more: itemsTruncated || movementsTruncated,
    };
  }

  /**
   * Targeted reconcile pull (`item_ids`): the current server copy of exactly these items,
   * soft-deleted included. No movements; the cursor does not move.
   */
  async pullItems(ids: readonly string[], since: number): Promise<SyncPullResponse> {
    const items = await this.store.getItems(ids);
    return { server_time: this.clock(), items: items.map(toItem), movements: [], cursor: since, has_more: false };
  }

  async audit(itemId: string, limit: number): Promise<{ item: Item; movements: StockMovement[]; truncated: boolean } | null> {
    const item = await this.store.getItem(itemId);
    if (!item) return null;
    const movements = await this.store.movementsForItem(itemId, limit + 1);
    return { item: toItem(item), movements: movements.slice(0, limit), truncated: movements.length > limit };
  }

  getItem(itemId: string): Promise<ServerItem | null> {
    return this.store.getItem(itemId);
  }
}
