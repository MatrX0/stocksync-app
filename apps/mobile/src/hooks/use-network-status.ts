import type { NetInfoStateType } from '@react-native-community/netinfo';
import { useShallow } from 'zustand/react/shallow';
import { setSimulatedOffline, useNetworkStore } from '@/lib/network-state';

export interface NetworkStatus {
  /** Whether sync can reach the server right now (device online AND not simulating offline). */
  isOnline: boolean;
  /** Raw device connectivity from NetInfo. */
  deviceOnline: boolean;
  connectionType: NetInfoStateType;
  /** "Simulate offline mode" switch (Settings) — test offline flows without airplane mode. */
  simulatedOffline: boolean;
  setSimulatedOffline: (offline: boolean) => void;
}

/** Connectivity as the SyncEngine sees it (one shared NetInfo subscription). */
export function useNetworkStatus(): NetworkStatus {
  const { deviceOnline, connectionType, simulatedOffline } = useNetworkStore(
    useShallow((s) => ({ deviceOnline: s.deviceOnline, connectionType: s.connectionType, simulatedOffline: s.simulatedOffline })),
  );
  return {
    isOnline: deviceOnline && !simulatedOffline,
    deviceOnline,
    connectionType,
    simulatedOffline,
    setSimulatedOffline,
  };
}
