import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { FullScreenMessage } from '@/components/full-screen-message';
import { envResult } from '@/config/env';
import { db } from '@/db';
import migrations from '@/db/migrations/migrations';
import { subscribeToAuthState, useAuthStore } from '@/features/auth/auth-store';

export default function RootLayout() {
  const migration = useMigrations(db, migrations);
  const authStatus = useAuthStore((state) => state.status);

  useEffect(() => {
    if (!envResult.ok) return;
    return subscribeToAuthState();
  }, []);

  if (!envResult.ok) {
    return (
      <FullScreenMessage
        title="App is not configured"
        message="Copy apps/mobile/.env.example to .env, fill in your Firebase web app values, then restart Expo."
        details={envResult.problems}
      />
    );
  }
  if (migration.error) {
    return (
      <FullScreenMessage title="Local database error" message={migration.error.message} />
    );
  }
  if (!migration.success || authStatus === 'initializing') {
    return <FullScreenMessage loading />;
  }

  const signedIn = authStatus === 'signed-in';
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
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
