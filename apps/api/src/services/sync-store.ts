import type { Item, StockMovement } from '@stocksync/shared';

/**
 * Server-side item: the shared `Item` plus `server_updated_at`, the server clock time of
 * the last write of ANY kind (metadata or stock). It drives the pull cursor, so devices
 * see other devices' stock changes even though those never touch `updated_at` (which
 * remains the client clock used for Last-Write-Wins on metadata).
 */
export interface ServerItem extends Item {
  server_updated_at: number;
}

/** A movement as stored on the server: `synced_at` is the server acknowledgement time. */
export type ServerMovement = StockMovement & { synced_at: number };

/**
 * One serializable read-modify-write unit (Firestore Transaction semantics):
 * - every read must happen before the first write;
 * - the transaction may be retried on contention, so it must not have side effects.
 */
export interface SyncTransaction {
  getItem(id: string): Promise<ServerItem | null>;
  getMovement(id: string): Promise<StockMovement | null>;
  putItem(item: ServerItem): void;
  /** Fails the transaction if the id already exists (idempotency backstop). */
  createMovement(movement: ServerMovement): void;
}

/** Persistence port for the sync service. Implemented by Firestore and an in-memory fake. */
export interface SyncStore {
  transaction<T>(work: (tx: SyncTransaction) => Promise<T>): Promise<T>;
  getItem(id: string): Promise<ServerItem | null>;
  /** `server_updated_at >= since`, ascending. */
  itemsChangedSince(since: number, limit: number): Promise<ServerItem[]>;
  /** `synced_at >= since`, ascending. */
  movementsSyncedSince(since: number, limit: number): Promise<ServerMovement[]>;
  /** One item's ledger, newest first by client time. */
  movementsForItem(itemId: string, limit: number): Promise<StockMovement[]>;
  /** Items by id (soft-deleted included); unknown ids are absent. Targeted reconcile pull. */
  getItems(ids: readonly string[]): Promise<ServerItem[]>;
  /** Every non-deleted item (low-stock report, seed script). */
  activeItems(): Promise<ServerItem[]>;
  /** One item's movements with client time `>= since`, newest first (7-day velocity). */
  movementsForItemSince(itemId: string, since: number): Promise<StockMovement[]>;
}

export class TransactionReadAfterWriteError extends Error {
  constructor() {
    super('Transactions must perform all reads before any write');
    this.name = 'TransactionReadAfterWriteError';
  }
}
