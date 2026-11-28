import { MovementReasonSchema, type MovementReason, type StockMovement } from '@stocksync/shared';
import { router } from 'expo-router';
import { memo, useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { BottomSheet, Button, Icon, Input, showToast, Text } from '@/components/ui';
import { formatCount, formatDelta, formatRelative } from '@/domain/format';
import { MOVEMENT_REASON_LABEL, STOCK_STATUS_LABEL, STOCK_STATUS_TONE } from '@/domain/stock';
import { QUICK_DELTAS, stockAdjustmentActions, useNetworkStatus, useStockAdjustment } from '@/hooks';
import { haptics } from '@/lib/haptics';
import { useNow } from '@/lib/use-now';
import { createStyles, toneColors, useTheme } from '@/theme';
import { DeltaRuler } from './delta-ruler';

const REASONS = MovementReasonSchema.options;

function parseDelta(text: string): number | null {
  const normalized = text.replace('−', '-').replace(/\s/g, '');
  if (normalized === '' || normalized === '-' || normalized === '+') return 0;
  if (!/^[+-]?\d+$/.test(normalized)) return null;
  return Number(normalized);
}

const QuickDeltaButton = memo(function QuickDeltaButton({ amount }: { amount: number }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={amount > 0 ? `Add ${amount}` : `Remove ${Math.abs(amount)}`}
      onPress={() => {
        haptics.tap();
        stockAdjustmentActions.nudge(amount);
      }}
      style={({ pressed }) => [styles.quick, pressed ? styles.quickPressed : null]}
    >
      <Text variant="monoLarge" tone={amount < 0 ? 'failed' : 'synced'}>
        {formatDelta(amount)}
      </Text>
    </Pressable>
  );
});

function ReasonPill({ reason, selected }: { reason: MovementReason; selected: boolean }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={MOVEMENT_REASON_LABEL[reason]}
      onPress={() => {
        haptics.select();
        stockAdjustmentActions.setReason(reason);
      }}
      style={[styles.reason, selected ? styles.reasonSelected : null]}
    >
      <Text variant="label" tone={selected ? 'primary' : 'default'}>
        {MOVEMENT_REASON_LABEL[reason]}
      </Text>
    </Pressable>
  );
}

function LedgerLine({ movement, now }: { movement: StockMovement; now: number }) {
  const styles = useStyles();
  return (
    <View style={styles.ledgerLine}>
      <Text variant="monoStrong" tone={movement.delta < 0 ? 'failed' : 'synced'} style={styles.ledgerDelta}>
        {formatDelta(movement.delta)}
      </Text>
      <Text variant="label" style={styles.flex}>
        {MOVEMENT_REASON_LABEL[movement.reason]}
      </Text>
      <Text variant="monoSmall" tone="muted">
        {formatRelative(movement.created_at, now)}
      </Text>
      <Icon
        name={movement.synced_at ? 'check' : 'clock'}
        size={14}
        color={movement.synced_at ? 'synced' : 'pending'}
      />
    </View>
  );
}

/**
 * Delta Ledger UX. Users never type a new absolute stock count — they record a signed
 * change with a reason, and see the resulting projection before committing.
 */
