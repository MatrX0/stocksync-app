import { router } from 'expo-router';
import { showToast } from '@/components/ui';
import { inventoryActions, stockAdjustmentActions } from '@/hooks';
import { ItemForm } from './item-form';

export function NewItemScreen({ barcode }: { barcode?: string }) {
  return (
    <ItemForm
      initialBarcode={barcode}
      submitLabel="Add item"
      onSubmit={(draft) => {
        const item = inventoryActions.createItem(draft);
        router.back();
        showToast(`${item.name} added. Record the opening count.`);
        // New items start at 0: opening stock is recorded as a RESTOCK movement, never typed in.
        stockAdjustmentActions.open(item.id, { reason: 'RESTOCK' });
      }}
    />
  );
}
