import type { Item } from '@stocksync/shared';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { itemRepository, syncQueueRepository } from '@/db';
import { colors, font, radius, spacing } from '@/theme';

export function InventoryListScreen() {
  const [search, setSearch] = useState('');
  const insets = useSafeAreaInsets();

  // Live queries re-run whenever the underlying SQLite tables change.
  const { data: items, error } = useLiveQuery(itemRepository.activeItemsQuery(search), [search]);
  const { data: pending } = useLiveQuery(syncQueueRepository.pendingCountQuery());
  const pendingCount = pending[0]?.value ?? 0;

  return (
    <View style={styles.container}>
      <View style={styles.toolbar}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, SKU, barcode or category"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Search items"
          autoCorrect={false}
          clearButtonMode="while-editing"
          style={styles.search}
        />
        <Text style={styles.syncStatus}>
          {pendingCount === 0
            ? 'All changes saved on this device.'
            : `Saved on this device · ${pendingCount} change${pendingCount === 1 ? '' : 's'} waiting to sync`}
        </Text>
      </View>

      {error ? <Text style={styles.error}>Could not load items: {error.message}</Text> : null}

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <ItemRow item={item} />}
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 96 }]}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{search ? 'No matching items' : 'No items yet'}</Text>
            <Text style={styles.emptyBody}>
              {search
                ? 'Try a different search term.'
                : 'Add your first item. It is saved on this device and works offline.'}
            </Text>
          </View>
        }
      />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add item"
        onPress={() => router.push('/items/new')}
        style={({ pressed }) => [
          styles.fab,
          { bottom: insets.bottom + spacing.lg },
          pressed && styles.fabPressed,
        ]}
      >
        <Text style={styles.fabLabel}>+ Add item</Text>
      </Pressable>
    </View>
  );
}

function ItemRow({ item }: { item: Item }) {
  const lowStock = item.current_stock <= item.min_stock_threshold;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens the item for editing"
      onPress={() => router.push({ pathname: '/items/[id]', params: { id: item.id } })}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {item.sku} · {item.category}
        </Text>
      </View>
      <View style={[styles.stockPill, lowStock && styles.stockPillLow]}>
        <Text style={[styles.stockValue, lowStock && styles.stockValueLow]}>
          {item.current_stock}
        </Text>
        <Text style={[styles.stockUnit, lowStock && styles.stockValueLow]}>in stock</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  toolbar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  search: {
    ...font.body,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
  },
  syncStatus: { ...font.caption, color: colors.textMuted },
  error: { ...font.caption, color: colors.danger, paddingHorizontal: spacing.lg },
  listContent: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  separator: { height: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowPressed: { opacity: 0.7 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { ...font.heading, color: colors.text },
  rowMeta: { ...font.caption, color: colors.textMuted },
  stockPill: {
    minWidth: 64,
    alignItems: 'center',
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.background,
  },
  stockPillLow: { backgroundColor: colors.warningSurface },
  stockValue: { ...font.heading, color: colors.text },
  stockValueLow: { color: colors.warning },
  stockUnit: { fontSize: 11, color: colors.textMuted },
  empty: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xxl },
  emptyTitle: { ...font.heading, color: colors.text },
  emptyBody: { ...font.body, color: colors.textMuted, textAlign: 'center' },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    minHeight: 52,
    paddingHorizontal: spacing.xl,
    borderRadius: 26,
    justifyContent: 'center',
    backgroundColor: colors.primary,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  fabPressed: { backgroundColor: colors.primaryPressed },
  fabLabel: { ...font.heading, color: colors.surface },
});
