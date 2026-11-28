import { memo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { Button, Card, Icon, showToast, Text, type IconName } from '@/components/ui';
import { formatClock } from '@/domain/format';
import { SyncEntryBusyError, syncActions, type FailureKind, type SyncQueueRow } from '@/hooks';
import { createStyles, useTheme } from '@/theme';

const STATUS_ICON = { PENDING: 'clock', FAILED: 'alert-triangle' } as const;

const FAILURE_ICON: Record<FailureKind, IconName> = {
  rejected: 'x-octagon',
  exhausted: 'cloud-off',
  invalid: 'alert-octagon',
  retrying: 'wifi-off',
};

function discardMessage(row: SyncQueueRow, reconciles: boolean): string {
  const { entry, summary } = row;
  const resync = reconciles ? ' The item is then re-synced from the server, so this device matches it again.' : '';
  if (entry.entity_type === 'MOVEMENT') {
    return `${summary.delta} on ${summary.title} will never reach the server and is reversed on this device.${resync}`;
  }
  if (entry.action === 'CREATE') {
    return reconciles
      ? `${summary.title} will never reach the server. If the server does not have this item, it is removed from this device once nothing else is queued for it.`
      : `${summary.title} will never reach the server. The copy on this device stays.`;
  }
  return reconciles
    ? `This edit will never reach the server.${resync}`
    : 'This edit will never reach the server. The copy on this device stays as it is.';
}

function confirmDiscard(row: SyncQueueRow) {
  const reconciles = syncActions.discardReconciles();
  Alert.alert('Discard this change?', discardMessage(row, reconciles), [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          try {
            const result = syncActions.discard(row.entry.id);
            showToast(result.reconciles ? 'Discarded. Re-syncing the item from the server.' : 'Change discarded', {
              tone: 'neutral',
              icon: result.reconciles ? 'refresh-cw' : 'trash-2',
            });
          } catch (error) {
            const message =
              error instanceof SyncEntryBusyError
                ? 'This change is being sent right now. Try again in a moment.'
                : 'The change could not be discarded.';
            showToast(message, { tone: 'failed', icon: 'alert-triangle' });
          }
        },
      },
  ]);
}

/** One outbox entry: summary, status, error callout, actions and the raw payload. */
export const SyncRow = memo(function SyncRow({ row }: { row: SyncQueueRow }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const { entry, summary, failure } = row;
  const failed = entry.status === 'FAILED';
  const inProgress = entry.status === 'IN_PROGRESS';

  return (
    <Card emphasis={failed ? 'failed' : 'none'} style={styles.card}>
      <View style={styles.header}>
        <View style={styles.statusIcon}>
          {inProgress ? (
            <ActivityIndicator size="small" color={colors.info} />
          ) : (
            <Icon name={failed ? STATUS_ICON.FAILED : STATUS_ICON.PENDING} size={18} color={failed ? 'failed' : 'pending'} />
          )}
        </View>
        <View style={styles.headerText}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {summary.title}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {summary.detail}
          </Text>
        </View>
        {summary.delta ? (
          <Text variant="monoLarge" tone={summary.deltaTone === 'failed' ? 'failed' : 'synced'}>
            {summary.delta}
          </Text>
        ) : null}
      </View>

      <View style={styles.metaRow}>
        <Text variant="monoSmall" tone="muted">
          {entry.entity_type}/{entry.action}
        </Text>
        <Text variant="monoSmall" tone="muted">
          queued {formatClock(entry.created_at)}
        </Text>
        {entry.retry_count > 0 ? (
          <Text variant="monoSmall" tone={failed ? 'failed' : 'pending'}>
            attempts {entry.retry_count}
          </Text>
        ) : null}
      </View>

      {entry.last_error ? (
        <View
          style={[styles.callout, failed ? styles.calloutFailed : styles.calloutPending]}
          accessible
          accessibilityLabel={`${failure?.label ?? 'Error'}. Server said: ${entry.last_error}. ${failure?.advice ?? ''}`}
        >
          <Icon name={FAILURE_ICON[failure?.kind ?? 'rejected']} size={16} color={failed ? 'failed' : 'pending'} />
          <View style={styles.calloutText}>
            {failure ? (
              <Text variant="label" tone={failed ? 'failed' : 'pending'}>
                {failure.label}
              </Text>
            ) : null}
            {/* The exact error the server (or this device) recorded, verbatim and selectable. */}
            <Text variant="monoSmall" tone={failed ? 'failed' : 'pending'} selectable>
              {entry.last_error}
            </Text>
            {failure && failed ? (
              <Text variant="caption" tone="muted">
                {failure.advice}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}

      {expanded ? (
        <View style={styles.payload}>
          <Text variant="monoSmall" selectable>
            {summary.payloadJson}
          </Text>
        </View>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={expanded ? 'Hide payload' : 'Show payload'}
          onPress={() => setExpanded((open) => !open)}
          style={styles.payloadToggle}
          hitSlop={8}
        >
          <Icon name={expanded ? 'chevron-up' : 'code'} size={16} color="textMuted" />
          <Text variant="label" tone="muted">
            {expanded ? 'Hide payload' : 'Payload'}
          </Text>
        </Pressable>
        <View style={styles.spacer} />
        {inProgress ? null : (
          <Button title="Discard" variant="ghost" onPress={() => confirmDiscard(row)} />
        )}
        {failed ? (
          <Button title="Retry" variant="secondary" icon="rotate-ccw" onPress={() => syncActions.retry(entry.id)} />
        ) : null}
      </View>
    </Card>
  );
});

const useStyles = createStyles((t) => ({
  card: { gap: t.spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
  statusIcon: { width: 24, alignItems: 'center' },
  headerText: { flex: 1, gap: t.spacing.xxs },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.md, paddingLeft: 36 },
  callout: {
    flexDirection: 'row',
    gap: t.spacing.sm,
    padding: t.spacing.md,
    borderRadius: t.radius.control,
  },
  calloutFailed: { backgroundColor: t.colors.failedSoft },
  calloutPending: { backgroundColor: t.colors.pendingSoft },
  calloutText: { flex: 1, gap: t.spacing.xxs },
  payload: {
    padding: t.spacing.md,
    borderRadius: t.radius.control,
    backgroundColor: t.colors.bg,
    borderWidth: 1,
    borderColor: t.colors.border,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
  payloadToggle: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs, minHeight: t.touch.min },
  spacer: { flex: 1 },
}));
