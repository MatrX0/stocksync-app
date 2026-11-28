import {
  ItemSyncPayloadSchema,
  MovementSyncPayloadSchema,
  type Item,
  type ItemInputDraft,
  type StockMovement,
} from '@stocksync/shared';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useMemo } from 'react';
import { itemRepository, movementRepository, syncQueueRepository } from '@/db';
import { stockStatus, type StockStatus } from '@/domain/stock';
import { notifyLocalChange } from '@/sync';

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

/** Item ids referenced by outbox entries. Payloads are parsed with Zod, never trusted. */
export function useItemIdsWithPendingChanges(): ReadonlySet<string> {
  const { data: queue } = useLiveQuery(syncQueueRepository.entriesQuery());
  return useMemo(() => {
    const ids = new Set<string>();
    for (const entry of queue) {
      let raw: unknown;
      try {
        raw = JSON.parse(entry.payload);
      } catch {
        continue;
      }
      if (entry.entity_type === 'MOVEMENT') {
        const parsed = MovementSyncPayloadSchema.safeParse(raw);
        if (parsed.success) ids.add(parsed.data.item_id);
      } else {
        const parsed = ItemSyncPayloadSchema.safeParse(raw);
        if (parsed.success) ids.add(parsed.data.id);
      }
    }
    return ids;
  }, [queue]);
}

function decorate(item: Item, pending: ReadonlySet<string>): InventoryItem {
  return { ...item, status: stockStatus(item), hasPendingChanges: pending.has(item.id) };
}

export interface UseInventoryResult {
  isLoading: boolean;
  items: InventoryItem[];
  /** Counts for the filter chips, after search is applied. */
  counts: InventoryCounts;
}

/** Active items from local SQLite (live: re-renders on every items write), searched + filtered. */
export function useInventory({ search, filter }: { search: string; filter: InventoryFilter }): UseInventoryResult {
  const term = search.trim();
  const { data, updatedAt } = useLiveQuery(itemRepository.activeItemsQuery(term), [term]);
  const pending = useItemIdsWithPendingChanges();

  return useMemo(() => {
    const searched = data.map((item) => decorate(item, pending));
    const counts: InventoryCounts = {
      all: searched.length,
      low: searched.filter((i) => i.status === 'low').length,
      out: searched.filter((i) => i.status === 'out').length,
    };
    const items = filter === 'all' ? searched : searched.filter((item) => item.status === filter);
    return { isLoading: updatedAt === undefined, items, counts };
  }, [data, pending, filter, updatedAt]);
}

export function useInventoryItem(itemId: string | null | undefined): InventoryItem | undefined {
  const id = itemId ?? '';
  const { data } = useLiveQuery(itemRepository.byIdQuery(id), [id]);
  const pending = useItemIdsWithPendingChanges();
  const item = data[0];
  return useMemo(() => (item ? decorate(item, pending) : undefined), [item, pending]);
}

/** Most recent ledger entries for one item, newest first (live). */
export function useItemMovements(itemId: string | null | undefined, limit = 4): StockMovement[] {
  const id = itemId ?? '';
  const { data } = useLiveQuery(movementRepository.byItemQuery(id, limit), [id, limit]);
  return id ? data : [];
}

/** Runs a local write, then lets the SyncEngine pick it up (debounced). */
function withSync<T>(write: () => T): T {
  const result = write();
  notifyLocalChange();
  return result;
}

/** Stable, synchronous local commands — calling components don't subscribe to state. */
export const inventoryActions = {
  createItem: (draft: ItemInputDraft): Item => withSync(() => itemRepository.create(draft)),
  updateItem: (id: string, draft: ItemInputDraft): Item => withSync(() => itemRepository.update(id, draft)),
  deleteItem: (id: string): Item => withSync(() => itemRepository.softDelete(id)),
  /** Scanner lookup: local SQLite only, resolves synchronously. */
  findByCode: (code: string): Item | undefined => itemRepository.findByCode(code),
  /** For "Simulate barcode scan": a random barcode that exists locally. */
  sampleScannableCode: (): string | undefined => itemRepository.sampleBarcode(),
};
