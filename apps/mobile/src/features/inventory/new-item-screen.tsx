import { router } from 'expo-router';
import { showToast } from '@/components/ui';
import { inventoryActions } from '@/hooks';
import { ItemForm } from './item-form';

export function NewItemScreen({ barcode }: { barcode?: string }) {
  return (
    <ItemForm
      initialBarcode={barcode}
      submitLabel="Add item"
      onSubmit={(draft) => {
        const item = inventoryActions.createItem(draft);
        router.back();
        showToast(`${item.name} added`);
      }}
    />
  );
}
