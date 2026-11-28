export interface LastScan {
  code: string;
  at: number;
}

/**
 * Duplicate-scan debounce. The camera reports the same barcode many times per second
 * while it is in view; a code is accepted again only after it has been out of view
 * (no sighting) for `windowMs`. Different codes are accepted immediately.
 *
 * Returns whether to accept the scan and the new `last` state.
 */
export function debounceScan(
  last: LastScan | null,
  code: string,
  now: number,
  windowMs: number,
): { accept: boolean; last: LastScan } {
  if (last && last.code === code && now - last.at < windowMs) {
    // Still in view: extend the window from this sighting.
    return { accept: false, last: { code, at: now } };
  }
  return { accept: true, last: { code, at: now } };
}