export function StockAdjustmentSheet() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { isOnline } = useNetworkStatus();
  const {
    isOpen,
    item,
    delta,
    reason,
    allowNegative,
    preview,
    recentMovements,
    needsNegativeConfirmation,
    canCommit,
    commit,
  } = useStockAdjustment();
  const [text, setText] = useState('');
  const [commitError, setCommitError] = useState<string | null>(null);
  const now = useNow();

  // Adjusting state while rendering (react.dev "storing information from previous renders"),
  // not in an effect: no extra render pass with stale values.
  const [seen, setSeen] = useState({ delta, isOpen });
  if (seen.delta !== delta || seen.isOpen !== isOpen) {
    setSeen({ delta, isOpen });
    // Keep the custom field in step with quick buttons (but don't fight the user's typing).
    if (seen.delta !== delta) {
      setText((previous) => (parseDelta(previous) === delta ? previous : delta === 0 ? '' : String(delta)));
    }
    // A delta change or a fresh sheet starts without a stale error.
    setCommitError(null);
  }

  if (!item || !preview) return null;

  const nextTone = STOCK_STATUS_TONE[preview.nextStatus];
  const nextColor = delta === 0 ? colors.textMuted : toneColors(colors, nextTone).fg;
  const invalidText = parseDelta(text) === null;

  const handleCommit = () => {
    const outcome = commit();
    if (!outcome.ok) {
      haptics.error();
      setCommitError(outcome.message);
      return;
    }
    if (outcome.newStock < 0) haptics.warning();
    else haptics.success();
    const what = `${formatDelta(outcome.movement.delta)} ${MOVEMENT_REASON_LABEL[outcome.movement.reason].toLowerCase()} recorded`;
    showToast(isOnline ? `${what}. Queued for sync.` : `${what} offline. Queued for sync.`, {
      tone: isOnline ? 'synced' : 'pending',
      icon: isOnline ? 'check' : 'cloud-off',
    });
  };

  const commitLabel =
    delta === 0
      ? 'Choose an amount'
      : needsNegativeConfirmation
        ? 'Confirm below-zero stock first'
        : `Record ${formatDelta(delta)} as ${MOVEMENT_REASON_LABEL[reason].toLowerCase()}`;

  return (
    <BottomSheet
      visible={isOpen}
      onClose={stockAdjustmentActions.close}
      title={item.name}
      subtitle={`${item.sku}   min ${item.min_stock_threshold}`}
      footer={
        <View style={styles.footer}>
          {commitError ? (
            <Text variant="caption" tone="failed" accessibilityRole="alert">
              {commitError}
            </Text>
          ) : null}
          <Button title={commitLabel} size="lg" onPress={handleCommit} disabled={!canCommit} haptic={false} />
          <Text variant="caption" tone="muted" align="center">
            {isOnline
              ? 'Saved on this device in one step, then queued for the server.'
              : 'You are offline. Saved on this device and queued for sync.'}
          </Text>
        </View>
      }
    >
      {/* Reading: Current → New */}
      <View style={styles.reading} accessibilityLiveRegion="polite">
        <View style={styles.readingCol}>
          <Text variant="label" tone="muted">
            Current
          </Text>
          <Text variant="gauge">{formatCount(preview.current)}</Text>
        </View>
        <Icon name="arrow-right" size={22} color="textMuted" />
        <View style={[styles.readingCol, styles.readingRight]}>
          <Text variant="label" tone="muted">
            New
          </Text>
          <Text variant="gauge" style={{ color: nextColor }}>
            {formatCount(preview.next)}
          </Text>
        </View>
      </View>

      <DeltaRuler
        current={preview.current}
        delta={delta}
        threshold={item.min_stock_threshold}
        needleTone={delta === 0 ? 'neutral' : nextTone}
      />

      {preview.goesNegative ? (
        <View style={[styles.negative, allowNegative ? styles.negativeConfirmed : null]}>
          <View style={styles.negativeText}>
            <Text variant="bodyStrong" tone="failed">
              Stock would go below zero
            </Text>
            <Text variant="caption" tone="muted">
              Only record this if the shelf really differs from the system. Follow up with an audit count.
            </Text>
          </View>
          <Switch
            accessibilityLabel="Record anyway, below zero"
            value={allowNegative}
            onValueChange={(value) => {
              haptics.select();
              stockAdjustmentActions.setAllowNegative(value);
            }}
            trackColor={{ false: colors.borderStrong, true: colors.failed }}
            thumbColor={colors.surface}
            ios_backgroundColor={colors.borderStrong}
          />
        </View>
      ) : delta !== 0 && preview.nextStatus !== 'healthy' ? (
        <Text variant="caption" tone={preview.nextStatus === 'out' ? 'failed' : 'pending'}>
          {`${STOCK_STATUS_LABEL[preview.nextStatus]} after this change (threshold ${item.min_stock_threshold}).`}
        </Text>
      ) : null}

      {/* Quick deltas: removals left, additions right */}
      <View style={styles.quickGrid}>
        {QUICK_DELTAS.map((amount) => (
          <QuickDeltaButton key={amount} amount={amount} />
        ))}
      </View>

      <View style={styles.customRow}>
        <View style={styles.flex}>
          <Input
            label="Exact change"
            mono
            value={text}
            onChangeText={(next) => {
              setText(next);
              const parsed = parseDelta(next);
              if (parsed !== null) stockAdjustmentActions.setDelta(parsed);
            }}
            placeholder="e.g. -7 or 12"
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
            error={invalidText ? 'Whole numbers only, like -7 or 12.' : undefined}
          />
        </View>
        <View style={styles.customActions}>
          <Button
            title="±"
            variant="secondary"
            accessibilityHint="Flips the change between adding and removing"
            onPress={() => stockAdjustmentActions.setDelta(-delta)}
            disabled={delta === 0}
          />
          <Button title="Clear" variant="ghost" onPress={() => stockAdjustmentActions.setDelta(0)} disabled={delta === 0} />
        </View>
      </View>

      <View style={styles.group}>
        <Text variant="label" tone="muted">
          Reason
        </Text>
        <View accessibilityRole="radiogroup" style={styles.reasons}>
          {REASONS.map((value) => (
            <ReasonPill key={value} reason={value} selected={value === reason} />
          ))}
        </View>
        {preview.reasonConflict ? (
          <Text variant="caption" tone="failed">
            Damage can only remove stock. Use a negative amount or pick another reason.
          </Text>
        ) : null}
      </View>

      {recentMovements.length > 0 ? (
        <View style={styles.group}>
          <Text variant="label" tone="muted">
            Recent movements
          </Text>
          <View style={styles.ledger}>
            {recentMovements.map((movement) => (
              <LedgerLine key={movement.id} movement={movement} now={now} />
            ))}
          </View>
        </View>
      ) : null}

      <Button
        title="Edit item details"
        variant="ghost"
        icon="edit-2"
        onPress={() => {
          stockAdjustmentActions.close();
          router.push({ pathname: '/items/[id]', params: { id: item.id } });
        }}
      />
    </BottomSheet>
  );
}

