import type { SyncStatus } from '@stocksync/shared';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { useMemo } from 'react';
import { Alert, View } from 'react-native';
import {
  Badge,
  Button,
  EmptyState,
  Icon,
  ScreenHeader,
  showToast,
  SkeletonList,
  Text,
  type IconName,
} from '@/components/ui';
import type { SyncEngineStatus } from '@/sync';
import { formatRelative, plural } from '@/domain/format';
import { syncActions, useNetworkStatus, useSyncQueue, type SyncQueueRow } from '@/hooks';
import { haptics } from '@/lib/haptics';
import { useNow } from '@/lib/use-now';
import { createStyles, type Tone } from '@/theme';
import { NetworkSyncBanner } from './network-status-banner';
import { SyncRow } from './sync-row';

type ListRow = { type: 'header'; status: SyncStatus; count: number } | { type: 'entry'; row: SyncQueueRow };

const GROUP_COPY: Record<SyncStatus, { title: string; hint: string; tone: Tone }> = {
  FAILED: { title: 'Failed', hint: 'Needs a decision: retry or discard.', tone: 'failed' },
  IN_PROGRESS: { title: 'Sending', hint: 'On its way to the server.', tone: 'info' },
  PENDING: { title: 'Waiting to sync', hint: 'Saved on this device, sent in order.', tone: 'pending' },
};

const NOTE_ICON: Record<SyncEngineStatus, IconName> = {
  idle: 'check-circle',
  syncing: 'refresh-cw',
  'waiting-retry': 'clock',
  offline: 'wifi-off',
  disabled: 'smartphone',
  'needs-sign-in': 'log-in',
};

function engineNote(args: {
  engineStatus: SyncEngineStatus;
  isOnline: boolean;
  lastError: string | null;
  nextRetryAt: number | null;
  now: number;
}): string {
  const { engineStatus, isOnline, lastError, nextRetryAt, now } = args;
  if (engineStatus === 'disabled') return 'Demo mode: changes stay on this device and are never sent to a server.';
  if (engineStatus === 'needs-sign-in') return lastError ?? 'Sign in again to resume syncing.';
  if (!isOnline) return 'Offline. Everything here is stored safely on this device.';
  if (engineStatus === 'waiting-retry' && nextRetryAt) {
    const seconds = Math.max(1, Math.round((nextRetryAt - now) / 1000));
    return `${lastError ?? 'Sync failed.'} Retrying automatically in ${seconds} s.`;
  }
  if (lastError) return lastError;
  return 'Changes sync automatically when you reconnect, open the app, or tap Sync now.';
}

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

export function SyncQueueScreen() {
  const styles = useStyles();
  const { isOnline } = useNetworkStatus();
  const { isLoading, groups, counts, isSyncing, lastSyncedAt, engineStatus, lastError, nextRetryAt, reconcilePending } =
    useSyncQueue();
  // Tick every second only while a retry countdown is on screen.
  const now = useNow(engineStatus === 'waiting-retry' ? 1_000 : 30_000);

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
  const meta = lastSyncedAt
    ? `Last synced ${formatRelative(lastSyncedAt, now)}`
    : `${plural(total, 'change')} in the local outbox`;

  return (
    <View style={styles.root}>
      <ScreenHeader title="Sync queue" meta={meta}>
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
              title="Outbox is empty"
              body="Stock changes and item edits wait here, in order, until the server confirms them."
            />
          }
        />
      )}

      {/* The tab bar below already handles the bottom safe area. */}
      <View style={styles.footer}>
        {counts.failed > 0 ? (
          <View style={styles.failedActions}>
            {engineStatus !== 'disabled' ? (
              <View style={styles.flex}>
                <Button
                  title={`Retry ${counts.failed}`}
                  accessibilityLabel={`Retry ${plural(counts.failed, 'failed change')}`}
                  variant="secondary"
                  icon="rotate-ccw"
                  onPress={() => {
                    syncActions.retryAllFailed();
                    haptics.success();
                  }}
                />
              </View>
            ) : null}
            <View style={styles.flex}>
              <Button
                title="Discard all"
                accessibilityLabel={`Discard ${plural(counts.failed, 'failed change')}`}
                variant="ghost"
                icon="trash-2"
                onPress={() => confirmDiscardAll(counts.failed)}
              />
            </View>
          </View>
        ) : null}
        {reconcilePending > 0 && engineStatus !== 'disabled' ? (
          <View style={styles.note} accessibilityLiveRegion="polite">
            <Icon name="git-merge" size={16} color="info" />
            <Text variant="caption" tone="info" style={styles.noteText}>
              {isOnline
                ? `Re-syncing ${plural(reconcilePending, 'item')} from the server after a discard.`
                : `${plural(reconcilePending, 'item')} will be re-synced from the server when you reconnect.`}
            </Text>
          </View>
        ) : null}
        {engineStatus === 'disabled' ? null : (
          <Button
            title={isSyncing ? 'Syncing' : isOnline ? 'Sync now' : 'Offline. Sync resumes when you reconnect'}
            icon={isOnline ? 'refresh-cw' : 'cloud-off'}
            size="lg"
            loading={isSyncing}
            disabled={!isOnline || engineStatus === 'needs-sign-in'}
            onPress={() =>
              void syncActions.syncNow().then((report) => {
                if (report.outcome === 'synced' && report.rejected === 0) haptics.success();
                else if (report.outcome !== 'offline') haptics.warning();
              })
            }
          />
        )}
        <View style={styles.note}>
          <Icon name={NOTE_ICON[engineStatus]} size={16} color={lastError ? 'pending' : 'textMuted'} />
          <Text variant="caption" tone={lastError ? 'pending' : 'muted'} style={styles.noteText}>
            {engineNote({ engineStatus, isOnline, lastError, nextRetryAt, now })}
          </Text>
        </View>
      </View>
    </View>
  );
}

function confirmDiscardAll(failed: number) {
  const reconciles = syncActions.discardReconciles();
  Alert.alert(
    `Discard ${plural(failed, 'failed change')}?`,
    `They will never reach the server. Unsynced stock changes are reversed on this device.${
      reconciles ? ' The affected items are then re-synced from the server.' : ''
    }`,
    [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Discard all',
        style: 'destructive',
        onPress: () => {
          const count = syncActions.discardAllFailed();
          haptics.warning();
          showToast(`${plural(count, 'change')} discarded${reconciles ? '. Re-syncing from the server.' : ''}`, {
            tone: 'neutral',
            icon: 'trash-2',
          });
        },
      },
    ],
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
  note: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, minHeight: 36 },
  failedActions: { flexDirection: 'row', gap: t.spacing.sm },
  flex: { flex: 1 },
  noteText: { flex: 1 },
}));
