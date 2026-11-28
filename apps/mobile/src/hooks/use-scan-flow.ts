import type { Item } from '@stocksync/shared';
import { useCallback, useRef, useState } from 'react';
import { debounceScan, type LastScan } from '@/domain/scan-debounce';
import { inventoryActions } from './use-inventory';
import { stockAdjustmentActions } from './use-stock-adjustment';

export type ScanResult = { kind: 'found'; item: Item; code: string } | { kind: 'not-found'; code: string };

/** A barcode must leave the view this long before it is accepted again. */
export const DUPLICATE_SCAN_WINDOW_MS = 1500;

/**
 * Scan → local SQLite lookup → open the stock adjustment sheet. Identical for camera
 * scans, typed SKUs and simulated scans; no network is involved at any point.
 */
export function useScanFlow() {
  const [result, setResult] = useState<ScanResult | null>(null);
  const last = useRef<LastScan | null>(null);

  const lookup = useCallback((code: string): ScanResult => {
    const item = inventoryActions.findByCode(code);
    const next: ScanResult = item ? { kind: 'found', item, code } : { kind: 'not-found', code };
    setResult(next);
    if (item) stockAdjustmentActions.open(item.id);
    return next;
  }, []);

  /**
   * Camera callback: debounced. While `paused` (sheet open, result showing) sightings still
   * refresh the debounce window, so a barcode left in front of the camera does not reopen
   * the sheet the moment it closes.
   */
  const onCameraCode = useCallback(
    (raw: string, paused = false): ScanResult | null => {
      const code = raw.trim();
      if (!code) return null;
      const decision = debounceScan(last.current, code, Date.now(), DUPLICATE_SCAN_WINDOW_MS);
      last.current = decision.last;
      return decision.accept && !paused ? lookup(code) : null;
    },
    [lookup],
  );

  /** Typed SKU / barcode: always looked up (an explicit user action). */
  const submitCode = useCallback((raw: string): ScanResult | null => {
    const code = raw.trim();
    return code ? lookup(code) : null;
  }, [lookup]);

  const simulateScan = useCallback((): ScanResult | null => {
    const code = inventoryActions.sampleScannableCode();
    return code ? lookup(code) : null;
  }, [lookup]);

  const clear = useCallback(() => {
    setResult(null);
    last.current = null;
  }, []);

  return { result, onCameraCode, submitCode, simulateScan, clear };
}
