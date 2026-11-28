import { View } from 'react-native';
import { stockGauge, STOCK_STATUS_TONE, type StockStatus } from '@/domain/stock';
import { createStyles, toneColors, useTheme } from '@/theme';

interface StockBarProps {
  current: number;
  threshold: number;
  status: StockStatus;
}

/**
 * Stock level gauge. Full width = 3× the low-stock threshold, so the threshold tick
 * sits at the same spot on every card and levels are comparable at a glance.
 */
export function StockBar({ current, threshold, status }: StockBarProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const gauge = stockGauge({ current_stock: current, min_stock_threshold: threshold });
  const { fg } = toneColors(colors, STOCK_STATUS_TONE[status]);

  return (
    <View
      style={styles.track}
      accessibilityRole="progressbar"
      accessibilityLabel={`Stock level ${current}, low-stock threshold ${threshold}`}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(gauge.fill * 100) }}
    >
      <View style={[styles.fill, { width: `${gauge.fill * 100}%`, backgroundColor: fg }]} />
      <View style={[styles.tick, { left: `${gauge.threshold * 100}%` }]} />
    </View>
  );
}

const useStyles = createStyles((t) => ({
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: t.colors.surfaceRaised,
    overflow: 'visible',
    justifyContent: 'center',
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 3 },
  tick: {
    position: 'absolute',
    width: 2,
    height: 12,
    marginLeft: -1,
    borderRadius: 1,
    backgroundColor: t.colors.textMuted,
  },
}));
