import {
  ItemInputSchema,
  MovementSyncPayloadSchema,
  SyncOperationSchema,
  type Item,
  type ItemInputDraft,
  type ItemSyncPayload,
  type MovementReason,
  type StockMovement,
  type SyncQueueEntry,
} from '@stocksync/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { DuplicateSkuError, ItemNotFoundError } from '@/db/repositories/items';
import type { OutboxOperation } from '@/db/repositories/sync-queue';
import { createSeedData, DEMO_DEVICE_ID } from './seed';

/**
 * In-memory stand-in for "SQLite + SyncEngine + Sync API" used while the UI is built.
 *
 * It deliberately follows the real architectural rules so the UI is honest:
 * - every mutation updates local state AND appends a validated PENDING outbox entry together;
 * - stock only changes through immutable delta movements (never absolute counts);
 * - the fake server applies entries in FIFO order, can be offline, and can reject (4xx)
 *   or fail (5xx) individual entries.
 *
 * Phase 3 replaces this module behind the same hooks (src/hooks) — screens don't change.
 */

export interface MockState {
  /** False until the (simulated) local database has loaded. */
  hydrated: boolean;
  items: Item[];
  /** Newest first. */
  movements: StockMovement[];
  /** FIFO (insertion) order. */
  queue: SyncQueueEntry[];
  simulatedOffline: boolean;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  /** Mock-server behavior: queue ids that will be rejected with this 4xx message. */
  rejections: Record<string, string>;
}

export interface MockBackendDeps {
  generateId: () => string;
  now: () => number;
  /** Simulated latency. */
  delay: (ms: number) => Promise<void>;
  /** Debounce before an automatic sync after a change while online; null disables auto-sync. */
  autoSyncDelayMs: number | null;
  /** Simulated local DB load time; 0 = hydrated immediately. */
  hydrateDelayMs: number;
  /** Simulated server round trip for a sync batch. */
  syncLatencyMs: number;
}

export interface AdjustStockInput {
  itemId: string;
  delta: number;
  reason: MovementReason;
  userId: string;
}

export type SyncRunResult =
  | { status: 'offline' }
  | { status: 'busy' }
  | { status: 'idle' }
  | { status: 'interrupted' }
  | { status: 'done'; applied: number; failed: number };

const CONNECTION_LOST = 'Connection lost during sync. Will retry when you are back online.';

