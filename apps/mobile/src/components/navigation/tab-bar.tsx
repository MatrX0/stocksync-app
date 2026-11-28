import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, Text, type IconName } from '@/components/ui';
import { useSyncCounts } from '@/hooks';
import { haptics } from '@/lib/haptics';
import { createStyles } from '@/theme';

interface TabMeta {
  label: string;
  icon: IconName;
}

const TABS: Record<string, TabMeta> = {
  index: { label: 'Stock', icon: 'package' },
  insights: { label: 'Low stock', icon: 'trending-down' },
  scan: { label: 'Scan', icon: 'maximize' },
  sync: { label: 'Sync', icon: 'refresh-cw' },
  settings: { label: 'Settings', icon: 'sliders' },
};

function SyncBadge() {
  const styles = useStyles();
  const { pending, inProgress, failed } = useSyncCounts();
  const count = failed > 0 ? failed : pending + inProgress;
  if (count === 0) return null;
  return (
    <View style={[styles.badge, failed > 0 ? styles.badgeFailed : styles.badgePending]}>
      <Text variant="monoSmall" style={styles.badgeText}>
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  );
}

/**
 * Bottom tab bar. The scanner — the most frequent action — is the raised center button,
 * sitting where the thumb rests.
 */
export function AppTabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]} accessibilityRole="tablist">
      {state.routes.map((route, index) => {
        const meta = TABS[route.name];
        if (!meta) return null;
        const focused = state.index === index;

        const onPress = () => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (route.name === 'scan') haptics.press();
          else haptics.select();
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        };

        if (route.name === 'scan') {
          return (
            <View key={route.key} style={styles.slot}>
              <Pressable
                accessibilityRole="tab"
                accessibilityLabel="Scan barcode"
                accessibilityState={{ selected: focused }}
                onPress={onPress}
                style={({ pressed }) => [styles.scanButton, pressed ? styles.scanPressed : null]}
              >
                <Icon name={meta.icon} size={26} color="onPrimary" />
              </Pressable>
            </View>
          );
        }

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={meta.label}
            accessibilityState={{ selected: focused }}
            onPress={onPress}
            style={({ pressed }) => [styles.slot, styles.tab, pressed ? styles.tabPressed : null]}
          >
            <View style={[styles.indicator, focused ? styles.indicatorActive : null]} />
            <View>
              <Icon name={meta.icon} size={22} color={focused ? 'text' : 'textMuted'} />
              {route.name === 'sync' ? <SyncBadge /> : null}
            </View>
            <Text variant="caption" tone={focused ? 'default' : 'muted'}>
              {meta.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = createStyles((t) => ({
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingTop: 0,
    backgroundColor: t.colors.surface,
    borderTopWidth: 1,
    borderTopColor: t.colors.border,
  },
  slot: { flex: 1, alignItems: 'center' },
  tab: { minHeight: 58, justifyContent: 'center', gap: t.spacing.xs, paddingBottom: t.spacing.xs },
  tabPressed: { opacity: 0.6 },
  indicator: { position: 'absolute', top: 0, height: 2, width: 28, borderRadius: 1 },
  indicatorActive: { backgroundColor: t.colors.primary },
  scanButton: {
    width: 62,
    height: 62,
    marginTop: -18,
    marginBottom: t.spacing.xs,
    borderRadius: 31,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.colors.primary,
    borderWidth: 4,
    borderColor: t.colors.bg,
  },
  scanPressed: { backgroundColor: t.colors.primaryPressed, transform: [{ scale: 0.96 }] },
  badge: {
    position: 'absolute',
    top: -6,
    right: -12,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: t.colors.surface,
  },
  badgePending: { backgroundColor: t.colors.pending },
  badgeFailed: { backgroundColor: t.colors.failed },
  badgeText: { color: t.colors.bg, fontSize: 10, lineHeight: 12 },
}));
