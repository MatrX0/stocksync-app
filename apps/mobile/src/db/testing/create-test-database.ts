import { drizzle } from 'drizzle-orm/sql-js';
import { migrate } from 'drizzle-orm/sql-js/migrator';
import initSqlJs from 'sql.js';
import * as schema from '../schema';

/**
 * In-memory SQLite (sql.js / WASM) with the *same generated migrations* the app ships.
 * sql.js exposes Drizzle's synchronous SQLite API, matching expo-sqlite, so repositories
 * run unchanged under Node. Test-only: never import from app code.
 */
export async function createTestDatabase() {
  const SQL = await initSqlJs();
  const sqlite = new SQL.Database();
  sqlite.run('PRAGMA foreign_keys = ON;');
  const db = drizzle(sqlite, { schema });
  // Resolved from the package root (vitest's cwd).
  migrate(db, { migrationsFolder: 'src/db/migrations' });
  return { db, sqlite };
}
