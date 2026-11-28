import { Stack } from 'expo-router';
import { View } from 'react-native';
import { ToastHost } from '@/components/ui';
import { StockAdjustmentSheet } from '@/features/inventory/stock-adjustment-sheet';
import { useSyncLifecycle } from '@/sync/use-sync-lifecycle';
import { createStyles, fontFamily, useTheme } from '@/theme';

export default function AppLayout() {
  const styles = useStyles();
  const { colors } = useTheme();
  // Signed-in area: run the SyncEngine (startup, reconnect, foreground triggers).
  useSyncLifecycle();
  return (
    <View style={styles.root}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.primary,
          headerTitleStyle: { color: colors.text, fontFamily: fontFamily.sansSemiBold },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="items/new" options={{ title: 'New item', presentation: 'modal' }} />
        <Stack.Screen name="items/[id]" options={{ title: 'Edit item' }} />
      </Stack>
      {/* Global: opened from the list, the scanner and insights. */}
      <StockAdjustmentSheet />
      <ToastHost />
    </View>
  );
}

const useStyles = createStyles((t) => ({
  root: { flex: 1, backgroundColor: t.colors.bg },
}));
