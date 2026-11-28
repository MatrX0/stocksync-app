import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text as RNText, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeOrDefault } from '@/theme';

export interface ErrorFallbackProps {
  error: Error;
  retry: () => Promise<void>;
  /** Where it happened, e.g. "StockSync" or "This screen". */
  scope?: string;
}

/**
 * Render-crash fallback for Expo Router `ErrorBoundary` exports. Deliberately built from raw
 * React Native primitives and `useThemeOrDefault`: a crash in the root layout unmounts the
 * ThemeProvider and may happen before fonts load, so nothing here may depend on them.
 */
export function ErrorFallback({ error, retry, scope = 'StockSync' }: ErrorFallbackProps) {
  const { colors } = useThemeOrDefault();
  const insets = useSafeAreaInsets();
  const [retrying, setRetrying] = useState(false);

  return (
    <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24 }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.badge, { backgroundColor: colors.failedSoft }]}>
          <RNText style={[styles.badgeText, { color: colors.failed }]}>!</RNText>
        </View>
        <RNText accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
          {scope} hit an unexpected error
        </RNText>
        <RNText style={[styles.body, { color: colors.textMuted }]}>
          Your data is safe: every scan and stock change is stored in this device’s database and stays queued for sync.
        </RNText>
        <View style={[styles.errorBox, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <RNText selectable style={[styles.errorText, { color: colors.failed }]}>
            {error.message || String(error)}
          </RNText>
        </View>
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Try again"
        disabled={retrying}
        onPress={() => {
          setRetrying(true);
          void retry().finally(() => setRetrying(false));
        }}
        style={({ pressed }) => [styles.button, { backgroundColor: pressed ? colors.primaryPressed : colors.primary }]}
      >
        <RNText style={[styles.buttonText, { color: colors.onPrimary }]}>{retrying ? 'Retrying…' : 'Try again'}</RNText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 24 },
  content: { gap: 16 },
  badge: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 24, fontWeight: '700' },
  title: { fontSize: 22, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22 },
  errorBox: { borderWidth: 1, borderRadius: 12, padding: 12 },
  errorText: { fontSize: 13 },
  button: { minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
});
