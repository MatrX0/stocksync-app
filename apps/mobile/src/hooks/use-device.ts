import { DEMO_DEVICE_ID, mockBackend } from '@/mocks';

export interface DeviceInfo {
  /** Stable id sent as `device_id` with every sync push. */
  deviceId: string;
  /** Where the UI's data currently comes from. */
  dataSource: 'mock' | 'sqlite';
}

/** Phase 3: a persisted device UUID generated on first launch. */
export function useDeviceInfo(): DeviceInfo {
  return { deviceId: DEMO_DEVICE_ID, dataSource: 'mock' };
}

export const demoActions = {
  /** Restores the seeded demo items, ledger and outbox. */
  reset: (): void => mockBackend.actions.reset(),
};
