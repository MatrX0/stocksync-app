import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo, { type NetInfoState, type NetInfoStateType } from '@react-native-community/netinfo';
import { create } from 'zustand';

interface NetworkState {
  deviceOnline: boolean;
  connectionType: NetInfoStateType;
  /** "Simulate offline mode" switch (Settings). Persisted, so it survives an app restart. */
  simulatedOffline: boolean;
}

const SIMULATED_OFFLINE_KEY = 'stocksync.simulated-offline';

export const useNetworkStore = create<NetworkState>(() => ({
  deviceOnline: true,
  connectionType: 'unknown' as NetInfoStateType,
  simulatedOffline: false,
}));

const isOnline = (s: NetworkState) => s.deviceOnline && !s.simulatedOffline;

/** Synchronous read for non-React code (the SyncEngine). */
export const isOnlineNow = (): boolean => isOnline(useNetworkStore.getState());

/**
 * Lets reviewers exercise airplane-mode flows on an emulator without cutting the host's
 * Wi-Fi: the SyncEngine treats the app as offline while this is on. Kept across restarts
 * so "kill the app while offline, reopen, still offline" can be tested too.
 */
export const setSimulatedOffline = (offline: boolean) => {
  useNetworkStore.setState({ simulatedOffline: offline });
  void AsyncStorage.setItem(SIMULATED_OFFLINE_KEY, offline ? '1' : '0').catch(() => undefined);
};

/** `isInternetReachable` is null while NetInfo is still probing: only an explicit false is offline. */
function fromNetInfo(state: NetInfoState): Pick<NetworkState, 'deviceOnline' | 'connectionType'> {
  return {
    deviceOnline: state.isConnected !== false && state.isInternetReachable !== false,
    connectionType: state.type,
  };
}

/** Restores the persisted "Simulate offline" switch (call once, before sync starts). */
export async function loadSimulatedOffline(): Promise<void> {
  try {
    if ((await AsyncStorage.getItem(SIMULATED_OFFLINE_KEY)) === '1') useNetworkStore.setState({ simulatedOffline: true });
  } catch {
    // Unreadable preference: stay online-capable.
  }
}

/** One app-wide NetInfo subscription. Returns the unsubscribe function. */
export function startNetworkMonitor(): () => void {
  void NetInfo.fetch().then((state) => useNetworkStore.setState(fromNetInfo(state)));
  return NetInfo.addEventListener((state) => useNetworkStore.setState(fromNetInfo(state)));
}

/** Fires when the app goes from offline (real or simulated) to online. */
export function onConnectivityRestored(callback: () => void): () => void {
  return useNetworkStore.subscribe((state, previous) => {
    if (isOnline(state) && !isOnline(previous)) callback();
  });
}
