import { onAuthStateChanged } from 'firebase/auth';
import { create } from 'zustand';
import { getFirebaseAuth } from '@/lib/firebase';

export interface SessionUser {
  uid: string;
  email: string | null;
}

export type AuthStatus = 'initializing' | 'signed-in' | 'signed-out';

interface AuthState {
  status: AuthStatus;
  user: SessionUser | null;
}

export const useAuthStore = create<AuthState>(() => ({ status: 'initializing', user: null }));

/**
 * Mirrors Firebase's auth state into the store. Firebase restores a persisted session
 * from AsyncStorage on launch, so a previously signed-in user stays signed in offline.
 * Returns the unsubscribe function.
 */
export function subscribeToAuthState(): () => void {
  return onAuthStateChanged(getFirebaseAuth(), (user) => {
    useAuthStore.setState(
      user
        ? { status: 'signed-in', user: { uid: user.uid, email: user.email } }
        : { status: 'signed-out', user: null },
    );
  });
}
