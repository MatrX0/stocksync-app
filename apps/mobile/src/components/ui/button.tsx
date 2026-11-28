import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { haptics } from '@/lib/haptics';
import { createStyles, useTheme } from '@/theme';
import { Icon, type IconName } from './icon';
import { Text, type TextTone } from './text';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /** md = 48 pt, lg = 56 pt (primary actions in the thumb zone). */
  size?: 'md' | 'lg';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  /** Fires a selection haptic on press (default true). */
  haptic?: boolean;
  /** Spoken label when the visible title is abbreviated (defaults to the title). */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  fullWidth?: boolean;
}

const LABEL_TONE: Record<ButtonVariant, TextTone> = {
  primary: 'onPrimary',
  secondary: 'default',
  ghost: 'primary',
  danger: 'failed',
};

const ICON_COLOR = { primary: 'onPrimary', secondary: 'text', ghost: 'primary', danger: 'failed' } as const;

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  loading = false,
  disabled = false,
  haptic = true,
  accessibilityLabel,
  accessibilityHint,
  fullWidth = false,
}: ButtonProps) {
  const styles = useStyles();
  const theme = useTheme();
  const inactive = disabled || loading;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={() => {
        if (haptic) haptics.select();
        onPress();
      }}
      style={({ pressed }) => [
        styles.base,
        size === 'lg' ? styles.large : styles.medium,
        styles[variant],
        pressed ? styles[`${variant}Pressed`] : null,
        inactive ? styles.inactive : null,
        fullWidth ? styles.fullWidth : null,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? theme.colors.onPrimary : theme.colors.text} />
      ) : (
        <View style={styles.content}>
          {icon ? <Icon name={icon} size={18} color={ICON_COLOR[variant]} /> : null}
          <Text variant="bodyStrong" tone={LABEL_TONE[variant]} numberOfLines={1}>
            {title}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const useStyles = createStyles((t) => ({
  base: {
    borderRadius: t.radius.control,
    paddingHorizontal: t.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  medium: { minHeight: t.touch.min },
  large: { minHeight: t.touch.large },
  fullWidth: { alignSelf: 'stretch' },
  content: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
  primary: { backgroundColor: t.colors.primary },
  primaryPressed: { backgroundColor: t.colors.primaryPressed },
  secondary: { backgroundColor: t.colors.surface, borderColor: t.colors.borderStrong },
  secondaryPressed: { backgroundColor: t.colors.surfaceRaised },
  ghost: { backgroundColor: 'transparent' },
  ghostPressed: { backgroundColor: t.colors.primarySoft },
  danger: { backgroundColor: t.colors.failedSoft, borderColor: t.colors.failed },
  dangerPressed: { opacity: 0.75 },
  inactive: { opacity: 0.45 },
}));
