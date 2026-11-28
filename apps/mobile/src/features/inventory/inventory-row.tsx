import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable, View } from 'react-native';
import { Card, StockBar, Text, type TextTone } from '@/components/ui';
import { formatCount } from '@/domain/format';
import { STOCK_STATUS_LABEL, type StockStatus } from '@/domain/stock';
import { stockAdjustmentActions, type InventoryItem } from '@/hooks';
import { haptics } from '@/lib/haptics';
import { createStyles } from '@/theme';

const openEditor = (id: string) => router.push({ pathname: '/items/[id]', params: { id } });

/** Healthy counts stay neutral; only low/out counts take a status color. */
const COUNT_TONE: Record<StockStatus, TextTone> = { healthy: 'default', low: 'pending', out: 'failed' };

/** Inventory card. Tap = adjust stock (the frequent action); long-press = edit details. */
export const InventoryRow = memo(function InventoryRow({ item }: { item: InventoryItem }) {
  const styles = useStyles();

  return (
    <Card
      onPress={() => stockAdjustmentActions.open(item.id)}
      onLongPress={() => {
        haptics.press();
        openEditor(item.id);
      }}
      accessibilityLabel={`${item.name}, ${item.current_stock} in stock, ${STOCK_STATUS_LABEL[item.status]}`}
      accessibilityHint="Adjusts stock. Long press to edit item details."
      style={styles.card}
    >
      <View style={styles.main}>
        <Text variant="heading" numberOfLines={1}>
          {item.name}
        </Text>
        <View style={styles.meta}>
          <Text variant="monoSmall" tone="muted">
            {item.sku}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1} style={styles.category}>
            {item.category}
          </Text>
          {item.hasPendingChanges ? (
            <View style={styles.unsynced} accessibilityLabel="Has changes waiting to sync">
              <View style={styles.unsyncedDot} />
              <Text variant="caption" tone="pending">
                Unsynced
              </Text>
            </View>
          ) : null}
        </View>
        <StockBar current={item.current_stock} threshold={item.min_stock_threshold} status={item.status} />
      </View>

      <View style={styles.side}>
        <Text variant="monoLarge" tone={COUNT_TONE[item.status]} align="right">
          {formatCount(item.current_stock)}
        </Text>
        <Text variant="monoSmall" tone="muted" align="right">
          min {item.min_stock_threshold}
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Adjust stock for ${item.name}`}
        hitSlop={4}
        onPress={() => {
          haptics.select();
          stockAdjustmentActions.open(item.id);
        }}
        style={({ pressed }) => [styles.adjust, pressed ? styles.adjustPressed : null]}
      >
        <Text variant="monoLarge" tone="primary">
          ±
        </Text>
      </Pressable>
    </Card>
  );
});

const useStyles = createStyles((t) => ({
  card: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, paddingRight: t.spacing.md },
  main: { flex: 1, gap: t.spacing.sm },
  meta: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
  category: { flexShrink: 1 },
  unsynced: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs },
  unsyncedDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.colors.pending },
  side: { minWidth: 52, gap: t.spacing.xxs },
  adjust: {
    width: t.touch.min,
    height: t.touch.min,
    borderRadius: t.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.colors.primarySoft,
  },
  adjustPressed: { opacity: 0.6 },
}));
