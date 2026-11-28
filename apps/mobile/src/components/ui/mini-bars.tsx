import { View } from 'react-native';
import { createStyles, toneColors, useTheme, type Tone } from '@/theme';

interface MiniBarsProps {
  /** Oldest → newest. */
  values: readonly number[];
  tone?: Tone;
  accessibilityLabel: string;
}

const HEIGHT = 24;

/** Tiny daily bar chart (7-day velocity). Newest bar is full-strength, history is dimmed. */
export function MiniBars({ values, tone = 'neutral', accessibilityLabel }: MiniBarsProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { fg } = toneColors(colors, tone);
  const max = Math.max(...values, 1);

  return (
    <View style={styles.row} accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      {values.map((value, index) => (
        <View
          key={index}
          style={[
            styles.bar,
            {
              height: Math.max(2, (value / max) * HEIGHT),
              backgroundColor: fg,
              opacity: index === values.length - 1 ? 1 : 0.45,
            },
          ]}
        />
      ))}
    </View>
  );
}

const useStyles = createStyles(() => ({
  row: { height: HEIGHT, flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  bar: { width: 5, borderRadius: 1.5 },
}));
