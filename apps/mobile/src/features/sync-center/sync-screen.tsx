import type { SyncStatus } from '@stocksync/shared';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { useMemo } from 'react';
import { View } from 'react-native';
import { Badge, Button, EmptyState, NetworkSyncBanner, ScreenHeader, SkeletonList, Text } from '@/components/ui';
import { formatRelative, plural } from '@/domain/format';
import { syncActions, useNetworkStatus, useSyncQueue, type SyncQueueRow } from '@/hooks';
import { haptics } from '@/lib/haptics';
import { useNow } from '@/lib/use-now';
import { createStyles, type Tone } from '@/theme';
import { SyncRow } from './sync-row';

type ListRow = { type: 'header'; status: SyncStatus; count: number } | { type: 'entry'; row: SyncQueueRow };

const GROUP_COPY: Record<SyncStatus, { title: string; hint: string; tone: Tone }> = {
  FAILED: { title: 'Failed', hint: 'Needs a decision: retry or discard.', tone: 'failed' },
  IN_PROGRESS: { title: 'Sending', hint: 'On its way to the server.', tone: 'info' },
  PENDING: { title: 'Waiting to sync', hint: 'Saved on this device, sent in order.', tone: 'pending' },
};

function GroupHeader({ status, count }: { status: SyncStatus; count: number }) {
  const styles = useStyles();
  const copy = GROUP_COPY[status];
  return (
    <View style={styles.groupHeader} accessibilityRole="header">
      <View style={styles.groupTitle}>
        <Text variant="heading">{copy.title}</Text>
        <Badge label={String(count)} tone={copy.tone} mono />
      </View>
      <Text variant="caption" tone="muted">
        {copy.hint}
      </Text>
    </View>
  );
}

const renderItem: ListRenderItem<ListRow> = ({ item }) =>
  item.type === 'header' ? <GroupHeader status={item.status} count={item.count} /> : <SyncRow row={item.row} />;

const keyExtractor = (row: ListRow) => (row.type === 'header' ? `header-${row.status}` : row.row.entry.id);
const getItemType = (row: ListRow) => row.type;

export function SyncScreen() {
  const styles = useStyles();
  const now = useNow();
  const { isOnline } = useNetworkStatus();
  const { isLoading, groups, counts, isSyncing, lastSyncedAt } = useSyncQueue();

  const rows = useMemo<ListRow[]>(
    () =>
      groups.flatMap((group) =>
        group.rows.length === 0
          ? []
          : [
              { type: 'header' as const, status: group.status, count: group.rows.length },
              ...group.rows.map((row) => ({ type: 'entry' as const, row })),
            ],
      ),
    [groups],
  );

  const total = counts.pending + counts.inProgress + counts.failed;
  const meta = lastSyncedAt ? `Last synced ${formatRelative(lastSyncedAt, now)}` : 'Not synced yet';

  const syncAll = async () => {
    const result = await syncActions.syncAll();
    if (result.status === 'done') {
      if (result.failed > 0) haptics.warning();
      else haptics.success();
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Sync" meta={meta}>
        <NetworkSyncBanner />
      </ScreenHeader>

      {isLoading ? (
        <SkeletonList count={4} />
      ) : (
        <FlashList
          data={rows}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          getItemType={getItemType}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={Separator}
          ListEmptyComponent={
            <EmptyState
              icon="check-circle"
              title="Everything is synced"
              body="Stock changes and item edits wait here until the server confirms them."
            />
          }
        />
      )}

      {total > 0 ? (
        // The tab bar below already handles the bottom safe area.
        <View style={styles.footer}>
          {counts.failed > 0 && isOnline ? (
            <Button
              title={`Retry ${plural(counts.failed, 'failed change')}`}
              variant="secondary"
              icon="rotate-ccw"
              onPress={syncActions.retryAllFailed}
            />
          ) : null}
          <Button
            title={
              !isOnline
                ? 'Offline. Sync resumes when you reconnect'
                : isSyncing
                  ? 'Syncing'
                  : counts.pending > 0
                    ? `Sync all now (${counts.pending})`
                    : 'Nothing waiting to sync'
            }
            icon={isOnline ? 'upload-cloud' : 'cloud-off'}
            size="lg"
            loading={isSyncing}
            disabled={!isOnline || counts.pending === 0}
            onPress={() => void syncAll()}
          />
        </View>
      ) : null}
    </View>
  );
}

function Separator() {
  const styles = useStyles();
  return <View style={styles.separator} />;
}

const useStyles = createStyles((t) => ({
  root: { flex: 1, backgroundColor: t.colors.bg },
  list: { paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxl },
  separator: { height: t.spacing.sm },
  groupHeader: { gap: t.spacing.xxs, paddingTop: t.spacing.md, paddingBottom: t.spacing.xs },
  groupTitle: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
  footer: {
    gap: t.spacing.sm,
    paddingHorizontal: t.spacing.lg,
    paddingVertical: t.spacing.md,
    borderTopWidth: 1,
    borderTopColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
}));
