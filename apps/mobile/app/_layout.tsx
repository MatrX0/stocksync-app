// Per-weight subpath imports: the package roots would bundle all 28 weights/italics (~6 MB).
import { IBMPlexMono_400Regular } from '@expo-google-fonts/ibm-plex-mono/400Regular';
import { IBMPlexMono_500Medium } from '@expo-google-fonts/ibm-plex-mono/500Medium';
import { IBMPlexMono_600SemiBold } from '@expo-google-fonts/ibm-plex-mono/600SemiBold';
import { IBMPlexSans_400Regular } from '@expo-google-fonts/ibm-plex-sans/400Regular';
import { IBMPlexSans_500Medium } from '@expo-google-fonts/ibm-plex-sans/500Medium';
import { IBMPlexSans_600SemiBold } from '@expo-google-fonts/ibm-plex-sans/600SemiBold';
import { IBMPlexSans_700Bold } from '@expo-google-fonts/ibm-plex-sans/700Bold';
import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { EmptyState, iconFont } from '@/components/ui';
import { db } from '@/db';
import migrations from '@/db/migrations/migrations';
import { startAuth, useAuthStatus } from '@/features/auth/auth-store';
import { createStyles, ThemeProvider, useThemeController } from '@/theme';

// Keep the native splash up until fonts, theme preference and session are ready,
// so the first frame is already final: no font swap, no light/dark flash.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
SplashScreen.setOptions({ fade: true, duration: 180 });

const FONTS = {
  IBMPlexSans_400Regular,
  IBMPlexSans_500Medium,
  IBMPlexSans_600SemiBold,
  IBMPlexSans_700Bold,
  IBMPlexMono_400Regular,
  IBMPlexMono_500Medium,
  IBMPlexMono_600SemiBold,
  ...iconFont,
};

export default function RootLayout() {
  return (
    <ThemeProvider>
      <RootNavigator />
    </ThemeProvider>
  );
}

function RootNavigator() {
  const styles = useStyles();
  const { theme, hydrated } = useThemeController();
  // If a font fails to load, fall back to system fonts rather than block the app.
  const [fontsLoaded, fontError] = useFonts(FONTS);
  // Phase 1 SQLite schema stays migrated; the UI reads mock hooks until the swap.
  const migration = useMigrations(db, migrations);
  const authStatus = useAuthStatus();

  useEffect(() => startAuth(), []);

  const ready =
    (fontsLoaded || fontError !== null) &&
    hydrated &&
    authStatus !== 'initializing' &&
    (migration.success || migration.error !== undefined);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  if (!ready) return null;

  if (migration.error) {
    return (
      <View style={styles.center}>
        <EmptyState icon="database" title="Local database error" body={migration.error.message} />
      </View>
    );
  }

  const signedIn = authStatus === 'signed-in';
  return (
    <>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.bg } }}>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

const useStyles = createStyles((t) => ({
  center: { flex: 1, justifyContent: 'center', backgroundColor: t.colors.bg },
}));
