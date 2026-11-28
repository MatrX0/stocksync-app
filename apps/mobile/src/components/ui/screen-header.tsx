import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createStyles } from '@/theme';
import { Text } from './text';

interface ScreenHeaderProps {
  title: string;
  /** Mono meta line, e.g. "15 items". */
  meta?: string;
  /** Trailing actions (IconButtons). */
  actions?: ReactNode;
  /** Content under the title row (banner, search). */
  children?: ReactNode;
}

/** In-screen header for tab roots: title left-aligned, actions in reach on the right. */
export function ScreenHeader({ title, meta, actions, children }: ScreenHeaderProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
      <View style={styles.titleRow}>
        <View style={styles.titleBlock}>
          <Text variant="title" accessibilityRole="header">
            {title}
          </Text>
          {meta ? (
            <Text variant="monoSmall" tone="muted">
              {meta}
            </Text>
          ) : null}
        </View>
        {actions ? <View style={styles.actions}>{actions}</View> : null}
      </View>
      {children}
    </View>
  );
}

const useStyles = createStyles((t) => ({
  root: { paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.md, gap: t.spacing.md, backgroundColor: t.colors.bg },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, minHeight: t.touch.min },
  titleBlock: { flex: 1, gap: t.spacing.xxs },
  actions: { flexDirection: 'row', gap: t.spacing.sm },
}));
