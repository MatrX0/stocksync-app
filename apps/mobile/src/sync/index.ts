import { create } from 'zustand';
import { envResult } from '@/config/env';
import { db } from '@/db';
import { applyPullPage } from '@/db/repositories/pull';
import { createSyncOutbox } from '@/db/repositories/sync-outbox';
import { getSessionUser } from '@/features/auth/auth-store';
import { getDeviceId } from '@/lib/device-id';
import { getFirebaseAuth } from '@/lib/firebase';
import { isOnlineNow } from '@/lib/network-state';
import { createHttpSyncApi, type SyncApi } from './api-client';
import { SyncEngine, type SyncEngineState, type SyncTrigger } from './sync-engine';

export type { SyncEngineState, SyncEngineStatus, SyncTrigger } from './sync-engine';

export const useSyncEngineStore = create<SyncEngineState>(() => ({
  status: 'idle',
  lastSyncedAt: null,
  lastError: null,
  nextRetryAt: null,
  pullConflicts: 0,
}));

let httpApi: SyncApi | null = null;

/** The API is only reachable with a configured URL and a real Firebase session (never in demo mode). */
function getApi(): SyncApi | null {
  if (!envResult.ok || getSessionUser()?.kind !== 'firebase') return null;
  httpApi ??= createHttpSyncApi({
    baseUrl: envResult.env.EXPO_PUBLIC_API_URL,
    getToken: async (forceRefresh) => (await getFirebaseAuth().currentUser?.getIdToken(forceRefresh)) ?? null,
  });
  return httpApi;
}

export const syncEngine = new SyncEngine({
  outbox: createSyncOutbox(db),
  applyPull: (page) => applyPullPage(db, page),
  getApi,
  deviceId: getDeviceId,
  isOnline: isOnlineNow,
  now: Date.now,
  onState: (state) => useSyncEngineStore.setState(state),
});

export function requestSync(trigger: SyncTrigger): void {
  void syncEngine.requestSync(trigger);
}

const LOCAL_CHANGE_DEBOUNCE_MS = 2_000;
let localChangeTimer: ReturnType<typeof setTimeout> | null = null;

/** Called after every local write: batches rapid changes (e.g. several scans) into one sync. */
export function notifyLocalChange(): void {
  if (localChangeTimer) clearTimeout(localChangeTimer);
  localChangeTimer = setTimeout(() => {
    localChangeTimer = null;
    if (isOnlineNow()) requestSync('local-change');
  }, LOCAL_CHANGE_DEBOUNCE_MS);
}
