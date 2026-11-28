import type { ItemSyncPayload, MovementReason, SyncOperation } from '@stocksync/shared';
import { randomUUID } from 'node:crypto';
import type { TokenVerifier } from '../middleware/auth';
import type { UploadUrlSigner } from '../services/upload-url-service';

export const uuid = () => randomUUID();

/** Monotonic fake clock: every read advances by 1 ms (distinct server timestamps). */
export function fakeClock(start = 1_764_280_000_000) {
  let now = start;
  return { now: () => ++now, peek: () => now, advance: (ms: number) => (now += ms) };
}

export function itemPayload(overrides: Partial<ItemSyncPayload> = {}): ItemSyncPayload {
  return {
    id: uuid(),
    sku: 'ELK-0042',
    barcode: '8690001042018',
    name: 'Copper cable 2.5 mm²',
    category: 'Electrical',
    min_stock_threshold: 20,
    version: 1,
    updated_at: 1_000,
    deleted_at: null,
    ...overrides,
  };
}

export function itemOp(action: 'CREATE' | 'UPDATE' | 'DELETE', payload: ItemSyncPayload): SyncOperation {
  return { queue_id: uuid(), entity_type: 'ITEM', action, payload };
}

export function movementOp(
  itemId: string,
  delta: number,
  options: { reason?: MovementReason; id?: string; createdAt?: number } = {},
): SyncOperation {
  return {
    queue_id: uuid(),
    entity_type: 'MOVEMENT',
    action: 'CREATE',
    payload: {
      id: options.id ?? uuid(),
      item_id: itemId,
      delta,
      reason: options.reason ?? (delta > 0 ? 'RESTOCK' : 'SALE'),
      created_at: options.createdAt ?? 2_000,
    },
  };
}

/** Accepts tokens of the form `test:<uid>[:<role>]`; anything else is rejected. */
export const fakeVerifier: TokenVerifier = {
  async verify(token) {
    const [scheme, uid, role] = token.split(':');
    if (scheme !== 'test' || !uid) throw new Error('invalid token');
    return { uid, email: `${uid}@example.com`, claims: role ? { role } : {} };
  },
};

export const fakeSigner: UploadUrlSigner = {
  async signPut(objectPath, contentType, expiresAt) {
    return `https://storage.example.com/${objectPath}?ct=${encodeURIComponent(contentType)}&exp=${expiresAt}`;
  },
};
