import * as Notifications from 'expo-notifications';

/**
 * Local-notification helper for price alerts. Everything is best-effort
 * and guarded: Expo Go on newer SDKs restricts remote/push features and
 * some builds lack the native module — a failure here must never break
 * the alert flow (the in-app banner + haptic still fire).
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    const asked = await Notifications.requestPermissionsAsync();
    return asked.granted;
  } catch {
    return false;
  }
}

export async function fireLocalNotification(title: string, body: string): Promise<void> {
  try {
    await Notifications.scheduleNotificationAsync({
      content: { title, body },
      trigger: null, // fire immediately
    });
  } catch {
    // Native notifications unavailable in this build — in-app surfaces
    // (banner + haptics) still tell the user.
  }
}
