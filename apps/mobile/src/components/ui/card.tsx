import type { ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { createStyles } from '@/theme';

interface CardProps {
  children: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** Tinted border for cards that need attention (e.g. failed sync). */
  emphasis?: 'none' | 'failed' | 'pending';
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Card({
  children,
  onPress,
  onLongPress,
  accessibilityLabel,
  accessibilityHint,
  emphasis = 'none',
  padded = true,
  style,
}: CardProps) {
  const styles = useStyles();
  const base = [styles.card, padded ? styles.padded : null, emphasis !== 'none' ? styles[emphasis] : null, style];

  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [base, pressed ? styles.pressed : null]}
    >
      {children}
    </Pressable>
  );
}

const useStyles = createStyles((t) => ({
  card: {
    backgroundColor: t.colors.surface,
    borderRadius: t.radius.card,
    borderWidth: 1,
    borderColor: t.colors.border,
    ...t.elevation.raised,
  },
  padded: { padding: t.spacing.lg },
  pressed: { backgroundColor: t.colors.surfaceRaised },
  failed: { borderColor: t.colors.failed },
  pending: { borderColor: t.colors.pending },
}));
