import type { MovementReason, StockMovement } from '@stocksync/shared';
import { useMemo } from 'react';
import { create } from 'zustand';
import { MAX_ABS_DELTA, movementRepository, NegativeStockError } from '@/db';
import { previewAdjustment, suggestedReason, type AdjustmentPreview } from '@/domain/stock';
import { getSessionUser } from '@/features/auth/auth-store';
import { getDeviceId } from '@/lib/device-id';
import { notifyLocalChange } from '@/sync';
import { useInventoryItem, useItemMovements, type InventoryItem } from './use-inventory';

export { MAX_ABS_DELTA };

export const QUICK_DELTAS = [-10, -5, -1, 1, 5, 10] as const;

interface AdjustmentDraft {
  itemId: string | null;
  delta: number;
  reason: MovementReason;
  /** Once the user picks a reason, stop auto-suggesting one from the delta sign. */
  reasonTouched: boolean;
  /** Soft rule: negative stock is allowed only after the user flips this toggle. */
  allowNegative: boolean;
}

const EMPTY: AdjustmentDraft = {
  itemId: null,
  delta: 0,
  reason: 'SALE',
  reasonTouched: false,
  allowNegative: false,
};

const useDraft = create<AdjustmentDraft>(() => EMPTY);

const clamp = (value: number) => Math.max(-MAX_ABS_DELTA, Math.min(MAX_ABS_DELTA, Math.trunc(value)));

function applyDelta(delta: number): Partial<AdjustmentDraft> {
  const { reasonTouched, reason } = useDraft.getState();
  const next = clamp(delta);
  return { delta: next, reason: reasonTouched || next === 0 ? reason : suggestedReason(next) };
}

/** Stable sheet commands; safe to call from list rows without subscribing to state. */
export const stockAdjustmentActions = {
  open: (itemId: string, preset?: { reason?: MovementReason }) =>
    useDraft.setState({
      ...EMPTY,
      itemId,
      reason: preset?.reason ?? EMPTY.reason,
      reasonTouched: preset?.reason !== undefined,
    }),
  close: () => useDraft.setState(EMPTY),
  nudge: (amount: number) => useDraft.setState(applyDelta(useDraft.getState().delta + amount)),
  setDelta: (delta: number) => useDraft.setState(applyDelta(delta)),
  setReason: (reason: MovementReason) => useDraft.setState({ reason, reasonTouched: true }),
  setAllowNegative: (allowNegative: boolean) => useDraft.setState({ allowNegative }),
};

/** Cheap subscription: is the adjustment sheet open? (pauses the scanner) */
export function useIsAdjustingStock(): boolean {
  return useDraft((s) => s.itemId !== null);
}

export type CommitOutcome =
  | { ok: true; movement: StockMovement; item: InventoryItem; newStock: number }
  | { ok: false; message: string };

export interface UseStockAdjustmentResult {
  isOpen: boolean;
  item: InventoryItem | undefined;
  delta: number;
  reason: MovementReason;
  allowNegative: boolean;
  preview: AdjustmentPreview | null;
  recentMovements: StockMovement[];
  /** True when the result would be negative and the user has not confirmed it yet. */
  needsNegativeConfirmation: boolean;
  canCommit: boolean;
  /** Records the movement through the ledger transaction and closes the sheet on success. */
  commit: () => CommitOutcome;
}

export function useStockAdjustment(): UseStockAdjustmentResult {
  const draft = useDraft();
  const item = useInventoryItem(draft.itemId);
  const recentMovements = useItemMovements(draft.itemId, 3);

  return useMemo(() => {
    const preview = item ? previewAdjustment(item, draft.delta, draft.reason) : null;
    const needsNegativeConfirmation = !!preview?.goesNegative && !draft.allowNegative;
    const canCommit = !!item && draft.delta !== 0 && !preview?.reasonConflict && !needsNegativeConfirmation;

    const commit = (): CommitOutcome => {
      if (!item || !canCommit) return { ok: false, message: 'Choose an amount first.' };
      try {
        const result = movementRepository.record({
          itemId: item.id,
          delta: draft.delta,
          reason: draft.reason,
          userId: getSessionUser()?.uid ?? 'unknown',
          deviceId: getDeviceId(),
          allowNegative: draft.allowNegative,
        });
        stockAdjustmentActions.close();
        notifyLocalChange();
        return { ok: true, movement: result.movement, item, newStock: result.item.current_stock };
      } catch (error) {
        if (error instanceof NegativeStockError) {
          return { ok: false, message: 'Stock changed meanwhile and would go below zero. Confirm to record anyway.' };
        }
        return { ok: false, message: error instanceof Error ? error.message : 'The change could not be recorded.' };
      }
    };

    return {
      isOpen: draft.itemId !== null,
      item,
      delta: draft.delta,
      reason: draft.reason,
      allowNegative: draft.allowNegative,
      preview,
      recentMovements,
      needsNegativeConfirmation,
      canCommit,
      commit,
    };
  }, [draft, item, recentMovements]);
}
