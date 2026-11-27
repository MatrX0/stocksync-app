import { randomUUID } from 'expo-crypto';
import { db } from './client';
import { createItemRepository } from './repositories/items';
import { createSyncQueueRepository } from './repositories/sync-queue';

export { db } from './client';
export { DuplicateSkuError, ItemNotFoundError } from './repositories/items';

export const itemRepository = createItemRepository({
  db,
  generateId: randomUUID,
  now: Date.now,
});

export const syncQueueRepository = createSyncQueueRepository(db);
