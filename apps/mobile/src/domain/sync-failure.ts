import type { SyncQueueEntry } from '@stocksync/shared';
import { LOCAL_FAILURE_PREFIX, MAX_SYNC_RETRIES } from '@/db/repositories/sync-outbox';

/**
 * Why an entry is not on the server yet:
 * - rejected  — the server refused it (4xx / REJECTED). Retrying sends it unchanged.
 * - exhausted — transient errors (network / 5xx) used up every automatic attempt.
 * - invalid   — the stored payload no longer matches the contract; it can never be sent.
 * - retrying  — still PENDING after a transient error; the engine will try again.
 */
export type FailureKind = 'rejected' | 'exhausted' | 'invalid' | 'retrying';

export interface FailureInfo {
  kind: FailureKind;
  label: string;
  /** What Retry / Discard will do for this kind of failure. */
  advice: string;
}

export function classifyFailure(entry: Pick<SyncQueueEntry, 'status' | 'last_error' | 'retry_count'>): FailureInfo | null {
  const error = entry.last_error;
  if (entry.status === 'PENDING') {
    return error
      ? {
          kind: 'retrying',
          label: `Retrying · attempt ${entry.retry_count} of ${MAX_SYNC_RETRIES}`,
          advice: 'Sent again automatically with backoff.',
        }
      : null;
  }
  if (entry.status !== 'FAILED') return null;
  if (error?.startsWith(LOCAL_FAILURE_PREFIX.unsendable)) {
    return {
      kind: 'invalid',
      label: 'Invalid on this device',
      advice: 'This change can never be sent. Discard it; the item is then re-synced from the server.',
    };
  }
  if (error?.startsWith(LOCAL_FAILURE_PREFIX.exhausted)) {
    return {
      kind: 'exhausted',
      label: `Gave up after ${MAX_SYNC_RETRIES} attempts`,
      advice: 'The server was unreachable or failing. Retry once the connection is stable.',
    };
  }
  return {
    kind: 'rejected',
    label: 'Rejected by the server',
    advice: 'Retry sends it unchanged, so fix the cause first (e.g. sync the item it depends on). Discard drops it and re-syncs the item from the server.',
  };
}
