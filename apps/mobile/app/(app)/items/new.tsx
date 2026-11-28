import { useLocalSearchParams } from 'expo-router';
import { NewItemScreen } from '@/features/inventory/new-item-screen';

export default function NewItemRoute() {
  // `barcode` is passed when an unknown code is scanned ("Add as new item").
  const { barcode } = useLocalSearchParams<{ barcode?: string }>();
  return <NewItemScreen barcode={barcode} />;
}
