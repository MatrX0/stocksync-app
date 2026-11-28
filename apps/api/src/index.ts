import { buildApp } from './app';
import { loadEnv } from './config/env';
import { initFirebase } from './config/firebase';
import { firebaseTokenVerifier } from './middleware/auth';
import { FirestorePushTokenStore, firebasePushSender } from './services/fcm';
import { FirestoreSyncStore } from './services/firestore-sync-store';
import { createFcmLowStockNotifier, createLogLowStockNotifier, noopNotifier } from './services/low-stock-alerts';
import { firebaseUploadUrlSigner } from './services/upload-url-service';

async function main(): Promise<void> {
  const env = loadEnv();
  const firebase = initFirebase(env);
  const pushTokens = new FirestorePushTokenStore(firebase.firestore);
  const app = await buildApp({
    logLevel: env.LOG_LEVEL,
    verifier: firebaseTokenVerifier(firebase.auth),
    store: new FirestoreSyncStore(firebase.firestore),
    signer: firebaseUploadUrlSigner(firebase.bucket),
    pushTokens,
    notifier: (log) => {
      if (env.LOW_STOCK_ALERTS === 'off') return noopNotifier;
      if (env.LOW_STOCK_ALERTS === 'log') return createLogLowStockNotifier(log);
      return createFcmLowStockNotifier({ sender: firebasePushSender(firebase.messaging), tokens: pushTokens, log });
    },
  });

  if (env.FIRESTORE_EMULATOR_HOST) {
    app.log.warn({ firestore: env.FIRESTORE_EMULATOR_HOST, auth: env.FIREBASE_AUTH_EMULATOR_HOST }, 'using Firebase emulators');
  }
  app.log.info({ lowStockAlerts: env.LOW_STOCK_ALERTS }, 'low-stock alerts');

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
