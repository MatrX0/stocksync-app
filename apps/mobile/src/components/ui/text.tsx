import { StyleSheet, Text as RNText, type TextProps as RNTextProps } from 'react-native';
import { createStyles, typography, type TypographyVariant } from '@/theme';

export type TextTone =
  | 'default'
  | 'muted'
  | 'disabled'
  | 'primary'
  | 'onPrimary'
  | 'synced'
  | 'pending'
  | 'failed'
  | 'info';

export interface TextProps extends RNTextProps {
  variant?: TypographyVariant;
  tone?: TextTone;
  align?: 'left' | 'center' | 'right';
}

const variantStyles = StyleSheet.create(typography);

const useToneStyles = createStyles((t) => ({
  default: { color: t.colors.text },
  muted: { color: t.colors.textMuted },
  disabled: { color: t.colors.textDisabled },
  primary: { color: t.colors.primary },
  onPrimary: { color: t.colors.onPrimary },
  synced: { color: t.colors.synced },
  pending: { color: t.colors.pending },
  failed: { color: t.colors.failed },
  info: { color: t.colors.info },
}));

const alignStyles = StyleSheet.create({
  left: { textAlign: 'left' },
  center: { textAlign: 'center' },
  right: { textAlign: 'right' },
});

/** The only text component screens use: typography preset + semantic tone. */
export function Text({ variant = 'body', tone = 'default', align, style, ...props }: TextProps) {
  const tones = useToneStyles();
  return (
    <RNText
      maxFontSizeMultiplier={1.6}
      style={[variantStyles[variant], tones[tone], align ? alignStyles[align] : null, style]}
      {...props}
    />
  );
}
