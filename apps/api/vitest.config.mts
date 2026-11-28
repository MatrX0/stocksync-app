import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Real Firestore (emulator) transactions under deliberate contention are retried with
    // backoff by the Admin SDK — correct, but slower than the in-memory store.
    testTimeout: process.env.FIRESTORE_EMULATOR_HOST ? 30_000 : 5_000,
  },
});
