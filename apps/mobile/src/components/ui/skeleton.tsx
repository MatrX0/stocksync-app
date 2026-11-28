import { useEffect } from 'react';
import { View, type DimensionValue } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { createStyles } from '@/theme';

interface SkeletonProps {
  width?: DimensionValue;
  height?: number;
  radius?: number;
}

/** Placeholder block with a slow opacity pulse (static when reduce motion is on). */
export function Skeleton({ width = '100%', height = 14, radius = 6 }: SkeletonProps) {
  const styles = useStyles();
  const reduceMotion = useReducedMotion();
  const opacity = useSharedValue(0.55);

  useEffect(() => {
    if (reduceMotion) return;
    opacity.set(withRepeat(withTiming(1, { duration: 750, easing: Easing.inOut(Easing.quad) }), -1, true));
    return () => cancelAnimation(opacity);
  }, [opacity, reduceMotion]);

  const animated = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View style={[styles.block, { width, height, borderRadius: radius }, animated]} />;
}

/** Card-shaped skeleton matching the inventory row layout. */
export function SkeletonCard() {
  const styles = useStyles();
  return (
    <View style={styles.card} accessibilityLabel="Loading" accessibilityRole="progressbar">
      <View style={styles.row}>
        <View style={styles.lines}>
          <Skeleton width="70%" height={16} />
          <Skeleton width="40%" height={12} />
        </View>
        <Skeleton width={56} height={28} />
      </View>
      <Skeleton height={6} radius={3} />
    </View>
  );
}

export function SkeletonList({ count = 5 }: { count?: number }) {
  const styles = useStyles();
  return (
    <View style={styles.list}>
      {Array.from({ length: count }, (_, index) => (
        <SkeletonCard key={index} />
      ))}
    </View>
  );
}

const useStyles = createStyles((t) => ({
  block: { backgroundColor: t.colors.surfaceRaised },
  card: {
    gap: t.spacing.md,
    padding: t.spacing.lg,
    borderRadius: t.radius.card,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.lg },
  lines: { flex: 1, gap: t.spacing.sm },
  list: { gap: t.spacing.sm, paddingHorizontal: t.spacing.lg },
}));