const useStyles = createStyles((t) => ({
  flex: { flex: 1 },
  footer: { gap: t.spacing.sm },
  reading: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: t.spacing.md },
  readingCol: { gap: t.spacing.xxs },
  readingRight: { alignItems: 'flex-end' },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm },
  quick: {
    flexBasis: '31%',
    flexGrow: 1,
    minHeight: t.touch.large,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: t.radius.control,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surfaceRaised,
  },
  quickPressed: { borderColor: t.colors.primary, backgroundColor: t.colors.primarySoft },
  customRow: { flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm },
  customActions: { flexDirection: 'row', gap: t.spacing.xs, paddingTop: 22 },
  group: { gap: t.spacing.sm },
  reasons: { flexDirection: 'row', gap: t.spacing.sm },
  reason: {
    flex: 1,
    minHeight: t.touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: t.radius.chip,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  reasonSelected: { borderColor: t.colors.primary, backgroundColor: t.colors.primarySoft },
  ledger: {
    borderRadius: t.radius.control,
    borderWidth: 1,
    borderColor: t.colors.border,
    paddingHorizontal: t.spacing.md,
    paddingVertical: t.spacing.xs,
  },
  ledgerLine: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, minHeight: 36 },
  ledgerDelta: { minWidth: 48 },
  negative: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing.md,
    padding: t.spacing.md,
    borderRadius: t.radius.control,
    borderWidth: 1,
    borderColor: t.colors.failed,
    backgroundColor: t.colors.failedSoft,
  },
  negativeConfirmed: { borderStyle: 'dashed' },
  negativeText: { flex: 1, gap: t.spacing.xxs },
}));
