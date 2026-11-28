import { applicationDefault, cert, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import { existsSync } from 'node:fs';
import type { Env } from './env';

export interface FirebaseServices {
  app: App;
  firestore: Firestore;
  auth: Auth;
  bucket: ReturnType<ReturnType<typeof getStorage>['bucket']>;
  /** FCM (low-stock push alerts). */
  messaging: Messaging;
}

/**
 * Firebase Admin SDK (Firestore + Auth + Storage).
 *
 * Credentials, in order: explicit service account (FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY),
 * a service-account key file (GOOGLE_APPLICATION_CREDENTIALS), none when talking to local
 * emulators, otherwise Application Default Credentials (Cloud Run).
 *
 * A key file is loaded with `cert()`, not `applicationDefault()`: with `cert()` the Admin SDK
 * signs custom tokens and Storage signed URLs locally with the private key, instead of calling
 * the IAM Service Account Credentials API (often disabled on new projects).
 */
export function initFirebase(env: Env): FirebaseServices {
  // The Admin SDK reads this file lazily (first request); fail at boot with a clear message instead.
  if (env.GOOGLE_APPLICATION_CREDENTIALS && !existsSync(env.GOOGLE_APPLICATION_CREDENTIALS)) {
    throw new Error(
      `GOOGLE_APPLICATION_CREDENTIALS points to "${env.GOOGLE_APPLICATION_CREDENTIALS}", which does not exist ` +
        `(resolved from ${process.cwd()}). Download it from Firebase Console > Project settings > Service accounts.`,
    );
  }
  const storageBucket = env.FIREBASE_STORAGE_BUCKET ?? `${env.FIREBASE_PROJECT_ID}.firebasestorage.app`;
  const credential =
    env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY
      ? cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY,
        })
      : env.GOOGLE_APPLICATION_CREDENTIALS
        ? cert(env.GOOGLE_APPLICATION_CREDENTIALS)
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

  return { app, firestore, auth: getAuth(app), bucket: getStorage(app).bucket(), messaging: getMessaging(app) };
}
