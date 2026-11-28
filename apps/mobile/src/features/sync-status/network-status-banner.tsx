import { router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { formatRelative, plural } from '@/domain/format';
import { useNetworkStatus, useSyncCounts } from '@/hooks';
import { useNow } from '@/lib/use-now';
import { Icon, Text, type IconName, type TextTone } from '@/components/ui';
import type { SyncEngineStatus } from '@/sync';
import { createStyles, toneColors, useTheme, type Tone } from '@/theme';

interface BannerState {
  pill: string;
  pillTone: Tone;
  pillIcon: IconName | null;
  message: string;
  messageTone: TextTone;
  pulsing: boolean;
}

function describe(
  isOnline: boolean,
  counts: {
    pending: number;
    inProgress: number;
    failed: number;
    isSyncing: boolean;
    lastSyncedAt: number | null;
    engineStatus: SyncEngineStatus;
  },
  now: number,
): BannerState {
  const waiting = counts.pending + counts.inProgress;
  if (counts.engineStatus === 'disabled') {
    return {
      pill: 'Local only',
      pillTone: 'neutral',
      pillIcon: 'smartphone',
      message: waiting > 0 ? `Demo mode: ${plural(waiting, 'change')} kept on this device` : 'Demo mode: nothing is sent',
      messageTone: 'muted',
      pulsing: false,
    };
  }
  if (counts.engineStatus === 'needs-sign-in') {
    return {
      pill: 'Signed out',
      pillTone: 'pending',
      pillIcon: 'log-in',
      message: 'Sign in again to sync',
      messageTone: 'pending',
      pulsing: false,
    };
  }
  if (isOnline && (counts.isSyncing || counts.inProgress > 0)) {
    return {
      pill: 'Syncing',
      pillTone: 'info',
      pillIcon: null,
      message: counts.inProgress > 0 ? `Sending ${plural(counts.inProgress, 'change')}` : 'Checking for updates',
      messageTone: 'default',
      pulsing: true,
    };
  }
  if (!isOnline) {
    return {
      pill: 'Offline',
      pillTone: 'neutral',
      pillIcon: 'wifi-off',
      message: waiting > 0 ? `${plural(waiting, 'change')} saved on this device` : 'Changes are saved on this device',
      messageTone: waiting > 0 ? 'pending' : 'muted',
      pulsing: false,
    };
  }
  if (counts.failed > 0) {
    return {
      pill: 'Online',
      pillTone: 'synced',
      pillIcon: null,
      message: `${plural(counts.failed, 'change')} failed to sync`,
      messageTone: 'failed',
      pulsing: false,
    };
  }
  if (waiting > 0) {
    return {
      pill: 'Online',
      pillTone: 'synced',
      pillIcon: null,
      message: `${plural(waiting, 'change')} waiting to sync`,
      messageTone: 'pending',
      pulsing: false,
    };
  }
  return {
    pill: 'Online',
    pillTone: 'synced',
    pillIcon: null,
    message: counts.lastSyncedAt
      ? `All changes synced ${formatRelative(counts.lastSyncedAt, now)}`
      : 'Nothing waiting to sync',
    messageTone: 'muted',
    pulsing: false,
  };
}

function PulseDot({ color, pulsing }: { color: string; pulsing: boolean }) {
  const styles = useStyles();
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!pulsing || reduceMotion) {
      cancelAnimation(progress);
      progress.set(0);
      return;
    }
    progress.set(withRepeat(withTiming(1, { duration: 1100, easing: Easing.out(Easing.quad) }), -1, false));
    return () => cancelAnimation(progress);
  }, [pulsing, reduceMotion, progress]);

  const ring = useAnimatedStyle(() => ({
    opacity: 0.6 * (1 - progress.get()),
    transform: [{ scale: 1 + progress.get() * 1.6 }],
  }));

  return (
    <View style={styles.dotWrap}>
      <Animated.View style={[styles.dotRing, { backgroundColor: color }, ring]} />
      <View style={[styles.dot, { backgroundColor: color }]} />
    </View>
  );
}

/**
 * Persistent connectivity (NetInfo + simulated-offline switch) and live outbox status
 * from `sync_queue`. Tapping it opens the Sync Queue tab.
 * `compact` is the single-pill variant used over the camera.
 */
export function NetworkSyncBanner({ variant = 'full' }: { variant?: 'full' | 'compact' }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { isOnline } = useNetworkStatus();
  const counts = useSyncCounts();
  const now = useNow();
  const state = describe(isOnline, counts, now);
  const pill = toneColors(colors, state.pillTone);

  const pillView = (
    <View style={[styles.pill, { backgroundColor: pill.bg }]}>
      {state.pillIcon ? (
        <Icon name={state.pillIcon} size={13} color="textMuted" />
      ) : (
        <PulseDot color={pill.fg} pulsing={state.pulsing} />
      )}
      <Text variant="label" style={{ color: state.pillTone === 'neutral' ? colors.text : pill.fg }}>
        {state.pill}
      </Text>
    </View>
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${state.pill}. ${state.message}`}
      accessibilityHint="Opens the sync queue"
      accessibilityLiveRegion="polite"
      onPress={() => router.navigate('/sync')}
      style={({ pressed }) => [
        variant === 'full' ? styles.banner : styles.compact,
        pressed ? styles.pressed : null,
      ]}
    >
      {pillView}
      {variant === 'full' ? (
        <>
          <Text variant="label" tone={state.messageTone} numberOfLines={1} style={styles.message}>
            {state.message}
          </Text>
          <Icon name="chevron-right" size={16} color="textMuted" />
        </>
      ) : null}
    </Pressable>
  );
}

const useStyles = createStyles((t) => ({
  banner: {
    minHeight: t.touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing.md,
    paddingHorizontal: t.spacing.sm,
    paddingRight: t.spacing.md,
    borderRadius: t.radius.control + 2,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  compact: { minHeight: t.touch.min, justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing.sm - 2,
    paddingHorizontal: t.spacing.sm + 2,
    paddingVertical: t.spacing.xs + 1,
    borderRadius: t.radius.pill,
  },
  message: { flex: 1 },
  dotWrap: { width: 8, height: 8, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotRing: { position: 'absolute', width: 8, height: 8, borderRadius: 4 },
}));
