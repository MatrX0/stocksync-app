import { Tabs } from 'expo-router';
import { AppTabBar } from '@/components/navigation/tab-bar';
import { useTheme } from '@/theme';

/**
 * JS tabs (not native tabs) on purpose: the design needs a raised center Scan button
 * and a tab bar that follows the app's own Dark/Light switch, which native tab bars
 * (system appearance) cannot do.
 */
export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      tabBar={(props) => <AppTabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg } }}
    >
      <Tabs.Screen name="index" options={{ title: 'Stock' }} />
      <Tabs.Screen name="insights" options={{ title: 'Low Stock & Insights' }} />
      <Tabs.Screen name="scan" options={{ title: 'Scan' }} />
      <Tabs.Screen name="sync" options={{ title: 'Sync' }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
    </Tabs>
  );
}
