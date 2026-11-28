import type { Item, SyncQueueEntry, SyncStatus } from '@stocksync/shared';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { itemRepository, syncQueueRepository } from '@/db';
import type { DiscardResult } from '@/db/repositories/sync-queue';
import { summarizeSyncEntry, type SyncEntrySummary } from '@/domain/sync-summary';
import { requestSync, syncEngine, useSyncEngineStore, type SyncEngineStatus } from '@/sync';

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

export interface SyncState extends SyncCounts {
  /** True while the SyncEngine is talking to the server. */
  isSyncing: boolean;
  /** Server time of the last completed push + pull; null until the first one. */
  lastSyncedAt: number | null;
  /** Engine status (disabled = demo / no account, waiting-retry = backoff, …). */
  engineStatus: SyncEngineStatus;
  lastError: string | null;
  nextRetryAt: number | null;
}

/** Lightweight live subscription for the status banner and tab badge (GROUP BY status). */
export function useSyncCounts(): SyncState {
  const { data } = useLiveQuery(syncQueueRepository.statusCountsQuery());
  const engine = useSyncEngineStore(
    useShallow((s) => ({
      status: s.status,
      lastSyncedAt: s.lastSyncedAt,
      lastError: s.lastError,
      nextRetryAt: s.nextRetryAt,
    })),
  );
  return useMemo(() => {
    const counts = { pending: 0, inProgress: 0, failed: 0 };
    for (const row of data) {
      if (row.status === 'PENDING') counts.pending = row.value;
      else if (row.status === 'IN_PROGRESS') counts.inProgress = row.value;
      else counts.failed = row.value;
    }
    return {
      ...counts,
      isSyncing: engine.status === 'syncing' || counts.inProgress > 0,
      lastSyncedAt: engine.lastSyncedAt,
      engineStatus: engine.status,
      lastError: engine.lastError,
      nextRetryAt: engine.nextRetryAt,
    };
  }, [data, engine]);
}

export interface UseSyncQueueResult extends SyncState {
  isLoading: boolean;
  groups: SyncQueueGroup[];
  counts: SyncCounts;
}

/** The persisted outbox (`sync_queue`), live and grouped by status. */
export function useSyncQueue(): UseSyncQueueResult {
  const queueQuery = useLiveQuery(syncQueueRepository.entriesQuery());
  const itemsQuery = useLiveQuery(itemRepository.everyItemQuery());
  const state = useSyncCounts();
  const queue = queueQuery.data;
  const items = itemsQuery.data;
  const isLoading = queueQuery.updatedAt === undefined;

  return useMemo(() => {
    const itemsById = new Map<string, Item>(items.map((item) => [item.id, item]));
    const groups = GROUP_ORDER.map((status) => ({
      status,
      rows: queue
        .filter((entry) => entry.status === status)
        .map((entry) => ({ entry, summary: summarizeSyncEntry(entry, itemsById) })),
    }));
    const counts = { pending: state.pending, inProgress: state.inProgress, failed: state.failed };
    return { ...state, isLoading, groups, counts };
  }, [queue, items, state, isLoading]);
}

/** Outbox commands. Retries are handed straight to the SyncEngine. */
export const syncActions = {
  /** Manual "Sync now": push + pull immediately, skipping any backoff wait. */
  syncNow: () => syncEngine.requestSync('manual'),
  retry: (queueId: string): boolean => {
    const changed = syncQueueRepository.retry(queueId);
    if (changed) requestSync('manual');
    return changed;
  },
  retryAllFailed: (): number => {
    const changed = syncQueueRepository.retryAllFailed();
    if (changed > 0) requestSync('manual');
    return changed;
  },
  discard: (queueId: string): DiscardResult => syncQueueRepository.discard(queueId),
};
