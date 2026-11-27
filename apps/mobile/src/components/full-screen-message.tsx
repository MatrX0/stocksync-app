import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { colors, font, spacing } from '@/theme';

interface FullScreenMessageProps {
  title?: string;
  message?: string;
  loading?: boolean;
  details?: string[];
}

export function FullScreenMessage({ title, message, loading, details }: FullScreenMessageProps) {
  return (
    <View style={styles.container}>
      {loading ? <ActivityIndicator size="large" color={colors.primary} /> : null}
      {title ? <Text style={styles.title}>{title}</Text> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}
      {details?.map((line) => (
        <Text key={line} style={styles.detail}>
          {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    padding: spacing.xl,
    backgroundColor: colors.background,
  },
  title: { ...font.heading, color: colors.text, textAlign: 'center' },
  message: { ...font.body, color: colors.textMuted, textAlign: 'center' },
  detail: { ...font.caption, color: colors.danger, textAlign: 'center' },
});
