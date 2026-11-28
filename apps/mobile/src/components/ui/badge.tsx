import { View } from 'react-native';
import { createStyles, toneColors, useTheme, type Tone } from '@/theme';
import { Text } from './text';

interface BadgeProps {
  label: string;
  tone?: Tone;
  /** Leading status dot. */
  dot?: boolean;
  /** Render the label in mono (counts, codes). */
  mono?: boolean;
}

/** Compact status label. Color always encodes state (see tokens.ts). */
export function Badge({ label, tone = 'neutral', dot = false, mono = false }: BadgeProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { fg, bg } = toneColors(colors, tone);
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {dot ? <View style={[styles.dot, { backgroundColor: fg }]} /> : null}
      <Text variant={mono ? 'monoSmall' : 'label'} style={{ color: fg }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const useStyles = createStyles((t) => ({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: t.spacing.xs,
    paddingHorizontal: t.spacing.sm,
    paddingVertical: t.spacing.xxs,
    borderRadius: t.radius.chip,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
}));
