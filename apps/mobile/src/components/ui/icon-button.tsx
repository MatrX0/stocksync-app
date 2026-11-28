import { Pressable } from 'react-native';
import { haptics } from '@/lib/haptics';
import { createStyles } from '@/theme';
import { Icon, type IconName } from './icon';

interface IconButtonProps {
  icon: IconName;
  /** Required: icon-only controls must be named for screen readers. */
  accessibilityLabel: string;
  onPress: () => void;
  variant?: 'surface' | 'ghost' | 'primary' | 'camera';
  disabled?: boolean;
  selected?: boolean;
}

/** 48 × 48 icon control. */
export function IconButton({
  icon,
  accessibilityLabel,
  onPress,
  variant = 'surface',
  disabled = false,
  selected = false,
}: IconButtonProps) {
  const styles = useStyles();
  const color =
    variant === 'primary' ? 'onPrimary' : selected ? 'primary' : disabled ? 'textDisabled' : 'text';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      hitSlop={4}
      onPress={() => {
        haptics.select();
        onPress();
      }}
      style={({ pressed }) => [styles.base, styles[variant], pressed ? styles.pressed : null]}
    >
      {variant === 'camera' ? (
        <Icon name={icon} size={22} rawColor="#FFFFFF" />
      ) : (
        <Icon name={icon} size={20} color={color} />
      )}
    </Pressable>
  );
}

const useStyles = createStyles((t) => ({
  base: {
    width: t.touch.min,
    height: t.touch.min,
    borderRadius: t.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  surface: { backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border },
  ghost: { backgroundColor: 'transparent' },
  primary: { backgroundColor: t.colors.primary },
  camera: { backgroundColor: t.colors.cameraChrome, borderRadius: t.radius.pill },
  pressed: { opacity: 0.6 },
}));
