import { MovementSyncPayloadSchema, ItemSyncPayloadSchema, type Item, type ItemInputDraft, type StockMovement } from '@stocksync/shared';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { stockStatus, type StockStatus } from '@/domain/stock';
import { mockBackend } from '@/mocks';
import type { MockState } from '@/mocks/mock-backend';

export type InventoryFilter = 'all' | 'low' | 'out';

export interface InventoryItem extends Item {
  status: StockStatus;
  /** Has outbox entries that have not reached the server yet. */
  hasPendingChanges: boolean;
}

export interface InventoryCounts {
  all: number;
  low: number;
  out: number;
}

const selectItems = (s: MockState) => s.items;
const selectQueue = (s: MockState) => s.queue;
const selectHydrated = (s: MockState) => s.hydrated;
const selectMovements = (s: MockState) => s.movements;

/** Item ids referenced by unsynced outbox entries. Payloads are parsed, never trusted. */
function useItemIdsWithPendingChanges(): ReadonlySet<string> {
  const queue = useStore(mockBackend.store, selectQueue);
  return useMemo(() => {
    const ids = new Set<string>();
    for (const entry of queue) {
      let raw: unknown;
      try {
        raw = JSON.parse(entry.payload);
      } catch {
        continue;
      }
      const parsed =
        entry.entity_type === 'MOVEMENT'
          ? MovementSyncPayloadSchema.safeParse(raw)
          : ItemSyncPayloadSchema.safeParse(raw);
      if (!parsed.success) continue;
      ids.add('item_id' in parsed.data ? parsed.data.item_id : parsed.data.id);
    }
    return ids;
  }, [queue]);
}

function useActiveInventory(): InventoryItem[] {
  const items = useStore(mockBackend.store, selectItems);
  const pending = useItemIdsWithPendingChanges();
  return useMemo(
    () =>
      items
        .filter((item) => item.deleted_at === null)
        .map((item) => ({ ...item, status: stockStatus(item), hasPendingChanges: pending.has(item.id) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [items, pending],
  );
}

function matches(item: Item, term: string): boolean {
  return (
    item.name.toLowerCase().includes(term) ||
    item.sku.toLowerCase().includes(term) ||
    item.category.toLowerCase().includes(term) ||
    (item.barcode?.includes(term) ?? false)
  );
}

export interface UseInventoryResult {
  isLoading: boolean;
  items: InventoryItem[];
  /** Counts for the filter chips, after search is applied. */
  counts: InventoryCounts;
}

/**
 * Active inventory, searched and filtered.
 * Phase 3: backed by `itemRepository.activeItemsQuery()` via useLiveQuery.
 */
export function useInventory({ search, filter }: { search: string; filter: InventoryFilter }): UseInventoryResult {
  const hydrated = useStore(mockBackend.store, selectHydrated);
  const all = useActiveInventory();

  return useMemo(() => {
    const term = search.trim().toLowerCase();
    const searched = term ? all.filter((item) => matches(item, term)) : all;
    const counts: InventoryCounts = {
      all: searched.length,
      low: searched.filter((i) => i.status === 'low').length,
      out: searched.filter((i) => i.status === 'out').length,
    };
    const items = filter === 'all' ? searched : searched.filter((item) => item.status === filter);
    return { isLoading: !hydrated, items, counts };
  }, [all, search, filter, hydrated]);
}

export function useInventoryItem(itemId: string | null | undefined): InventoryItem | undefined {
  const all = useActiveInventory();
  return useMemo(() => all.find((item) => item.id === itemId), [all, itemId]);
}

/** Most recent ledger entries for one item, newest first. */
export function useItemMovements(itemId: string | null | undefined, limit = 4): StockMovement[] {
  const movements = useStore(mockBackend.store, selectMovements);
  return useMemo(
    () => (itemId ? movements.filter((m) => m.item_id === itemId).slice(0, limit) : []),
    [movements, itemId, limit],
  );
}

/** Finds an active item by scanned barcode or typed SKU (case-insensitive). */
export function findItemByCode(code: string): Item | undefined {
  const normalized = code.trim();
  if (!normalized) return undefined;
  const upper = normalized.toUpperCase();
  return mockBackend.store
    .getState()
    .items.find((item) => item.deleted_at === null && (item.barcode === normalized || item.sku.toUpperCase() === upper));
}

/** Stable mutation functions — calling components do not subscribe to inventory state. */
export const inventoryActions = {
  createItem: (draft: ItemInputDraft): Item => mockBackend.actions.createItem(draft),
  updateItem: (id: string, draft: ItemInputDraft): Item => mockBackend.actions.updateItem(id, draft),
  deleteItem: (id: string): Item => mockBackend.actions.deleteItem(id),
  findByCode: findItemByCode,
  /** Demo helper for "Simulate scan": a random active item that has a barcode. */
  sampleScannableCode: (): string | undefined => {
    const candidates = mockBackend.store.getState().items.filter((i) => i.deleted_at === null && i.barcode);
    return candidates[Math.floor(Math.random() * candidates.length)]?.barcode ?? undefined;
  },
};
