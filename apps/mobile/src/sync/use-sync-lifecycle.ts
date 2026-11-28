import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useSessionUser } from '@/features/auth/auth-store';
import { onConnectivityRestored } from '@/lib/network-state';
import { requestSync, syncEngine } from './index';

/**
 * Starts the SyncEngine for a signed-in session and wires its automatic triggers:
 * startup, NetInfo reconnect (incl. leaving simulated offline), and app foreground.
 * Local writes trigger it through `notifyLocalChange()`; the Sync Queue screen offers "Sync now".
 */
export function useSyncLifecycle(): void {
  const uid = useSessionUser()?.uid ?? null;

  useEffect(() => {
    if (!uid) return;
    syncEngine.start();
    requestSync('startup');

    const offReconnect = onConnectivityRestored(() => requestSync('reconnect'));
    let appState: string | null | undefined = AppState.currentState;
    const appStateSub = AppState.addEventListener('change', (next) => {
      if (appState !== 'active' && next === 'active') requestSync('foreground');
      appState = next;
    });

    return () => {
      offReconnect();
      appStateSub.remove();
      syncEngine.stop();
    };
  }, [uid]);
}
