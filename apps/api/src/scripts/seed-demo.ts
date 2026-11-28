/**
 * Seeds the 15-item demo warehouse (with EAN-13 barcodes and 7 days of history) into
 * Firestore through the real SyncService rules.
 *
 *   pnpm --filter api seed:demo            # against the emulators (FIRESTORE_EMULATOR_HOST set)
 *   pnpm --filter api seed:demo -- --yes   # against a real Firebase project
 *
 * Idempotent by SKU. Refuses to run with NODE_ENV=production.
 */
import { loadEnv } from '../config/env';
import { initFirebase } from '../config/firebase';
import { seedDemoWarehouse } from '../services/demo-seed';
import { FirestoreSyncStore } from '../services/firestore-sync-store';
import { SyncService } from '../services/sync-service';

async function main(): Promise<void> {
  const env = loadEnv();
  if (env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data with NODE_ENV=production.');
  if (!env.FIRESTORE_EMULATOR_HOST && !process.argv.includes('--yes')) {
    throw new Error(
      `FIRESTORE_EMULATOR_HOST is not set: this would write demo data to the REAL project "${env.FIREBASE_PROJECT_ID}". ` +
        'Re-run with --yes to confirm.',
    );
  }
  process.env.METADATA_SERVER_DETECTION ??= 'none';
  const firebase = initFirebase(env);
  const store = new FirestoreSyncStore(firebase.firestore);
  // No notifier: seeding must not push low-stock alerts to real devices.
  const report = await seedDemoWarehouse(new SyncService(store), store, { now: Date.now() });

  const target = env.FIRESTORE_EMULATOR_HOST ? `emulator ${env.FIRESTORE_EMULATOR_HOST}` : `project ${env.FIREBASE_PROJECT_ID}`;
  console.log(`Seeded ${target}: ${report.created.length} items, ${report.movements} movements.`);
  if (report.skipped.length > 0) console.log(`Skipped (SKU already exists): ${report.skipped.join(', ')}`);
  await firebase.firestore.terminate();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
