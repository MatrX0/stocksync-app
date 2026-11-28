import Constants from 'expo-constants';
import type { ReactNode } from 'react';
import { Alert, ScrollView, Switch, View } from 'react-native';
import { Button, Card, Icon, NetworkSyncBanner, ScreenHeader, SegmentedControl, showToast, Text } from '@/components/ui';
import { signOut } from '@/features/auth/auth-service';
import { useSessionUser } from '@/features/auth/auth-store';
import { plural } from '@/domain/format';
import { demoActions, useDeviceInfo, useNetworkStatus, useSyncCounts } from '@/hooks';
import { haptics } from '@/lib/haptics';
import { createStyles, useTheme, useThemeController, type ColorScheme } from '@/theme';

const THEME_OPTIONS = [
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'light', label: 'Light', icon: 'sun' },
] as const satisfies readonly { value: ColorScheme; label: string; icon: 'moon' | 'sun' }[];

function Section({ title, children }: { title: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Text variant="label" tone="muted" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.infoRow}>
      <Text variant="body" tone="muted">
        {label}
      </Text>
      <Text variant="mono" selectable>
        {value}
      </Text>
    </View>
  );
}

export function SettingsScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { theme, setScheme } = useThemeController();
  const { simulatedOffline, setSimulatedOffline } = useNetworkStatus();
  const { pending, inProgress, failed } = useSyncCounts();
  const user = useSessionUser();
  const device = useDeviceInfo();
  const unsynced = pending + inProgress + failed;

  const toggleOffline = (offline: boolean) => {
    haptics.select();
    setSimulatedOffline(offline);
    showToast(offline ? 'Offline mode on. Changes stay on this device.' : 'Back online. Syncing waiting changes.', {
      tone: offline ? 'pending' : 'synced',
      icon: offline ? 'wifi-off' : 'wifi',
    });
  };

  const confirmSignOut = () => {
    Alert.alert(
      'Sign out?',
      unsynced > 0
        ? `${plural(unsynced, 'change')} not synced yet. They stay on this device and sync after the next sign-in.`
        : 'You can sign back in any time.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
      ],
    );
  };

  const confirmReset = () => {
    Alert.alert('Reset demo data?', 'Restores the 15 sample items, movements and sync queue. Your demo changes are lost.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reset',
        style: 'destructive',
        onPress: () => {
          demoActions.reset();
          showToast('Demo data restored', { tone: 'neutral', icon: 'rotate-ccw' });
        },
      },
    ]);
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Settings">
        <NetworkSyncBanner />
      </ScreenHeader>
      <ScrollView contentContainerStyle={styles.content}>
        <Section title="Network">
          <Card emphasis={simulatedOffline ? 'pending' : 'none'} style={styles.offlineCard}>
            <View style={styles.offlineRow}>
              <View style={[styles.offlineIcon, simulatedOffline ? styles.offlineIconOn : null]}>
                <Icon name={simulatedOffline ? 'wifi-off' : 'wifi'} size={20} color={simulatedOffline ? 'pending' : 'synced'} />
              </View>
              <View style={styles.flex}>
                <Text variant="heading">Simulate offline mode</Text>
                <Text variant="caption" tone="muted">
                  {simulatedOffline
                    ? 'Sync is paused. New stock changes queue on this device.'
                    : 'Cut the connection to see changes queue up, then sync on return.'}
                </Text>
              </View>
              <Switch
                accessibilityLabel="Simulate offline mode"
                value={simulatedOffline}
                onValueChange={toggleOffline}
                trackColor={{ false: colors.borderStrong, true: colors.pending }}
                thumbColor={colors.surface}
                ios_backgroundColor={colors.borderStrong}
              />
            </View>
          </Card>
        </Section>

        <Section title="Appearance">
          <SegmentedControl
            accessibilityLabel="Color theme"
            options={THEME_OPTIONS}
            value={theme.scheme}
            onChange={setScheme}
          />
        </Section>

        <Section title="Account">
          <Card style={styles.account}>
            <View style={styles.avatar}>
              <Text variant="bodyStrong" tone="primary">
                {(user?.displayName ?? '?').slice(0, 1).toUpperCase()}
              </Text>
            </View>
            <View style={styles.flex}>
              <Text variant="bodyStrong">{user?.displayName ?? 'Signed out'}</Text>
              <Text variant="caption" tone="muted">
                {user?.kind === 'demo' ? 'Local demo session, no Firebase account' : (user?.email ?? '')}
              </Text>
            </View>
          </Card>
          <Button title="Sign out" variant="secondary" icon="log-out" onPress={confirmSignOut} />
        </Section>

        <Section title="Demo data">
          <Button title="Reset demo data" variant="danger" icon="rotate-ccw" onPress={confirmReset} />
        </Section>

        <Section title="This device">
          <Card style={styles.info}>
            <InfoRow label="Device ID" value={device.deviceId} />
            <InfoRow label="App version" value={Constants.expoConfig?.version ?? 'dev'} />
            <InfoRow label="Data source" value={device.dataSource} />
          </Card>
        </Section>
      </ScrollView>
    </View>
  );
}

const useStyles = createStyles((t) => ({
  root: { flex: 1, backgroundColor: t.colors.bg },
  flex: { flex: 1, gap: t.spacing.xxs },
  content: { paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.xxl, gap: t.spacing.xl },
  section: { gap: t.spacing.sm },
  offlineCard: { padding: t.spacing.lg },
  offlineRow: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
  offlineIcon: {
    width: 44,
    height: 44,
    borderRadius: t.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.colors.syncedSoft,
  },
  offlineIconOn: { backgroundColor: t.colors.pendingSoft },
  account: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.colors.primarySoft,
  },
  info: { gap: t.spacing.md },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: t.spacing.md },
}));
