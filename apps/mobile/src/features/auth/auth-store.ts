import AsyncStorage from '@react-native-async-storage/async-storage';
import { onAuthStateChanged } from 'firebase/auth';
import { create } from 'zustand';
import { envResult } from '@/config/env';
import { getFirebaseAuth } from '@/lib/firebase';

export interface SessionUser {
  uid: string;
  email: string | null;
  displayName: string;
  /** `demo` sessions are local only and never talk to Firebase. */
  kind: 'firebase' | 'demo';
}

export type AuthStatus = 'initializing' | 'signed-in' | 'signed-out';

interface AuthState {
  firebaseResolved: boolean;
  demoResolved: boolean;
  firebaseUser: SessionUser | null;
  demoUser: SessionUser | null;
}

const DEMO_SESSION_KEY = 'stocksync.demo-session';

const DEMO_USER: SessionUser = {
  uid: 'demo-staff',
  email: null,
  displayName: 'Demo Staff',
  kind: 'demo',
};

/** Email sign-in needs Firebase web config; the demo session works without it. */
export const isEmailSignInAvailable = envResult.ok;

const useAuthStore = create<AuthState>(() => ({
  firebaseResolved: false,
  demoResolved: false,
  firebaseUser: null,
  demoUser: null,
}));

function deriveStatus(state: AuthState): AuthStatus {
  if (!state.firebaseResolved || !state.demoResolved) return 'initializing';
  return state.firebaseUser || state.demoUser ? 'signed-in' : 'signed-out';
}

export function useAuthStatus(): AuthStatus {
  return useAuthStore(deriveStatus);
}

export function useSessionUser(): SessionUser | null {
  return useAuthStore((state) => state.firebaseUser ?? state.demoUser);
}

export function getSessionUser(): SessionUser | null {
  const state = useAuthStore.getState();
  return state.firebaseUser ?? state.demoUser;
}

/**
 * Restores the session on launch: a persisted Firebase user (works offline — Firebase reads
 * it from AsyncStorage) or a persisted demo session. Returns the cleanup function.
 */
export function startAuth(): () => void {
  AsyncStorage.getItem(DEMO_SESSION_KEY)
    .then((value) => useAuthStore.setState({ demoUser: value === '1' ? DEMO_USER : null }))
    .catch(() => undefined)
    .finally(() => useAuthStore.setState({ demoResolved: true }));

  if (!isEmailSignInAvailable) {
    useAuthStore.setState({ firebaseResolved: true });
    return () => undefined;
  }

  return onAuthStateChanged(getFirebaseAuth(), (user) => {
    useAuthStore.setState({
      firebaseResolved: true,
      firebaseUser: user
        ? {
            uid: user.uid,
            email: user.email,
            displayName: user.displayName ?? user.email ?? 'Staff',
            kind: 'firebase',
          }
        : null,
    });
  });
}

export async function startDemoSession(): Promise<void> {
  useAuthStore.setState({ demoUser: DEMO_USER });
  await AsyncStorage.setItem(DEMO_SESSION_KEY, '1').catch(() => undefined);
}

export async function endDemoSession(): Promise<void> {
  useAuthStore.setState({ demoUser: null });
  await AsyncStorage.removeItem(DEMO_SESSION_KEY).catch(() => undefined);
}
