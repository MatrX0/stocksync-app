import { describe, expect, it } from 'vitest';
import { ItemInputSchema } from './item';
import { SyncPullQuerySchema, SyncPushRequestSchema, toSyncOperation, type SyncQueueEntry } from './sync';

const ITEM_ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const QUEUE_ID = '9c858901-8a57-4791-81fe-4c455b099bc9';
const MOVEMENT_ID = '1f0e9a2c-6b8d-4c3e-9f7a-2d5b8e4c1a90';

const itemPayload = {
  id: ITEM_ID,
  sku: 'ELK-0042',
  barcode: '8690000000001',
  name: 'Cable',
  category: 'Electrical',
  min_stock_threshold: 5,
  version: 1,
  updated_at: 1764280000000,
  deleted_at: null,
};

function queueEntry(overrides: Partial<SyncQueueEntry>): SyncQueueEntry {
  return {
    id: QUEUE_ID,
    entity_type: 'ITEM',
    action: 'CREATE',
    payload: JSON.stringify(itemPayload),
    status: 'PENDING',
    retry_count: 0,
    last_error: null,
    created_at: 1764280000000,
    ...overrides,
  };
}

describe('toSyncOperation', () => {
  it('parses an ITEM CREATE row into a wire operation', () => {
    const op = toSyncOperation(queueEntry({}));
    expect(op).toMatchObject({ queue_id: QUEUE_ID, entity_type: 'ITEM', action: 'CREATE' });
  });

  it('rejects an ITEM DELETE without deleted_at', () => {
    expect(() => toSyncOperation(queueEntry({ action: 'DELETE' }))).toThrow();
  });

  it('strips absolute stock counts from ITEM payloads (Delta Ledger)', () => {
    const op = toSyncOperation(
      queueEntry({ payload: JSON.stringify({ ...itemPayload, current_stock: 45 }) }),
    );
    expect(op.payload).not.toHaveProperty('current_stock');
  });

  it('rejects malformed JSON', () => {
    expect(() => toSyncOperation(queueEntry({ payload: '{not json' }))).toThrow(/malformed/);
  });

  it('only allows CREATE for movements', () => {
    const payload = JSON.stringify({
      id: MOVEMENT_ID,
      item_id: ITEM_ID,
      delta: -5,
      reason: 'SALE',
      created_at: 1764280000000,
    });
    expect(toSyncOperation(queueEntry({ entity_type: 'MOVEMENT', payload })).entity_type).toBe(
      'MOVEMENT',
    );
    expect(() =>
      toSyncOperation(queueEntry({ entity_type: 'MOVEMENT', action: 'UPDATE', payload })),
    ).toThrow();
  });
});

describe('SyncPushRequestSchema', () => {
  it('rejects zero-delta movements', () => {
    const result = SyncPushRequestSchema.safeParse({
      device_id: 'ios-device-882a',
      operations: [
        {
          queue_id: QUEUE_ID,
          entity_type: 'MOVEMENT',
          action: 'CREATE',
          payload: { id: MOVEMENT_ID, item_id: ITEM_ID, delta: 0, reason: 'SALE', created_at: 1 },
        },
      ],
    });
    expect(result.success).toBe(false);
  });
});

describe('SyncPullQuerySchema', () => {
  it('accepts epoch ms, ISO-8601 or nothing, normalized to epoch ms', () => {
    expect(SyncPullQuerySchema.parse({ since: '1764280000000' }).since).toBe(1764280000000);
    expect(SyncPullQuerySchema.parse({ since: '2025-11-27T21:46:40.000Z' }).since).toBe(1764280000000);
    expect(SyncPullQuerySchema.parse({})).toEqual({ since: 0, limit: 500 });
  });

  it('rejects garbage cursors and out-of-range limits', () => {
    expect(SyncPullQuerySchema.safeParse({ since: 'yesterday' }).success).toBe(false);
    expect(SyncPullQuerySchema.safeParse({ since: '-5' }).success).toBe(false);
    expect(SyncPullQuerySchema.safeParse({ limit: '5000' }).success).toBe(false);
  });
});

describe('ItemInputSchema', () => {
  it('normalizes empty barcode to null and applies default threshold', () => {
    const input = ItemInputSchema.parse({ sku: ' A-1 ', barcode: '  ', name: 'X', category: 'Y' });
    expect(input).toEqual({
      sku: 'A-1',
      barcode: null,
      name: 'X',
      category: 'Y',
      min_stock_threshold: 5,
    });
  });
});