export function createMockBackend(deps: MockBackendDeps) {
  const { generateId, now, delay } = deps;

  const initialState = (): MockState => ({
    hydrated: deps.hydrateDelayMs === 0,
    ...createSeedData({ generateId, now: now() }),
    simulatedOffline: false,
    isSyncing: false,
    lastSyncedAt: now() - 26 * 60_000,
  });

  const store: StoreApi<MockState> = createStore<MockState>(initialState);
  const { getState, setState } = store;

  let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleSync(delayMs: number | null = deps.autoSyncDelayMs): void {
    if (delayMs === null) return;
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      autoSyncTimer = null;
      void syncNow();
    }, delayMs);
  }

  /** Validates against the wire contract — an invalid operation never reaches the outbox. */
  function buildEntry(operation: OutboxOperation): SyncQueueEntry {
    const validated = SyncOperationSchema.parse({ ...operation, queue_id: generateId() });
    return {
      id: validated.queue_id,
      entity_type: validated.entity_type,
      action: validated.action,
      payload: JSON.stringify(validated.payload),
      status: 'PENDING',
      retry_count: 0,
      last_error: null,
      created_at: now(),
    };
  }

  const toItemPayload = ({ current_stock: _stock, ...payload }: Item): ItemSyncPayload => payload;

  function activeItem(id: string): Item {
    const item = getState().items.find((candidate) => candidate.id === id && candidate.deleted_at === null);
    if (!item) throw new ItemNotFoundError(id);
    return item;
  }

  function assertSkuAvailable(sku: string, exceptId?: string): void {
    const clash = getState().items.some(
      (item) => item.deleted_at === null && item.sku === sku && item.id !== exceptId,
    );
    if (clash) throw new DuplicateSkuError(sku);
  }

  /** Replace one item and append one outbox entry in a single state transition (atomic). */
  function commitItem(next: Item, entry: SyncQueueEntry): void {
    setState((state) => ({
      items: state.items.some((item) => item.id === next.id)
        ? state.items.map((item) => (item.id === next.id ? next : item))
        : [...state.items, next],
      queue: [...state.queue, entry],
    }));
    if (!getState().simulatedOffline) scheduleSync();
  }

  async function syncNow(): Promise<SyncRunResult> {
    const state = getState();
    if (state.simulatedOffline) return { status: 'offline' };
    if (state.isSyncing) return { status: 'busy' };
    if (!state.queue.some((entry) => entry.status === 'PENDING')) return { status: 'idle' };

    const batch = new Set(state.queue.filter((e) => e.status === 'PENDING').map((e) => e.id));
    setState((s) => ({
      isSyncing: true,
      queue: s.queue.map((e) => (batch.has(e.id) ? { ...e, status: 'IN_PROGRESS' } : e)),
    }));

    await delay(deps.syncLatencyMs);

    if (getState().simulatedOffline) {
      setState((s) => ({
        isSyncing: false,
        queue: s.queue.map((e) =>
          batch.has(e.id)
            ? { ...e, status: 'PENDING', retry_count: e.retry_count + 1, last_error: CONNECTION_LOST }
            : e,
        ),
      }));
      return { status: 'interrupted' };
    }

    const finishedAt = now();
    const { rejections } = getState();
    const appliedMovementIds = new Set<string>();
    let applied = 0;
    let failed = 0;

    setState((s) => {
      const queue: SyncQueueEntry[] = [];
      for (const entry of s.queue) {
        if (!batch.has(entry.id) || entry.status !== 'IN_PROGRESS') {
          queue.push(entry);
          continue;
        }
        const rejection = rejections[entry.id];
        if (rejection) {
          failed += 1;
          queue.push({ ...entry, status: 'FAILED', retry_count: entry.retry_count + 1, last_error: rejection });
          continue;
        }
        applied += 1;
        if (entry.entity_type === 'MOVEMENT') {
          const parsed = MovementSyncPayloadSchema.safeParse(JSON.parse(entry.payload));
          if (parsed.success) appliedMovementIds.add(parsed.data.id);
        }
      }
      return {
        queue,
        isSyncing: false,
        lastSyncedAt: finishedAt,
        movements: s.movements.map((m) =>
          appliedMovementIds.has(m.id) ? { ...m, synced_at: finishedAt } : m,
        ),
      };
    });

    // Changes made while the batch was in flight go out in the next batch.
    if (getState().queue.some((e) => e.status === 'PENDING')) scheduleSync();
    return { status: 'done', applied, failed };
  }

  const actions = {
    /** Finishes the simulated local-database load. */
    async hydrate(): Promise<void> {
      if (getState().hydrated) return;
      await delay(deps.hydrateDelayMs);
      setState({ hydrated: true });
    },

    createItem(draft: ItemInputDraft): Item {
      const input = ItemInputSchema.parse(draft);
      assertSkuAvailable(input.sku);
      const item: Item = {
        id: generateId(),
        ...input,
        current_stock: 0,
        version: 1,
        updated_at: now(),
        deleted_at: null,
      };
      commitItem(item, buildEntry({ entity_type: 'ITEM', action: 'CREATE', payload: toItemPayload(item) }));
      return item;
    },

    updateItem(id: string, draft: ItemInputDraft): Item {
      const input = ItemInputSchema.parse(draft);
      const existing = activeItem(id);
      const changed = (['sku', 'barcode', 'name', 'category', 'min_stock_threshold'] as const).some(
        (field) => existing[field] !== input[field],
      );
      if (!changed) return existing;
      assertSkuAvailable(input.sku, id);
      const updated: Item = {
        ...existing,
        ...input,
        version: existing.version + 1,
        updated_at: Math.max(now(), existing.updated_at + 1),
      };
      commitItem(updated, buildEntry({ entity_type: 'ITEM', action: 'UPDATE', payload: toItemPayload(updated) }));
      return updated;
    },

    deleteItem(id: string): Item {
      const existing = activeItem(id);
      const timestamp = Math.max(now(), existing.updated_at + 1);
      const deleted: Item = { ...existing, version: existing.version + 1, updated_at: timestamp, deleted_at: timestamp };
      commitItem(deleted, buildEntry({ entity_type: 'ITEM', action: 'DELETE', payload: toItemPayload(deleted) }));
      return deleted;
    },

    /**
     * Delta Ledger: records an immutable movement, applies it to the optimistic local stock
     * projection, and enqueues MOVEMENT/CREATE — all in one state transition.
     */
    adjustStock({ itemId, delta, reason, userId }: AdjustStockInput): StockMovement {
      const item = activeItem(itemId);
      const movement: StockMovement = {
        id: generateId(),
        item_id: item.id,
        delta,
        reason,
        user_id: userId,
        device_id: DEMO_DEVICE_ID,
        created_at: now(),
        synced_at: null,
      };
      const payload = MovementSyncPayloadSchema.parse(movement);
      const entry = buildEntry({ entity_type: 'MOVEMENT', action: 'CREATE', payload });
      setState((state) => ({
        items: state.items.map((i) => (i.id === item.id ? { ...i, current_stock: i.current_stock + delta } : i)),
        movements: [movement, ...state.movements],
        queue: [...state.queue, entry],
      }));
      if (!getState().simulatedOffline) scheduleSync();
      return movement;
    },

    syncNow,

    /** FAILED → PENDING, then sync straight away when online. */
    retry(queueId: string): void {
      setState((state) => ({
        queue: state.queue.map((e) =>
          e.id === queueId && e.status === 'FAILED' ? { ...e, status: 'PENDING', last_error: null } : e,
        ),
      }));
      if (!getState().simulatedOffline) void syncNow();
    },

    retryAllFailed(): void {
      setState((state) => ({
        queue: state.queue.map((e) => (e.status === 'FAILED' ? { ...e, status: 'PENDING', last_error: null } : e)),
      }));
      if (!getState().simulatedOffline) void syncNow();
    },

    /**
     * Drops an entry that will never reach the server. A discarded movement is also
     * reverted locally, so the stock projection matches what the server will have.
     */
    discard(queueId: string): void {
      const entry = getState().queue.find((e) => e.id === queueId);
      if (!entry || entry.status === 'IN_PROGRESS') return;
      let reverted: { itemId: string; delta: number; movementId: string } | null = null;
      if (entry.entity_type === 'MOVEMENT') {
        const parsed = MovementSyncPayloadSchema.safeParse(JSON.parse(entry.payload));
        if (parsed.success) {
          reverted = { itemId: parsed.data.item_id, delta: parsed.data.delta, movementId: parsed.data.id };
        }
      }
      setState((state) => ({
        queue: state.queue.filter((e) => e.id !== queueId),
        items: reverted
          ? state.items.map((i) =>
              i.id === reverted.itemId ? { ...i, current_stock: i.current_stock - reverted.delta } : i,
            )
          : state.items,
        movements: reverted ? state.movements.filter((m) => m.id !== reverted.movementId) : state.movements,
      }));
    },

    setSimulatedOffline(offline: boolean): void {
      setState({ simulatedOffline: offline });
      if (offline) {
        if (autoSyncTimer) clearTimeout(autoSyncTimer);
        autoSyncTimer = null;
      } else if (getState().queue.some((e) => e.status === 'PENDING')) {
        // Back online: flush the outbox, as the NetInfo-driven SyncEngine will in Phase 3.
        scheduleSync(600);
      }
    },

    reset(): void {
      if (autoSyncTimer) clearTimeout(autoSyncTimer);
      autoSyncTimer = null;
      setState({ ...initialState(), hydrated: true });
    },
  };

  return { store, actions };
}

export type MockBackend = ReturnType<typeof createMockBackend>;
