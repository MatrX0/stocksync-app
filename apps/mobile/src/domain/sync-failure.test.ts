import { describe, expect, it } from 'vitest';
import { LOCAL_FAILURE_PREFIX, MAX_SYNC_RETRIES } from '@/db/repositories/sync-outbox';
import { classifyFailure } from './sync-failure';

describe('classifyFailure (Sync Center)', () => {
  const entry = (status: 'PENDING' | 'FAILED' | 'IN_PROGRESS', last_error: string | null, retry_count = 1) => ({
    status,
    last_error,
    retry_count,
  });

  it('tells server rejections, exhausted retries and corrupt payloads apart', () => {
    expect(classifyFailure(entry('FAILED', 'Item x does not exist on the server.'))?.kind).toBe('rejected');
    expect(classifyFailure(entry('FAILED', 'Rejected (403): forbidden'))?.kind).toBe('rejected');
    expect(classifyFailure(entry('FAILED', `${LOCAL_FAILURE_PREFIX.exhausted}5 attempts. Last error: x`))?.kind).toBe('exhausted');
    expect(classifyFailure(entry('FAILED', `${LOCAL_FAILURE_PREFIX.unsendable}bad json`))?.kind).toBe('invalid');
  });

  it('reports transient retries on PENDING entries and nothing for clean ones', () => {
    expect(classifyFailure(entry('PENDING', 'Server unreachable', 2))).toMatchObject({
      kind: 'retrying',
      label: `Retrying · attempt 2 of ${MAX_SYNC_RETRIES}`,
    });
    expect(classifyFailure(entry('PENDING', null))).toBeNull();
    expect(classifyFailure(entry('IN_PROGRESS', null))).toBeNull();
  });
});
