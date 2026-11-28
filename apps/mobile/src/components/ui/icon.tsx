import Feather from '@expo/vector-icons/Feather';
import type { ComponentProps } from 'react';
import { useTheme, type ColorTokens } from '@/theme';

export type IconName = ComponentProps<typeof Feather>['name'];

type IconColor = keyof Pick<
  ColorTokens,
  'text' | 'textMuted' | 'textDisabled' | 'primary' | 'onPrimary' | 'synced' | 'pending' | 'failed' | 'info'
>;

interface IconProps {
  name: IconName;
  size?: number;
  color?: IconColor;
  /** Escape hatch for camera chrome (always light on dark). */
  rawColor?: string;
}

/** Feather line icons, colored from theme tokens. Decorative by default. */
export function Icon({ name, size = 20, color = 'text', rawColor }: IconProps) {
  const theme = useTheme();
  return (
    <Feather
      name={name}
      size={size}
      color={rawColor ?? theme.colors[color]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

export const iconFont = Feather.font;
