import { Stack } from 'expo-router';
import { Alert, Pressable, Text } from 'react-native';
import { signOut } from '@/features/auth/auth-service';
import { colors, font } from '@/theme';

function SignOutButton() {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={8}
      onPress={() =>
        Alert.alert('Sign out?', 'Unsynced changes stay safely on this device.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
        ])
      }
    >
      <Text style={{ ...font.body, color: colors.primary }}>Sign out</Text>
    </Pressable>
  );
}

export default function AppLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.text },
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen
        name="index"
        options={{ title: 'Inventory', headerRight: () => <SignOutButton /> }}
      />
      <Stack.Screen name="items/new" options={{ title: 'New item', presentation: 'modal' }} />
      <Stack.Screen name="items/[id]" options={{ title: 'Edit item' }} />
    </Stack>
  );
}
