import type { ReactNode } from 'react';
import { View } from 'react-native';
import { createStyles } from '@/theme';
import { Icon, type IconName } from './icon';
import { Text } from './text';

interface EmptyStateProps {
  icon: IconName;
  title: string;
  body: string;
  /** Usually a Button: an empty screen is an invitation to act. */
  action?: ReactNode;
}

export function EmptyState({ icon, title, body, action }: EmptyStateProps) {
  const styles = useStyles();
  return (
    <View style={styles.root}>
      <View style={styles.iconWell}>
        <Icon name={icon} size={24} color="textMuted" />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      <Text variant="body" tone="muted" align="center" style={styles.body}>
        {body}
      </Text>
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

const useStyles = createStyles((t) => ({
  root: { alignItems: 'center', gap: t.spacing.sm, paddingVertical: t.spacing.xxxl, paddingHorizontal: t.spacing.xl },
  iconWell: {
    width: 56,
    height: 56,
    borderRadius: t.radius.card,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: t.spacing.sm,
    backgroundColor: t.colors.surfaceRaised,
    borderWidth: 1,
    borderColor: t.colors.border,
  },
  body: { maxWidth: 300 },
  action: { marginTop: t.spacing.md },
}));
