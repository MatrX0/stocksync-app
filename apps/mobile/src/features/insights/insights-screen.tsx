import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo } from 'react';
import { View } from 'react-native';
import {
  Badge,
  Card,
  EmptyState,
  MiniBars,
  ScreenHeader,
  Skeleton,
  Text,
  type TextTone,
} from '@/components/ui';
import { formatCount, formatDaysOfCover, formatRate } from '@/domain/format';
import { NetworkSyncBanner } from '@/features/sync-status/network-status-banner';
import { STOCK_STATUS_LABEL, STOCK_STATUS_TONE } from '@/domain/stock';
import { stockAdjustmentActions, useInsights, type CriticalItem } from '@/hooks';
import { createStyles } from '@/theme';
import { ServerCheckCard } from './server-check-card';

function Kpi({ label, value, tone = 'default' }: { label: string; value: string; tone?: TextTone }) {
  const styles = useStyles();
  return (
    <Card style={styles.kpi}>
      <Text variant="label" tone="muted">
        {label}
      </Text>
      <Text variant="kpi" tone={tone}>
        {value}
      </Text>
    </Card>
  );
}

const CriticalRow = memo(function CriticalRow({ entry }: { entry: CriticalItem }) {
  const styles = useStyles();
  const { item, status, velocity } = entry;
  const tone = STOCK_STATUS_TONE[status];
  return (
    <Card
      onPress={() => stockAdjustmentActions.open(item.id)}
      accessibilityLabel={`${item.name}, ${item.current_stock} left, ${formatDaysOfCover(velocity.daysOfCover)}`}
      accessibilityHint="Opens the stock sheet to record a restock"
      emphasis={status === 'out' ? 'failed' : 'none'}
      style={styles.critical}
    >
      <View style={styles.criticalTop}>
        <View style={styles.flex}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {item.name}
          </Text>
          <Text variant="monoSmall" tone="muted">
            {item.sku}
          </Text>
        </View>
        <View style={styles.criticalCount}>
          <Text variant="monoLarge" tone={status === 'out' ? 'failed' : 'pending'}>
            {formatCount(item.current_stock)}
          </Text>
          <Text variant="monoSmall" tone="muted">
            min {item.min_stock_threshold}
          </Text>
        </View>
      </View>
      <View style={styles.velocity}>
        <MiniBars
          values={velocity.daily}
          tone={tone}
          accessibilityLabel={`Units removed per day over the last 7 days: ${velocity.daily.join(', ')}`}
        />
        <View style={styles.flex}>
          <Text variant="monoStrong">{formatRate(velocity.perDay)}</Text>
          <Text variant="caption" tone="muted">
            {status === 'out' ? 'Out of stock now' : formatDaysOfCover(velocity.daysOfCover)}
          </Text>
        </View>
        <Badge label={STOCK_STATUS_LABEL[status]} tone={tone} dot />
      </View>
    </Card>
  );
});

const renderItem: ListRenderItem<CriticalItem> = ({ item }) => <CriticalRow entry={item} />;
const keyExtractor = (entry: CriticalItem) => entry.item.id;

export function InsightsScreen() {
  const styles = useStyles();
  const insights = useInsights();

  const header = (
    <View style={styles.headerContent}>
      {insights.isLoading ? (
        <View style={styles.kpiGrid}>
          {[0, 1, 2, 3].map((key) => (
            <View key={key} style={styles.kpiSkeleton}>
              <Skeleton height={72} radius={14} />
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.kpiGrid}>
          <Kpi label="Items tracked" value={String(insights.totalItems)} />
          <Kpi label="Units out, 7 days" value={String(insights.unitsOut7d)} />
          <Kpi label="Low stock" value={String(insights.lowStock)} tone={insights.lowStock > 0 ? 'pending' : 'default'} />
          <Kpi
            label="Out of stock"
            value={String(insights.outOfStock)}
            tone={insights.outOfStock > 0 ? 'failed' : 'default'}
          />
        </View>
      )}
      {insights.isLoading ? null : <ServerCheckCard items={insights.items} />}
      <View style={styles.sectionTitle}>
        <Text variant="heading" accessibilityRole="header">
          Needs restocking
        </Text>
        <Text variant="caption" tone="muted">
          At or below the minimum, soonest to run out first (7-day consumption velocity).
        </Text>
      </View>
    </View>
  );

  return (
    <View style={styles.root}>
      <ScreenHeader title="Low Stock & Insights" meta="Last 7 days, from this device">
        <NetworkSyncBanner />
      </ScreenHeader>
      <FlashList
        data={insights.isLoading ? [] : insights.critical}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        ListHeaderComponent={header}
        ItemSeparatorComponent={Separator}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          insights.isLoading ? null : (
            <EmptyState
              icon="check-circle"
              title="Stock levels are healthy"
              body="Items appear here when they fall to their low-stock threshold."
            />
          )
        }
      />
    </View>
  );
}

function Separator() {
  const styles = useStyles();
  return <View style={styles.separator} />;
}

const useStyles = createStyles((t) => ({
  root: { flex: 1, backgroundColor: t.colors.bg },
  flex: { flex: 1 },
  list: { paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxl },
  separator: { height: t.spacing.sm },
  headerContent: { gap: t.spacing.xl, paddingBottom: t.spacing.md },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm },
  kpi: { flexBasis: '48%', flexGrow: 1, gap: t.spacing.xs },
  kpiSkeleton: { flexBasis: '48%', flexGrow: 1 },
  sectionTitle: { gap: t.spacing.xxs },
  critical: { gap: t.spacing.md },
  criticalTop: { flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.md },
  criticalCount: { alignItems: 'flex-end' },
  velocity: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
}));
