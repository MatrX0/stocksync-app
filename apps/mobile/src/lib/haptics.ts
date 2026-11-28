import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

const enabled = Platform.OS === 'ios' || Platform.OS === 'android';

function fire(effect: () => Promise<void>): void {
  if (!enabled) return;
  // Haptics are best-effort feedback; a device without a motor must never break a flow.
  effect().catch(() => undefined);
}

/** Semantic haptics, so screens describe intent rather than motor patterns. */
export const haptics = {
  /** Chips, pills, toggles. */
  select: () => fire(() => Haptics.selectionAsync()),
  /** Each quick-delta tap. */
  tap: () => fire(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Primary press (scan trigger). */
  press: () => fire(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** A stock change was recorded / sync completed. */
  success: () => fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** Something needs attention (failed sync, negative stock). */
  warning: () => fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  error: () => fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
