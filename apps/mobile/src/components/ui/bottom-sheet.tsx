import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createStyles } from '@/theme';
import { IconButton } from './icon-button';
import { Text } from './text';

interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  /** Secondary line under the title (mono, e.g. a SKU). */
  subtitle?: string;
  children: ReactNode;
  /** Pinned below the scrollable content, inside the thumb zone. */
  footer?: ReactNode;
}

/**
 * Bottom sheet on a native <Modal> (system back button, focus trapping and screen-reader
 * modality for free). Content slides up with Reanimated; system "reduce motion" is honored.
 */
export function BottomSheet({ visible, onClose, title, subtitle, children, footer }: BottomSheetProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={styles.backdrop}
          onPress={onClose}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.avoider}
          pointerEvents="box-none"
        >
          <Animated.View
            entering={SlideInDown.springify().damping(22).stiffness(220)}
            accessibilityViewIsModal
            style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}
          >
            <View style={styles.handle} />
            {title ? (
              <View style={styles.header}>
                <View style={styles.headerText}>
                  <Text variant="heading" numberOfLines={2} accessibilityRole="header">
                    {title}
                  </Text>
                  {subtitle ? (
                    <Text variant="monoSmall" tone="muted">
                      {subtitle}
                    </Text>
                  ) : null}
                </View>
                <IconButton icon="x" variant="ghost" accessibilityLabel="Close" onPress={onClose} />
              </View>
            ) : null}
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              bounces={false}
            >
              {children}
            </ScrollView>
            {footer ? <View style={styles.footer}>{footer}</View> : null}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const useStyles = createStyles((t) => ({
  root: { flex: 1 },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: t.colors.overlay },
  avoider: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '92%',
    backgroundColor: t.colors.surface,
    borderTopLeftRadius: t.radius.sheet,
    borderTopRightRadius: t.radius.sheet,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: t.colors.border,
    ...t.elevation.overlay,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginTop: t.spacing.sm,
    backgroundColor: t.colors.borderStrong,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: t.spacing.sm,
    paddingLeft: t.spacing.xl,
    paddingRight: t.spacing.sm,
    paddingTop: t.spacing.sm,
  },
  headerText: { flex: 1, gap: t.spacing.xxs, paddingTop: t.spacing.md },
  scroll: { flexGrow: 0 },
  content: { paddingHorizontal: t.spacing.xl, paddingTop: t.spacing.md, paddingBottom: t.spacing.lg, gap: t.spacing.lg },
  footer: { paddingHorizontal: t.spacing.xl, paddingTop: t.spacing.sm },
}));
