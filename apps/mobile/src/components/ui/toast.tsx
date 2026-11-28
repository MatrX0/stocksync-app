import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { createStyles, toneColors, useTheme, type Tone } from '@/theme';
import { Icon, type IconName } from './icon';
import { Text } from './text';

interface ToastMessage {
  id: number;
  message: string;
  tone: Tone;
  icon: IconName;
}

const useToastStore = create<{ current: ToastMessage | null }>(() => ({ current: null }));
let nextId = 1;

/** Shows a short confirmation that names exactly what happened ("−5 recorded"). */
export function showToast(message: string, options: { tone?: Tone; icon?: IconName } = {}): void {
  useToastStore.setState({
    current: { id: nextId++, message, tone: options.tone ?? 'synced', icon: options.icon ?? 'check' },
  });
}

/** Mount once, above the tab bar. */
export function ToastHost({ bottomOffset = 96 }: { bottomOffset?: number }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const current = useToastStore((s) => s.current);

  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => {
      useToastStore.setState((s) => (s.current?.id === current.id ? { current: null } : s));
    }, 2600);
    return () => clearTimeout(timer);
  }, [current]);

  // The host stays mounted so the exiting animation can play.
  return (
    <View pointerEvents="none" style={[styles.host, { bottom: insets.bottom + bottomOffset }]}>
      {current ? (
        <Animated.View
          key={current.id}
          entering={FadeInDown.duration(180)}
          exiting={FadeOutDown.duration(160)}
          style={styles.toast}
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
        >
          <Icon name={current.icon} size={18} rawColor={toneColors(colors, current.tone).fg} />
          <Text variant="bodyStrong" style={styles.text}>
            {current.message}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const useStyles = createStyles((t) => ({
  host: { position: 'absolute', left: t.spacing.lg, right: t.spacing.lg, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing.sm,
    maxWidth: 420,
    paddingHorizontal: t.spacing.lg,
    paddingVertical: t.spacing.md,
    borderRadius: t.radius.control + 2,
    backgroundColor: t.colors.surfaceRaised,
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    ...t.elevation.overlay,
  },
  text: { flexShrink: 1 },
}));
