/** First retry delay; doubles per consecutive transient failure. */
export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_MAX_MS = 32_000;

/**
 * Exponential backoff for transient (network / 5xx) failures:
 * attempt 1 → 2 s, 2 → 4 s, 3 → 8 s, 4 → 16 s, then capped at 32 s.
 * Outbox entries become FAILED after MAX_SYNC_RETRIES (5) failed attempts, so with the
 * initial try they see the 2 s, 4 s, 8 s and 16 s waits before giving up.
 */
export function backoffDelay(attempt: number): number {
  const exponent = Math.max(0, attempt - 1);
  return Math.min(BACKOFF_BASE_MS * 2 ** exponent, BACKOFF_MAX_MS);
}
