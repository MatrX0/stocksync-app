import { Pressable, View } from 'react-native';
import { haptics } from '@/lib/haptics';
import { createStyles, toneColors, useTheme, type Tone } from '@/theme';
import { Text } from './text';

interface ChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** Optional mono count, colored by `countTone`. */
  count?: number;
  countTone?: Tone;
  accessibilityHint?: string;
}

/** Selectable filter / option pill. 48 pt tall touch target, 36 pt visual. */
export function Chip({ label, selected, onPress, count, countTone = 'neutral', accessibilityHint }: ChipProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const countColor = selected ? colors.primary : toneColors(colors, countTone).fg;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      accessibilityHint={accessibilityHint}
      hitSlop={{ top: 6, bottom: 6 }}
      onPress={() => {
        haptics.select();
        onPress();
      }}
      style={({ pressed }) => [styles.chip, selected ? styles.selected : null, pressed ? styles.pressed : null]}
    >
      <Text variant="label" tone={selected ? 'primary' : 'default'}>
        {label}
      </Text>
      {count === undefined ? null : (
        <View style={styles.count}>
          <Text variant="monoSmall" style={{ color: countColor }}>
            {count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const useStyles = createStyles((t) => ({
  chip: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing.sm,
    paddingHorizontal: t.spacing.md,
    borderRadius: t.radius.chip,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  selected: { borderColor: t.colors.primary, backgroundColor: t.colors.primarySoft },
  pressed: { opacity: 0.7 },
  count: { minWidth: 16, alignItems: 'center' },
}));
