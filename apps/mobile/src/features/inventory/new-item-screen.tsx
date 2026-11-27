import { router } from 'expo-router';
import { itemRepository } from '@/db';
import { ItemForm } from './item-form';

export function NewItemScreen() {
  return (
    <ItemForm
      submitLabel="Add item"
      onSubmit={(draft) => {
        itemRepository.create(draft);
        router.back();
      }}
    />
  );
}
