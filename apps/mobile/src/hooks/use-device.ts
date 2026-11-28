import { db, repositoryDeps } from '@/db';
import { eraseLocalData } from '@/db/maintenance';
import { seedDemoData } from '@/db/seed/demo-data';
import { getSessionUser, useSessionUser } from '@/features/auth/auth-store';
import { getDeviceId, useDeviceId } from '@/lib/device-id';

export interface DeviceInfo {
  /** Stable per-install id, stamped on movements and sent with each sync push. */
  deviceId: string;
  dataSource: 'sqlite';
}

export function useDeviceInfo(): DeviceInfo {
  return { deviceId: useDeviceId() ?? 'loading', dataSource: 'sqlite' };
}

/**
 * Sample data is a local-only demo feature. Seeded items and their "already synced"
 * history do not exist on the server, so loading them into a syncing account would
 * produce movements the server must reject.
 */
export function useCanLoadSampleData(): boolean {
  return useSessionUser()?.kind === 'demo';
}

export const demoActions = {
  /** Loads the sample warehouse into an empty local database (demo sessions only). */
  loadSampleData: (): boolean => {
    if (getSessionUser()?.kind !== 'demo') return false;
    return seedDemoData({ ...repositoryDeps, userId: 'demo-staff', deviceId: getDeviceId() });
  },
  /** Deletes all local items, movements and outbox entries on this device. */
  eraseLocalData: (): void => eraseLocalData(db),
};
