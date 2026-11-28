import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { FirestoreSyncStore } from '../services/firestore-sync-store';
import { MemorySyncStore } from '../services/memory-sync-store';
import type { SyncStore } from '../services/sync-store';

export interface StoreHarness {
  name: 'memory' | 'firestore-emulator';
  create(): Promise<SyncStore>;
  teardown(): Promise<void>;
}

const memory: StoreHarness = {
  name: 'memory',
  create: async () => new MemorySyncStore(),
  teardown: async () => undefined,
};

/**
 * Real Firestore (emulator) — enabled when FIRESTORE_EMULATOR_HOST is set, e.g. via
 * `pnpm --filter api test:emulator`. Each create() wipes the emulator database.
 */
function firestoreEmulator(host: string): StoreHarness {
  const projectId = 'demo-stocksync-test';
  // No GCE metadata server locally: skip the credential probe (it stalls the first request).
  process.env.METADATA_SERVER_DETECTION ??= 'none';
  const app = initializeApp({ projectId }, `sync-tests-${process.pid}`);
  const db = getFirestore(app);
  return {
    name: 'firestore-emulator',
    async create() {
      const res = await fetch(`http://${host}/emulator/v1/projects/${projectId}/databases/(default)/documents`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`Could not reset the Firestore emulator (${res.status})`);
      return new FirestoreSyncStore(db);
    },
    teardown: () => deleteApp(app),
  };
}

export function storeHarnesses(): StoreHarness[] {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  return host ? [memory, firestoreEmulator(host)] : [memory];
}
