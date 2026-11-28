import type { Item, SyncQueueEntry, SyncStatus } from '@stocksync/shared';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { summarizeSyncEntry, type SyncEntrySummary } from '@/domain/sync-summary';
import { mockBackend } from '@/mocks';
import type { MockState, SyncRunResult } from '@/mocks/mock-backend';

export interface SyncQueueRow {
  entry: SyncQueueEntry;
  summary: SyncEntrySummary;
}

export interface SyncQueueGroup {
  status: SyncStatus;
  rows: SyncQueueRow[];
}

export interface SyncCounts {
  pending: number;
  inProgress: number;
  failed: number;
}

/** Attention first: failed entries need a decision, in-progress ones are moving. */
const GROUP_ORDER: SyncStatus[] = ['FAILED', 'IN_PROGRESS', 'PENDING'];

const selectCounts = (s: MockState): SyncCounts => {
  let pending = 0;
  let inProgress = 0;
  let failed = 0;
  for (const entry of s.queue) {
    if (entry.status === 'PENDING') pending += 1;
    else if (entry.status === 'IN_PROGRESS') inProgress += 1;
    else failed += 1;
  }
  return { pending, inProgress, failed };
};

/** Lightweight subscription for badges and the banner (no payload parsing). */
export function useSyncCounts(): SyncCounts & { isSyncing: boolean; lastSyncedAt: number | null } {
  return useStore(
    mockBackend.store,
    useShallow((s) => ({ ...selectCounts(s), isSyncing: s.isSyncing, lastSyncedAt: s.lastSyncedAt })),
  );
}

export interface UseSyncQueueResult {
  isLoading: boolean;
  groups: SyncQueueGroup[];
  counts: SyncCounts;
  isSyncing: boolean;
  lastSyncedAt: number | null;
}

/** The outbox, grouped by status. Phase 3: `syncQueueRepository.entriesQuery()` + SyncEngine. */
export function useSyncQueue(): UseSyncQueueResult {
  const queue = useStore(mockBackend.store, (s) => s.queue);
  const items = useStore(mockBackend.store, (s) => s.items);
  const hydrated = useStore(mockBackend.store, (s) => s.hydrated);
  const { isSyncing, lastSyncedAt } = useSyncCounts();

  return useMemo(() => {
    const itemsById = new Map<string, Item>(items.map((item) => [item.id, item]));
    const groups = GROUP_ORDER.map((status) => ({
      status,
      rows: queue
        .filter((entry) => entry.status === status)
        .map((entry) => ({ entry, summary: summarizeSyncEntry(entry, itemsById) })),
    }));
    const counts = {
      pending: groups[2]?.rows.length ?? 0,
      inProgress: groups[1]?.rows.length ?? 0,
      failed: groups[0]?.rows.length ?? 0,
    };
    return { isLoading: !hydrated, groups, counts, isSyncing, lastSyncedAt };
  }, [queue, items, hydrated, isSyncing, lastSyncedAt]);
}

/** Stable sync commands. */
export const syncActions = {
  syncAll: (): Promise<SyncRunResult> => mockBackend.actions.syncNow(),
  retry: (queueId: string): void => mockBackend.actions.retry(queueId),
  retryAllFailed: (): void => mockBackend.actions.retryAllFailed(),
  discard: (queueId: string): void => mockBackend.actions.discard(queueId),
};
