import {
  ItemSyncPayloadSchema,
  MovementSyncPayloadSchema,
  type Item,
  type SyncQueueEntry,
} from '@stocksync/shared';
import type { Tone } from '@/theme/tokens';
import { formatDelta } from './format';
import { MOVEMENT_REASON_LABEL } from './stock';

export interface SyncEntrySummary {
  /** e.g. "−5 Copper cable 2.5mm" or "Edited Copper cable 2.5mm" */
  title: string;
  /** e.g. "Sale · ELK-0042" style detail, without the middle dot. */
  detail: string;
  /** Mono delta label for MOVEMENT entries. */
  delta: string | null;
  deltaTone: Tone;
  /** Pretty-printed payload for the expandable preview. */
  payloadJson: string;
}

const ITEM_ACTION_VERB = { CREATE: 'Added', UPDATE: 'Edited', DELETE: 'Deleted' } as const;

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/** Human-readable description of an outbox entry. Payloads are parsed, never trusted. */
export function summarizeSyncEntry(
  entry: SyncQueueEntry,
  itemsById: ReadonlyMap<string, Item>,
): SyncEntrySummary {
  const payloadJson = prettyJson(entry.payload);
  let raw: unknown;
  try {
    raw = JSON.parse(entry.payload);
  } catch {
    raw = null;
  }

  if (entry.entity_type === 'MOVEMENT') {
    const parsed = MovementSyncPayloadSchema.safeParse(raw);
    if (parsed.success) {
      const movement = parsed.data;
      const item = itemsById.get(movement.item_id);
      return {
        title: item?.name ?? 'Unknown item',
        detail: `${MOVEMENT_REASON_LABEL[movement.reason]} on ${item?.sku ?? movement.item_id.slice(0, 8)}`,
        delta: formatDelta(movement.delta),
        deltaTone: movement.delta < 0 ? 'failed' : 'synced',
        payloadJson,
      };
    }
  } else {
    const parsed = ItemSyncPayloadSchema.safeParse(raw);
    if (parsed.success) {
      const item = parsed.data;
      return {
        title: `${ITEM_ACTION_VERB[entry.action]} ${item.name}`,
        detail: `Item details on ${item.sku}, version ${item.version}`,
        delta: null,
        deltaTone: 'neutral',
        payloadJson,
      };
    }
  }

  return {
    title: `${entry.entity_type} ${entry.action}`,
    detail: 'Payload could not be read',
    delta: null,
    deltaTone: 'failed',
    payloadJson,
  };
}
