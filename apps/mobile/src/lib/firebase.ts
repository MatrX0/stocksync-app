import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, getReactNativePersistence, initializeAuth, type Auth } from 'firebase/auth';
import { envResult } from '@/config/env';

let auth: Auth | undefined;

/**
 * Lazily initialized Firebase Auth with AsyncStorage persistence, so the session
 * survives app restarts and is restored without network access.
 *
 * Mobile uses Firebase for *authentication only*; it never writes to Firestore
 * (CLAUDE.md §3.1) — all cloud mutations go through apps/api.
 */
export function getFirebaseAuth(): Auth {
  if (auth) return auth;
  if (!envResult.ok) throw new Error('Firebase is not configured (see apps/mobile/.env.example)');

  const { env } = envResult;
  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          apiKey: env.EXPO_PUBLIC_FIREBASE_API_KEY,
          authDomain: env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
          projectId: env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
          appId: env.EXPO_PUBLIC_FIREBASE_APP_ID,
        });

  try {
    auth = initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
  } catch {
    // initializeAuth throws if Auth already exists for this app (e.g. after Fast Refresh).
    auth = getAuth(app);
  }
  return auth;
}
