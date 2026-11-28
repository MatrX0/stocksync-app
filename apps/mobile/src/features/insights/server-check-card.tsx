import type { Item } from '@stocksync/shared';
import { Pressable, View } from 'react-native';
import { Card, Icon, Skeleton, Text, type IconName, type TextTone } from '@/components/ui';
import { formatCount, formatRelative, plural } from '@/domain/format';
import { STOCK_STATUS_LABEL } from '@/domain/stock';
import type { StockMismatch } from '@/domain/stock-check';
import { syncActions, useServerStockCheck } from '@/hooks';
import { useNow } from '@/lib/use-now';
import { createStyles, type Tone } from '@/theme';

const MAX_ROWS = 4;

function MismatchRow({ m }: { m: StockMismatch }) {
  const styles = useStyles();
  const local = m.localStock === null ? 'not on device' : `${formatCount(m.localStock)} here`;
  const server = m.serverStock === null ? STOCK_STATUS_LABEL[m.serverStatus].toLowerCase() : `${formatCount(m.serverStock)} on server`;
  return (
    <View style={styles.row} accessible accessibilityLabel={`${m.name}: ${local}, ${server}${m.pending ? ', unsynced changes' : ''}`}>
      <Icon name={m.pending ? 'clock' : 'alert-circle'} size={14} color={m.pending ? 'pending' : 'failed'} />
      <Text variant="caption" numberOfLines={1} style={styles.rowName}>
        {m.name}
      </Text>
      <Text variant="monoSmall" tone="muted">
        {local} · {server}
      </Text>
    </View>
  );
}

/**
 * "Does the server agree?" — compares this device's low-stock view with
 * `GET /reports/low-stock`. Local SQLite stays the source of truth for the UI; this card
 * only verifies it (and explains differences caused by unsynced changes).
 */
export function ServerCheckCard({ items }: { items: readonly Item[] }) {
  const styles = useStyles();
  const check = useServerStockCheck(items);
  const now = useNow();

  if (check.state === 'unavailable') return null; // demo session: there is no server

  let icon: IconName = 'server';
  let tone: Tone = 'neutral';
  let textTone: TextTone = 'muted';
  let title = 'Checking with the server';
  let body: string | null = null;

  if (check.state === 'offline') {
    icon = 'cloud-off';
    title = 'Server check paused';
    body = 'Offline: the list above is this device’s own view. It is compared with the server once you reconnect.';
  } else if (check.state === 'error') {
    icon = 'alert-triangle';
    tone = 'failed';
    textTone = 'failed';
    title = 'Server check failed';
    body = check.message;
  } else if (check.state === 'ready') {
    const unexplained = check.mismatches.filter((m) => !m.pending).length;
    const total = check.mismatches.length;
    if (total === 0) {
      icon = 'check-circle';
      tone = 'synced';
      textTone = 'synced';
      title = 'Matches the server';
    } else {
      icon = unexplained > 0 ? 'alert-circle' : 'clock';
      tone = unexplained > 0 ? 'failed' : 'pending';
      textTone = unexplained > 0 ? 'failed' : 'pending';
      title = `${plural(total, 'item differs', 'items differ')} from the server`;
      body =
        unexplained > 0
          ? `${plural(unexplained, 'difference')} not explained by unsynced changes. Sync now to catch up.`
          : 'All explained by changes on this device that have not synced yet.';
    }
  }

  return (
    <Card emphasis={tone === 'failed' ? 'failed' : tone === 'pending' ? 'pending' : 'none'} style={styles.card}>
      <View style={styles.header}>
        <Icon name={icon} size={18} color={tone === 'neutral' ? 'textMuted' : tone} />
        <View style={styles.flex}>
          <Text variant="bodyStrong" tone={textTone === 'muted' ? 'default' : textTone}>
            {title}
          </Text>
          <Text variant="caption" tone="muted">
            {check.state === 'ready'
              ? `Server: ${check.serverLow} low, ${check.serverOut} out · checked ${formatRelative(check.checkedAt, now)}`
              : 'GET /reports/low-stock'}
          </Text>
        </View>
        {check.state === 'ready' || check.state === 'error' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Check again"
            hitSlop={10}
            onPress={() => {
              if (check.state === 'ready' && check.mismatches.some((m) => !m.pending)) void syncActions.syncNow();
              check.refresh();
            }}
            style={styles.refresh}
          >
            <Icon name="refresh-cw" size={16} color="primary" />
          </Pressable>
        ) : null}
      </View>

      {check.state === 'loading' ? <Skeleton height={14} radius={6} /> : null}
      {body ? (
        <Text variant="caption" tone={textTone === 'synced' ? 'muted' : textTone}>
          {body}
        </Text>
      ) : null}
      {check.state === 'ready' && check.mismatches.length > 0 ? (
        <View style={styles.rows}>
          {check.mismatches.slice(0, MAX_ROWS).map((m) => (
            <MismatchRow key={m.itemId} m={m} />
          ))}
          {check.mismatches.length > MAX_ROWS ? (
            <Text variant="caption" tone="muted">
              +{check.mismatches.length - MAX_ROWS} more
            </Text>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const useStyles = createStyles((t) => ({
  card: { gap: t.spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
  flex: { flex: 1, gap: t.spacing.xxs },
  refresh: { width: t.touch.min, height: t.touch.min, alignItems: 'center', justifyContent: 'center', marginRight: -t.spacing.sm },
  rows: { gap: t.spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
  rowName: { flex: 1 },
}));
