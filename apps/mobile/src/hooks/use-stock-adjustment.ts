import type { MovementReason, StockMovement } from '@stocksync/shared';
import { useMemo } from 'react';
import { create } from 'zustand';
import { previewAdjustment, suggestedReason, type AdjustmentPreview } from '@/domain/stock';
import { getSessionUser } from '@/features/auth/auth-store';
import { mockBackend } from '@/mocks';
import { useInventoryItem, useItemMovements, type InventoryItem } from './use-inventory';

/** Largest single adjustment accepted from the custom input. */
export const MAX_ABS_DELTA = 99_999;

export const QUICK_DELTAS = [-10, -5, -1, 1, 5, 10] as const;

interface AdjustmentDraft {
  itemId: string | null;
  delta: number;
  reason: MovementReason;
  /** Once the user picks a reason, stop auto-suggesting one from the delta sign. */
  reasonTouched: boolean;
}

const EMPTY: AdjustmentDraft = { itemId: null, delta: 0, reason: 'SALE', reasonTouched: false };

const useDraft = create<AdjustmentDraft>(() => EMPTY);

const clamp = (value: number) => Math.max(-MAX_ABS_DELTA, Math.min(MAX_ABS_DELTA, Math.trunc(value)));

function applyDelta(delta: number): Partial<AdjustmentDraft> {
  const { reasonTouched, reason } = useDraft.getState();
  const next = clamp(delta);
  return { delta: next, reason: reasonTouched || next === 0 ? reason : suggestedReason(next) };
}

/** Stable sheet commands; safe to call from list rows without subscribing to state. */
export const stockAdjustmentActions = {
  open: (itemId: string) => useDraft.setState({ ...EMPTY, itemId }),
  close: () => useDraft.setState(EMPTY),
  nudge: (amount: number) => useDraft.setState(applyDelta(useDraft.getState().delta + amount)),
  setDelta: (delta: number) => useDraft.setState(applyDelta(delta)),
  setReason: (reason: MovementReason) => useDraft.setState({ reason, reasonTouched: true }),
};

/** Cheap subscription: is the adjustment sheet open? (pauses the scanner) */
export function useIsAdjustingStock(): boolean {
  return useDraft((s) => s.itemId !== null);
}

export interface CommitResult {
  movement: StockMovement;
  item: InventoryItem;
}

export interface UseStockAdjustmentResult {
  isOpen: boolean;
  item: InventoryItem | undefined;
  delta: number;
  reason: MovementReason;
  preview: AdjustmentPreview | null;
  recentMovements: StockMovement[];
  canCommit: boolean;
  /** Records the movement (local ledger + outbox) and closes the sheet. */
  commit: () => CommitResult | null;
}

/**
 * Delta Ledger UX state for the stock adjustment sheet.
 * Phase 2: `commit` calls a repository that, in ONE SQLite transaction, inserts the
 * stock_movements row, updates items.current_stock and enqueues MOVEMENT/CREATE.
 */
export function useStockAdjustment(): UseStockAdjustmentResult {
  const draft = useDraft();
  const item = useInventoryItem(draft.itemId);
  const recentMovements = useItemMovements(draft.itemId, 3);

  return useMemo(() => {
    const preview = item ? previewAdjustment(item, draft.delta, draft.reason) : null;
    const canCommit = !!item && draft.delta !== 0 && !preview?.reasonConflict;
    return {
      isOpen: draft.itemId !== null,
      item,
      delta: draft.delta,
      reason: draft.reason,
      preview,
      recentMovements,
      canCommit,
      commit: () => {
        if (!item || !canCommit) return null;
        const movement = mockBackend.actions.adjustStock({
          itemId: item.id,
          delta: draft.delta,
          reason: draft.reason,
          userId: getSessionUser()?.uid ?? 'unknown',
        });
        stockAdjustmentActions.close();
        return { movement, item };
      },
    };
  }, [draft, item, recentMovements]);
}
