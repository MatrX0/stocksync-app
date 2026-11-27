import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { Button } from '@/components/button';
import { FullScreenMessage } from '@/components/full-screen-message';
import { itemRepository } from '@/db';
import { ItemForm } from './item-form';

export function EditItemScreen({ itemId }: { itemId: string }) {
  // Snapshot on open; the form owns the editable state from here.
  const [item] = useState(() => itemRepository.getById(itemId));

  if (!item) {
    return <FullScreenMessage title="Item not found" message="It may have been deleted." />;
  }

  const confirmDelete = () => {
    Alert.alert(
      'Delete item?',
      `"${item.name}" will be removed from your inventory on all devices after the next sync.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            itemRepository.softDelete(itemId);
            router.back();
          },
        },
      ],
    );
  };

  return (
    <ItemForm
      initial={item}
      submitLabel="Save changes"
      onSubmit={(draft) => {
        itemRepository.update(itemId, draft);
        router.back();
      }}
      footer={<Button title="Delete item" variant="danger" onPress={confirmDelete} />}
    />
  );
}
