import { applicationDefault, cert, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import type { Env } from './env';

export interface FirebaseServices {
  app: App;
  firestore: Firestore;
  auth: Auth;
  bucket: ReturnType<ReturnType<typeof getStorage>['bucket']>;
}

/**
 * Firebase Admin SDK (Firestore + Auth + Storage).
 *
 * Credentials, in order: explicit service account (FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY),
 * none when talking to local emulators, otherwise Application Default Credentials (Cloud Run).
 */
export function initFirebase(env: Env): FirebaseServices {
  const storageBucket = env.FIREBASE_STORAGE_BUCKET ?? `${env.FIREBASE_PROJECT_ID}.firebasestorage.app`;
  const credential =
    env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY
      ? cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY,
        })
      : env.FIRESTORE_EMULATOR_HOST
        ? undefined
        : applicationDefault();

  const app = initializeApp({
    projectId: env.FIREBASE_PROJECT_ID,
    storageBucket,
    ...(credential ? { credential } : {}),
  });

  const firestore = getFirestore(app);
  firestore.settings({ ignoreUndefinedProperties: true });

  return { app, firestore, auth: getAuth(app), bucket: getStorage(app).bucket() };
}
