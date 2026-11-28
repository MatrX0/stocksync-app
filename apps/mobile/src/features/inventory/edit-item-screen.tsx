import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { Button, EmptyState, showToast } from '@/components/ui';
import { inventoryActions, useInventoryItem } from '@/hooks';
import { createStyles } from '@/theme';
import { ItemForm } from './item-form';

export function EditItemScreen({ itemId }: { itemId: string }) {
  const styles = useStyles();
  const live = useInventoryItem(itemId);
  // Snapshot on open: the form owns editable state; live stock still shows in the note.
  const [initial] = useState(live);

  // Only the opening snapshot decides "not found": after a delete, `live` disappears while
  // the screen is animating away, and it must not flash an empty state.
  if (!initial) {
    return (
      <View style={styles.root}>
        <EmptyState
          icon="slash"
          title="Item not found"
          body="It may have been deleted on this device."
          action={<Button title="Back to stock" variant="secondary" onPress={() => router.back()} />}
        />
      </View>
    );
  }

  const confirmDelete = () => {
    Alert.alert(
      `Delete ${initial.name}?`,
      'It disappears from stock lists on this device now, and from other devices after the next sync. Its movement history is kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete item',
          style: 'destructive',
          onPress: () => {
            inventoryActions.deleteItem(itemId);
            router.back();
            showToast(`${initial.name} deleted`, { tone: 'neutral', icon: 'trash-2' });
          },
        },
      ],
    );
  };

  return (
    <ItemForm
      initial={{ ...initial, current_stock: live?.current_stock ?? initial.current_stock }}
      submitLabel="Save changes"
      onSubmit={(draft) => {
        inventoryActions.updateItem(itemId, draft);
        router.back();
        showToast('Changes saved');
      }}
      footer={<Button title="Delete item" variant="danger" icon="trash-2" onPress={confirmDelete} />}
    />
  );
}

const useStyles = createStyles((t) => ({
  root: { flex: 1, backgroundColor: t.colors.bg, justifyContent: 'center' },
}));
