import { ItemSchema, StockMovementSchema, type StockMovement } from '@stocksync/shared';
import { Timestamp, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import {
  TransactionReadAfterWriteError,
  type ServerItem,
  type ServerMovement,
  type SyncStore,
  type SyncTransaction,
} from './sync-store';

/**
 * Firestore adapter. This is the only place epoch-ms values are converted to and from
 * Firestore Timestamps (CLAUDE.md §6). Documents follow ARCHITECTURE_AND_ROADMAP §2.2:
 *
 *   /items/{itemId}            sku, barcode, name, category, current_stock, min_stock_threshold,
 *                              version, updated_at, deleted_at, server_updated_at
 *   /stock_movements/{id}      item_id, delta, reason, user_id, device_id,
 *                              client_created_at, server_synced_at
 */

export const COLLECTIONS = { items: 'items', movements: 'stock_movements' } as const;

const toTs = (ms: number) => Timestamp.fromMillis(ms);
const toMs = (value: unknown): number => {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number') return value;
  throw new Error(`Expected a Firestore Timestamp, got ${typeof value}`);
};
const toMsOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : toMs(value));

function itemToDoc(item: ServerItem): DocumentData {
  return {
    sku: item.sku,
    barcode: item.barcode,
    name: item.name,
    category: item.category,
    current_stock: item.current_stock,
    min_stock_threshold: item.min_stock_threshold,
    version: item.version,
    updated_at: toTs(item.updated_at),
    deleted_at: item.deleted_at === null ? null : toTs(item.deleted_at),
    server_updated_at: toTs(item.server_updated_at),
  };
}

/** Documents are untrusted at the boundary: parse with the shared schema. */
function docToItem(id: string, data: DocumentData): ServerItem {
  const item = ItemSchema.parse({
    id,
    sku: data.sku,
    barcode: data.barcode ?? null,
    name: data.name,
    category: data.category,
    current_stock: data.current_stock,
    min_stock_threshold: data.min_stock_threshold,
    version: data.version,
    updated_at: toMs(data.updated_at),
    deleted_at: toMsOrNull(data.deleted_at),
  });
  return { ...item, server_updated_at: toMs(data.server_updated_at) };
}

function movementToDoc(movement: ServerMovement): DocumentData {
  return {
    item_id: movement.item_id,
    delta: movement.delta,
    reason: movement.reason,
    user_id: movement.user_id,
    device_id: movement.device_id,
    client_created_at: toTs(movement.created_at),
    server_synced_at: toTs(movement.synced_at),
  };
}

function docToMovement(id: string, data: DocumentData): ServerMovement {
  const movement = StockMovementSchema.parse({
    id,
    item_id: data.item_id,
    delta: data.delta,
    reason: data.reason,
    user_id: data.user_id,
    device_id: data.device_id,
    created_at: toMs(data.client_created_at),
    synced_at: toMs(data.server_synced_at),
  });
  return { ...movement, synced_at: toMs(data.server_synced_at) };
}

export class FirestoreSyncStore implements SyncStore {
  constructor(private readonly db: Firestore) {}

  private items() {
    return this.db.collection(COLLECTIONS.items);
  }

  private movements() {
    return this.db.collection(COLLECTIONS.movements);
  }

  transaction<T>(work: (tx: SyncTransaction) => Promise<T>): Promise<T> {
    return this.db.runTransaction(async (t: Transaction) => {
      let wrote = false;
      const guardRead = () => {
        if (wrote) throw new TransactionReadAfterWriteError();
      };
      const tx: SyncTransaction = {
        getItem: async (id) => {
          guardRead();
          const snap = await t.get(this.items().doc(id));
          return snap.exists ? docToItem(snap.id, snap.data() ?? {}) : null;
        },
        getMovement: async (id) => {
          guardRead();
          const snap = await t.get(this.movements().doc(id));
          return snap.exists ? docToMovement(snap.id, snap.data() ?? {}) : null;
        },
        putItem: (item) => {
          wrote = true;
          t.set(this.items().doc(item.id), itemToDoc(item));
        },
        createMovement: (movement) => {
          wrote = true;
          // `create` (not `set`) fails if the document exists: a second line of defense
          // behind the explicit idempotency read.
          t.create(this.movements().doc(movement.id), movementToDoc(movement));
        },
      };
      return work(tx);
    });
  }

  async getItem(id: string): Promise<ServerItem | null> {
    const snap = await this.items().doc(id).get();
    return snap.exists ? docToItem(snap.id, snap.data() ?? {}) : null;
  }

  async itemsChangedSince(since: number, limit: number): Promise<ServerItem[]> {
    const snap = await this.items()
      .where('server_updated_at', '>=', toTs(since))
      .orderBy('server_updated_at', 'asc')
      .limit(limit)
      .get();
    return snap.docs.map((doc) => docToItem(doc.id, doc.data()));
  }

  async movementsSyncedSince(since: number, limit: number): Promise<ServerMovement[]> {
    const snap = await this.movements()
      .where('server_synced_at', '>=', toTs(since))
      .orderBy('server_synced_at', 'asc')
      .limit(limit)
      .get();
    return snap.docs.map((doc) => docToMovement(doc.id, doc.data()));
  }

  /** Needs the composite index (item_id ASC, client_created_at DESC) in firestore.indexes.json. */
  async movementsForItem(itemId: string, limit: number): Promise<StockMovement[]> {
    const snap = await this.movements()
      .where('item_id', '==', itemId)
      .orderBy('client_created_at', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((doc) => docToMovement(doc.id, doc.data()));
  }

  async getItems(ids: readonly string[]): Promise<ServerItem[]> {
    if (ids.length === 0) return [];
    const snaps = await this.db.getAll(...ids.map((id) => this.items().doc(id)));
    return snaps.filter((snap) => snap.exists).map((snap) => docToItem(snap.id, snap.data() ?? {}));
  }

  async activeItems(): Promise<ServerItem[]> {
    const snap = await this.items().where('deleted_at', '==', null).get();
    return snap.docs.map((doc) => docToItem(doc.id, doc.data()));
  }

  /** Served by the same composite index (item_id ASC, client_created_at DESC). */
  async movementsForItemSince(itemId: string, since: number): Promise<StockMovement[]> {
    const snap = await this.movements()
      .where('item_id', '==', itemId)
      .where('client_created_at', '>=', toTs(since))
      .orderBy('client_created_at', 'desc')
      .get();
    return snap.docs.map((doc) => docToMovement(doc.id, doc.data()));
  }
}
