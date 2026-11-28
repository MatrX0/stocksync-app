import { useStore } from 'zustand';
import { mockBackend } from '@/mocks';

export interface NetworkStatus {
  /** Whether sync can reach the server right now. */
  isOnline: boolean;
  /** "Simulate offline mode" switch (Settings). */
  simulatedOffline: boolean;
  setSimulatedOffline: (offline: boolean) => void;
}

/**
 * Connectivity as the sync layer sees it.
 * Phase 3: `isOnline = netInfo.isInternetReachable && !simulatedOffline`.
 */
export function useNetworkStatus(): NetworkStatus {
  const simulatedOffline = useStore(mockBackend.store, (s) => s.simulatedOffline);
  return {
    isOnline: !simulatedOffline,
    simulatedOffline,
    setSimulatedOffline: mockBackend.actions.setSimulatedOffline,
  };
}
