import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '@/theme';

export const FRAME = { width: 280, height: 180 } as const;
const CORNER = 28;
const STROKE = 4;

/**
 * Dimmed mask with a clear scan window, corner guides and a sweeping scan line.
 * The line is the only ambient motion on the screen; it stops while `paused` and
 * holds still when the system asks to reduce motion.
 */
export function Viewfinder({ paused, tint, below }: { paused: boolean; tint: string; below?: ReactNode }) {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotion();
  const sweep = useSharedValue(0.5);

  useEffect(() => {
    if (paused || reduceMotion) {
      cancelAnimation(sweep);
      sweep.set(withTiming(0.5, { duration: 200 }));
      return;
    }
    sweep.set(0);
    sweep.set(withRepeat(withTiming(1, { duration: 1700, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => cancelAnimation(sweep);
  }, [paused, reduceMotion, sweep]);

  const line = useAnimatedStyle(() => ({ transform: [{ translateY: sweep.get() * (FRAME.height - 2) }] }));

  const corner = (position: object) => <View style={[styles.corner, { borderColor: tint }, position]} />;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <View style={[styles.mask, { backgroundColor: colors.cameraChrome }]} />
      <View style={styles.middle} pointerEvents="none">
        <View style={[styles.mask, { backgroundColor: colors.cameraChrome }]} />
        <View style={styles.frame}>
          {corner(styles.topLeft)}
          {corner(styles.topRight)}
          {corner(styles.bottomLeft)}
          {corner(styles.bottomRight)}
          <Animated.View style={[styles.line, { backgroundColor: tint, shadowColor: tint }, line]} />
        </View>
        <View style={[styles.mask, { backgroundColor: colors.cameraChrome }]} />
      </View>
      <View style={[styles.mask, styles.bottomMask, { backgroundColor: colors.cameraChrome }]} pointerEvents="box-none">
        {below}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mask: { flex: 1 },
  bottomMask: { flex: 1.35 },
  middle: { flexDirection: 'row', height: FRAME.height },
  frame: { width: FRAME.width, height: FRAME.height },
  corner: { position: 'absolute', width: CORNER, height: CORNER },
  topLeft: { top: 0, left: 0, borderTopWidth: STROKE, borderLeftWidth: STROKE, borderTopLeftRadius: 10 },
  topRight: { top: 0, right: 0, borderTopWidth: STROKE, borderRightWidth: STROKE, borderTopRightRadius: 10 },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: STROKE, borderLeftWidth: STROKE, borderBottomLeftRadius: 10 },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: STROKE, borderRightWidth: STROKE, borderBottomRightRadius: 10 },
  line: {
    position: 'absolute',
    left: 12,
    right: 12,
    top: 0,
    height: 2,
    borderRadius: 1,
    shadowOpacity: 0.9,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
  },
});
