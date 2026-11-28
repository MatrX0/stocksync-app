import type { Item } from '@stocksync/shared';
import { useCallback, useRef, useState } from 'react';
import { inventoryActions } from './use-inventory';
import { stockAdjustmentActions } from './use-stock-adjustment';

export type ScanResult = { kind: 'found'; item: Item; code: string } | { kind: 'not-found'; code: string };

/** The same code is ignored for this long, so a barcode held in view doesn't re-trigger. */
const DUPLICATE_WINDOW_MS = 2500;

/**
 * Scan → lookup → open the stock adjustment sheet. Works identically for camera
 * scans, typed SKUs and simulated scans.
 */
export function useScanFlow() {
  const [result, setResult] = useState<ScanResult | null>(null);
  const last = useRef<{ code: string; at: number } | null>(null);

  const submitCode = useCallback((raw: string): ScanResult | null => {
    const code = raw.trim();
    if (!code) return null;
    const now = Date.now();
    if (last.current && last.current.code === code && now - last.current.at < DUPLICATE_WINDOW_MS) return null;
    last.current = { code, at: now };

    const item = inventoryActions.findByCode(code);
    const next: ScanResult = item ? { kind: 'found', item, code } : { kind: 'not-found', code };
    setResult(next);
    if (item) stockAdjustmentActions.open(item.id);
    return next;
  }, []);

  const simulateScan = useCallback((): ScanResult | null => {
    const code = inventoryActions.sampleScannableCode();
    last.current = null;
    return code ? submitCode(code) : null;
  }, [submitCode]);

  const clear = useCallback(() => {
    setResult(null);
    last.current = null;
  }, []);

  return { result, submitCode, simulateScan, clear };
}
