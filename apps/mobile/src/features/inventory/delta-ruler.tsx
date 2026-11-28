import { memo, useEffect, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '@/components/ui';
import { createStyles, toneColors, useTheme, type Tone } from '@/theme';

const SPACING = 8;

interface DeltaRulerProps {
  current: number;
  delta: number;
  threshold: number;
  needleTone: Tone;
}

/**
 * Physical-gauge ruler. Each tick is one unit of stock centered on the current count.
 * Ticks at or below the low-stock threshold are amber, at or below zero crimson, so the
 * needle visibly crosses into the danger zone as the delta grows.
 */
export const DeltaRuler = memo(function DeltaRuler({ current, delta, threshold, needleTone }: DeltaRulerProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);

  const half = Math.floor(width / 2 / SPACING);
  const center = width / 2;
  const clamped = Math.max(-half, Math.min(half, delta));
  const offset = useSharedValue(0);

  useEffect(() => {
    const target = clamped * SPACING;
    offset.set(reduceMotion ? withTiming(target, { duration: 0 }) : withSpring(target, { damping: 18, stiffness: 240 }));
  }, [clamped, reduceMotion, offset]);

  const needle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));

  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    setWidth((prev) => (prev === next ? prev : next));
  };

  const ticks = [];
  if (width > 0) {
    for (let step = -half; step <= half; step++) {
      const value = current + step;
      const major = value % 10 === 0;
      const mid = !major && value % 5 === 0;
      const zone = value <= 0 ? colors.failed : value <= threshold ? colors.pending : colors.borderStrong;
      ticks.push(
        <View
          key={value}
          style={[
            styles.tick,
            {
              left: center + step * SPACING - 0.5,
              height: major ? 18 : mid ? 12 : 7,
              backgroundColor: zone,
              opacity: major ? 1 : 0.7,
            },
          ]}
        />,
      );
      if (major && Math.abs(step) < half - 1) {
        ticks.push(
          <Text
            key={`label-${value}`}
            variant="monoSmall"
            tone="muted"
            style={[styles.label, { left: center + step * SPACING - 20 }]}
          >
            {value}
          </Text>,
        );
      }
    }
  }

  const needleColor = toneColors(colors, needleTone).fg;
  const outOfRange = delta !== clamped;

  return (
    <View
      style={styles.root}
      onLayout={onLayout}
      accessibilityRole="adjustable"
      accessibilityLabel={`Stock gauge from ${current} to ${current + delta}`}
    >
      {ticks}
      <View style={[styles.currentMark, { left: center - 1 }]} />
      <Animated.View style={[styles.needle, { left: center - 1.5, backgroundColor: needleColor }, needle]}>
        <View style={[styles.needleCap, { backgroundColor: needleColor }]} />
      </Animated.View>
      {outOfRange ? (
        <Text
          variant="monoSmall"
          style={[styles.edge, delta < 0 ? styles.edgeLeft : styles.edgeRight, { color: needleColor }]}
        >
          {delta < 0 ? '◀' : '▶'}
        </Text>
      ) : null}
    </View>
  );
});

const useStyles = createStyles((t) => ({
  root: { height: 56, overflow: 'hidden' },
  tick: { position: 'absolute', top: 10, width: 1, borderRadius: 0.5 },
  label: { position: 'absolute', top: 32, width: 40, textAlign: 'center' },
  currentMark: { position: 'absolute', top: 0, width: 2, height: 30, backgroundColor: t.colors.textMuted, opacity: 0.6 },
  needle: { position: 'absolute', top: 2, width: 3, height: 30, borderRadius: 1.5 },
  needleCap: { position: 'absolute', top: -2, left: -3.5, width: 10, height: 10, borderRadius: 5 },
  edge: { position: 'absolute', top: 10 },
  edgeLeft: { left: 0 },
  edgeRight: { right: 0 },
}));
