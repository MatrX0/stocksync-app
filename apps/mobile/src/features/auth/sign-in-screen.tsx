import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Input, Text } from '@/components/ui';
import { demoActions } from '@/hooks';
import { haptics } from '@/lib/haptics';
import { createStyles } from '@/theme';
import { continueAsDemo, describeAuthError, signIn } from './auth-service';
import { isEmailSignInAvailable } from './auth-store';

/** Ledger glyph: three bars of different lengths, the shape of a stock movement list. */
function BrandMark() {
  const styles = useStyles();
  return (
    <View style={styles.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.markBar, styles.markBarLong]} />
      <View style={[styles.markBar, styles.markBarShort]} />
      <View style={[styles.markBar, styles.markBarMid]} />
    </View>
  );
}

export function SignInScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'email' | 'demo' | null>(null);
  const passwordRef = useRef<TextInputInstance>(null);

  const canSubmit = isEmailSignInAvailable && email.trim().length > 0 && password.length > 0;

  async function handleSignIn() {
    if (!canSubmit || busy) return;
    setBusy('email');
    setError(null);
    try {
      // On success the auth listener flips the session and the router guard redirects.
      await signIn(email, password);
    } catch (err) {
      haptics.error();
      setError(describeAuthError(err));
      setBusy(null);
    }
  }

  async function handleDemo() {
    if (busy) return;
    setBusy('demo');
    haptics.success();
    await continueAsDemo();
    // First demo run on this device: fill the (empty) local database with the sample
    // warehouse. Existing local data is never touched. Demo sessions never sync.
    try {
      demoActions.loadSampleData();
    } catch {
      // Demo still opens with whatever is on the device.
    }
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brand}>
          <BrandMark />
          <Text variant="title">StockSync</Text>
          <Text variant="body" tone="muted">
            Count, scan and adjust stock, with or without a connection.
          </Text>
        </View>

        <Card style={styles.card}>
          <Input
            label="Work email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@company.com"
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
            editable={isEmailSignInAvailable && busy === null}
          />
          <Input
            ref={passwordRef}
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={() => void handleSignIn()}
            editable={isEmailSignInAvailable && busy === null}
          />
          {error ? (
            <Text variant="caption" tone="failed" accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {isEmailSignInAvailable ? null : (
            <Text variant="caption" tone="pending">
              Email sign-in is not set up on this build. Add the Firebase keys from apps/mobile/.env.example to
              .env, or continue as demo staff.
            </Text>
          )}
          <Button
            title="Sign in"
            size="lg"
            loading={busy === 'email'}
            disabled={!canSubmit || busy === 'demo'}
            onPress={() => void handleSignIn()}
          />
        </Card>

        <View style={styles.divider}>
          <View style={styles.rule} />
          <Text variant="caption" tone="muted">
            or
          </Text>
          <View style={styles.rule} />
        </View>

        <View style={styles.demo}>
          <Button
            title="Continue as Demo Staff"
            variant="secondary"
            size="lg"
            icon="user"
            haptic={false}
            loading={busy === 'demo'}
            disabled={busy === 'email'}
            onPress={() => void handleDemo()}
            accessibilityHint="Opens the app with sample warehouse data. Nothing is sent to a server."
          />
          <Text variant="caption" tone="muted" align="center">
            Loads a sample warehouse into this device’s local database. Nothing is sent anywhere.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = createStyles((t) => ({
  root: { flex: 1, backgroundColor: t.colors.bg },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: t.spacing.xl, gap: t.spacing.xl },
  brand: { gap: t.spacing.sm },
  mark: {
    width: 44,
    height: 44,
    marginBottom: t.spacing.sm,
    padding: 9,
    gap: 4,
    justifyContent: 'center',
    borderRadius: t.radius.control,
    backgroundColor: t.colors.primary,
  },
  markBar: { height: 4, borderRadius: 2, backgroundColor: t.colors.onPrimary },
  markBarLong: { width: '100%' },
  markBarShort: { width: '45%' },
  markBarMid: { width: '72%' },
  card: { gap: t.spacing.lg },
  divider: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
  rule: { flex: 1, height: 1, backgroundColor: t.colors.border },
  demo: { gap: t.spacing.sm },
}));
