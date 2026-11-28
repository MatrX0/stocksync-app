import type { StockMovement } from '@stocksync/shared';
import {
  TransactionReadAfterWriteError,
  type ServerItem,
  type ServerMovement,
  type SyncStore,
  type SyncTransaction,
} from './sync-store';

interface Versioned<T> {
  value: T;
  version: number;
}

/** Yield to other pending work so concurrent transactions genuinely interleave. */
const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

const clone = <T>(value: T): T => structuredClone(value);

/**
 * In-memory SyncStore with Firestore-like optimistic concurrency control:
 * each transaction records the version of every document it reads, buffers its writes,
 * and at commit time aborts + retries if any read document changed meanwhile.
 * It lets the sync rules be tested deterministically without the emulator.
 */
export class MemorySyncStore implements SyncStore {
  private readonly items = new Map<string, Versioned<ServerItem>>();
  private readonly movements = new Map<string, Versioned<ServerMovement>>();
  readonly stats = { commits: 0, conflicts: 0 };

  constructor(private readonly maxAttempts = 25) {}

  async transaction<T>(work: (tx: SyncTransaction) => Promise<T>): Promise<T> {
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const reads = new Map<string, number>();
      const writes: Array<() => void> = [];
      const createdMovementIds: string[] = [];
      let wrote = false;

      const read = async <V>(map: Map<string, Versioned<V>>, key: string, prefix: string): Promise<V | null> => {
        if (wrote) throw new TransactionReadAfterWriteError();
        await yieldTurn();
        const entry = map.get(key);
        reads.set(`${prefix}:${key}`, entry?.version ?? 0);
        return entry ? clone(entry.value) : null;
      };

      const tx: SyncTransaction = {
        getItem: (id) => read(this.items, id, 'item'),
        getMovement: (id) => read(this.movements, id, 'movement') as Promise<StockMovement | null>,
        putItem: (item) => {
          wrote = true;
          const value = clone(item);
          writes.push(() => {
            const version = (this.items.get(value.id)?.version ?? 0) + 1;
            this.items.set(value.id, { value, version });
          });
        },
        createMovement: (movement) => {
          wrote = true;
          const value = clone(movement);
          createdMovementIds.push(value.id);
          writes.push(() => this.movements.set(value.id, { value, version: 1 }));
        },
      };

      const result = await work(tx);
      await yieldTurn(); // commit point: other transactions may have committed meanwhile

      const unchanged = [...reads].every(([key, version]) => {
        const [prefix, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
        const map = prefix === 'item' ? this.items : this.movements;
        return (map.get(id)?.version ?? 0) === version;
      });
      const createConflict = createdMovementIds.some((id) => this.movements.has(id));

      if (unchanged && !createConflict) {
        for (const write of writes) write();
        this.stats.commits += 1;
        return result;
      }
      this.stats.conflicts += 1;
    }
    throw new Error(`Transaction aborted after ${this.maxAttempts} attempts (contention)`);
  }

  async getItem(id: string): Promise<ServerItem | null> {
    const entry = this.items.get(id);
    return entry ? clone(entry.value) : null;
  }

  async itemsChangedSince(since: number, limit: number): Promise<ServerItem[]> {
    return [...this.items.values()]
      .map((e) => e.value)
      .filter((item) => item.server_updated_at >= since)
      .sort((a, b) => a.server_updated_at - b.server_updated_at)
      .slice(0, limit)
      .map(clone);
  }

  async movementsSyncedSince(since: number, limit: number): Promise<ServerMovement[]> {
    return [...this.movements.values()]
      .map((e) => e.value)
      .filter((m) => m.synced_at >= since)
      .sort((a, b) => a.synced_at - b.synced_at)
      .slice(0, limit)
      .map(clone);
  }

  async movementsForItem(itemId: string, limit: number): Promise<StockMovement[]> {
    return [...this.movements.values()]
      .map((e) => e.value)
      .filter((m) => m.item_id === itemId)
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, limit)
      .map(clone);
  }

  async getItems(ids: readonly string[]): Promise<ServerItem[]> {
    return ids.flatMap((id) => {
      const entry = this.items.get(id);
      return entry ? [clone(entry.value)] : [];
    });
  }

  async activeItems(): Promise<ServerItem[]> {
    return [...this.items.values()].map((e) => e.value).filter((item) => item.deleted_at === null).map(clone);
  }

  async movementsForItemSince(itemId: string, since: number): Promise<StockMovement[]> {
    return [...this.movements.values()]
      .map((e) => e.value)
      .filter((m) => m.item_id === itemId && m.created_at >= since)
      .sort((a, b) => b.created_at - a.created_at)
      .map(clone);
  }
}
