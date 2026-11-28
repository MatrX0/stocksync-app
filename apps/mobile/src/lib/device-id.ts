import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { create } from 'zustand';

const STORAGE_KEY = 'stocksync.device-id';

const useDeviceIdStore = create<{ deviceId: string | null }>(() => ({ deviceId: null }));

/**
 * Stable per-install device id (UUIDv4), stamped on every stock movement as `device_id`
 * and sent with each sync push. Generated once, then persisted.
 */
export async function loadDeviceId(): Promise<string> {
  const existing = useDeviceIdStore.getState().deviceId;
  if (existing) return existing;
  let id: string | null = null;
  try {
    id = await AsyncStorage.getItem(STORAGE_KEY);
  } catch {
    id = null;
  }
  if (!id) {
    id = randomUUID();
    await AsyncStorage.setItem(STORAGE_KEY, id).catch(() => undefined);
  }
  useDeviceIdStore.setState({ deviceId: id });
  return id;
}

/** Synchronous access for write paths; the root layout loads it before any screen renders. */
export function getDeviceId(): string {
  const id = useDeviceIdStore.getState().deviceId;
  if (!id) throw new Error('Device id requested before loadDeviceId() finished');
  return id;
}

export function useDeviceId(): string | null {
  return useDeviceIdStore((s) => s.deviceId);
}
