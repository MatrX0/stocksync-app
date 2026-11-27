import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type * as schema from './schema';

/**
 * Any synchronous Drizzle SQLite database (or transaction) using our schema.
 * The app uses expo-sqlite; tests use sql.js — both expose the same sync API,
 * so repositories stay driver-agnostic and can run under Node.
 */
export type SyncDatabase = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

export interface RepositoryDeps {
  db: SyncDatabase;
  /** Must return an RFC 4122 UUIDv4 (expo-crypto `randomUUID` in the app). */
  generateId: () => string;
  /** Epoch milliseconds. */
  now: () => number;
}
