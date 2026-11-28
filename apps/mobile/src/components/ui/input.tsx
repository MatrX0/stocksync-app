import type { Ref } from 'react';
import { TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import { createStyles, useTheme } from '@/theme';
import { Icon, type IconName } from './icon';
import { Text } from './text';

export interface InputProps extends Omit<TextInputProps, 'ref' | 'style'> {
  label?: string;
  hint?: string;
  error?: string | undefined;
  /** Monospace value (SKUs, barcodes, quantities). */
  mono?: boolean;
  leadingIcon?: IconName;
  ref?: Ref<TextInputInstance>;
}

export function Input({ label, hint, error, mono = false, leadingIcon, ref, ...inputProps }: InputProps) {
  const styles = useStyles();
  const theme = useTheme();
  return (
    <View style={styles.container}>
      {label ? (
        <Text variant="label" tone="muted">
          {label}
        </Text>
      ) : null}
      <View style={[styles.field, error ? styles.fieldError : null]}>
        {leadingIcon ? <Icon name={leadingIcon} size={18} color="textMuted" /> : null}
        <TextInput
          ref={ref}
          accessibilityLabel={label ?? inputProps.placeholder}
          placeholderTextColor={theme.colors.textDisabled}
          selectionColor={theme.colors.primary}
          cursorColor={theme.colors.primary}
          keyboardAppearance={theme.isDark ? 'dark' : 'light'}
          style={[styles.input, mono ? styles.mono : null]}
          {...inputProps}
        />
      </View>
      {error ? (
        <Text variant="caption" tone="failed" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" tone="muted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const useStyles = createStyles((t) => ({
  container: { gap: t.spacing.xs + 2 },
  field: {
    minHeight: t.touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing.sm,
    paddingHorizontal: t.spacing.md,
    borderRadius: t.radius.control,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surfaceRaised,
  },
  fieldError: { borderColor: t.colors.failed },
  input: {
    ...t.typography.body,
    flex: 1,
    minHeight: t.touch.min,
    color: t.colors.text,
    paddingVertical: 0,
  },
  mono: { ...t.typography.mono },
}));
