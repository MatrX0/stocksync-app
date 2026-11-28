import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';
import {
  Button,
  Chip,
  EmptyState,
  IconButton,
  Input,
  ScreenHeader,
  SkeletonList,
} from '@/components/ui';
import { plural } from '@/domain/format';
import { NetworkSyncBanner } from '@/features/sync-status/network-status-banner';
import { demoActions, useCanLoadSampleData, useInventory, type InventoryFilter, type InventoryItem } from '@/hooks';
import { createStyles } from '@/theme';
import { InventoryRow } from './inventory-row';

const renderItem: ListRenderItem<InventoryItem> = ({ item }) => <InventoryRow item={item} />;
const keyExtractor = (item: InventoryItem) => item.id;

const EMPTY_COPY: Record<InventoryFilter, { title: string; body: string }> = {
  all: { title: 'No items yet', body: 'Add your first item. It is saved on this device and works offline.' },
  low: { title: 'Nothing is running low', body: 'Items appear here when stock falls to their low-stock threshold.' },
  out: { title: 'Nothing is out of stock', body: 'Items with zero or negative stock appear here.' },
};

export function InventoryScreen() {
  const styles = useStyles();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InventoryFilter>('all');
  const { isLoading, items, counts } = useInventory({ search, filter });
  const canLoadSample = useCanLoadSampleData();

  const addItem = useCallback(() => router.push('/items/new'), []);
  const term = search.trim();

  return (
    <View style={styles.root}>
      <ScreenHeader
        title="Stock"
        meta={isLoading ? 'Loading' : plural(counts.all, 'item')}
        actions={<IconButton icon="plus" accessibilityLabel="Add item" onPress={addItem} />}
      >
        <NetworkSyncBanner />
        <Input
          leadingIcon="search"
          placeholder="Search name, SKU, barcode"
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel="Search items"
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          <Chip label="All" selected={filter === 'all'} count={counts.all} onPress={() => setFilter('all')} />
          <Chip
            label="Low stock"
            selected={filter === 'low'}
            count={counts.low}
            countTone="pending"
            onPress={() => setFilter('low')}
          />
          <Chip
            label="Out of stock"
            selected={filter === 'out'}
            count={counts.out}
            countTone="failed"
            onPress={() => setFilter('out')}
          />
        </ScrollView>
      </ScreenHeader>

      {isLoading ? (
        <SkeletonList count={6} />
      ) : (
        <FlashList
          data={items}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={Separator}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={
            term ? (
              <EmptyState
                icon="search"
                title={`No items match “${term}”`}
                body="Check the SKU or barcode, or add it as a new item."
                action={<Button title="Add item" icon="plus" variant="secondary" onPress={addItem} />}
              />
            ) : (
              <EmptyState
                icon={filter === 'all' ? 'package' : 'check-circle'}
                title={EMPTY_COPY[filter].title}
                body={EMPTY_COPY[filter].body}
                action={
                  filter === 'all' ? (
                    <View style={styles.emptyActions}>
                      <Button title="Add item" icon="plus" onPress={addItem} />
                      {canLoadSample ? (
                        <Button
                          title="Load sample warehouse"
                          variant="ghost"
                          icon="package"
                          onPress={() => void demoActions.loadSampleData()}
                        />
                      ) : null}
                    </View>
                  ) : undefined
                }
              />
            )
          }
        />
      )}
    </View>
  );
}

function Separator() {
  const styles = useStyles();
  return <View style={styles.separator} />;
}

const useStyles = createStyles((t) => ({
  root: { flex: 1, backgroundColor: t.colors.bg },
  chips: { gap: t.spacing.sm },
  list: { paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxl },
  separator: { height: t.spacing.sm },
  emptyActions: { gap: t.spacing.sm, alignItems: 'stretch' },
}));
