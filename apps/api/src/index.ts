import { buildApp } from './app';
import { loadEnv } from './config/env';
import { initFirebase } from './config/firebase';
import { firebaseTokenVerifier } from './middleware/auth';
import { FirestoreSyncStore } from './services/firestore-sync-store';
import { firebaseUploadUrlSigner } from './services/upload-url-service';

async function main(): Promise<void> {
  const env = loadEnv();
  const firebase = initFirebase(env);
  const app = await buildApp({
    logLevel: env.LOG_LEVEL,
    verifier: firebaseTokenVerifier(firebase.auth),
    store: new FirestoreSyncStore(firebase.firestore),
    signer: firebaseUploadUrlSigner(firebase.bucket),
  });

  if (env.FIRESTORE_EMULATOR_HOST) {
    app.log.warn({ firestore: env.FIRESTORE_EMULATOR_HOST, auth: env.FIREBASE_AUTH_EMULATOR_HOST }, 'using Firebase emulators');
  }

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
