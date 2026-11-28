import { useLocalSearchParams } from 'expo-router';
import { EditItemScreen } from '@/features/inventory/edit-item-screen';

export default function EditItemRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // key: remount (and re-snapshot) if the route is reused for another item.
  return <EditItemScreen key={id} itemId={id} />;
}
