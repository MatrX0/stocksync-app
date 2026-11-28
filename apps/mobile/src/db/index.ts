import { randomUUID } from 'expo-crypto';
import { db } from './client';
import { createItemRepository } from './repositories/items';
import { createMovementRepository } from './repositories/movements';
import { createSyncQueueRepository } from './repositories/sync-queue';
import type { RepositoryDeps } from './types';

export { db } from './client';
export { DuplicateSkuError, ItemNotFoundError } from './repositories/items';
export { NegativeStockError, MAX_ABS_DELTA } from './repositories/movements';
export { SyncEntryBusyError } from './repositories/sync-queue';

export const repositoryDeps: RepositoryDeps = { db, generateId: randomUUID, now: Date.now };

export const itemRepository = createItemRepository(repositoryDeps);
export const movementRepository = createMovementRepository(repositoryDeps);
export const syncQueueRepository = createSyncQueueRepository(db);
