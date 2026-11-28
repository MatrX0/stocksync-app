import { stockMovements, items, syncQueue } from './schema';
import type { SyncDatabase } from './types';

/**
 * Wipes this device's local data (items, ledger and outbox) in one transaction.
 * Destructive: unsynced changes are lost. Used by "Erase local data" in Settings.
 */
export function eraseLocalData(db: SyncDatabase): void {
  db.transaction((tx) => {
    tx.delete(syncQueue).run();
    tx.delete(stockMovements).run();
    tx.delete(items).run();
  });
}
