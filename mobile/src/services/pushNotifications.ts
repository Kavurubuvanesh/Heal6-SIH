import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { AppStorage } from './appStorage';
import { AuthService } from '../api/authService';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

let warnedMissingProjectId = false;

export async function registerDeviceForPushNotificationsAsync(): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice) {
    return null;
  }

  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('clinical-alerts', {
        name: 'Clinical & Triage Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#0D9488',
      });
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') {
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ||
      Constants.easConfig?.projectId;

    if (!projectId) {
      if (!warnedMissingProjectId) {
        warnedMissingProjectId = true;
        console.log('[Heal6 Push] No EAS projectId configured; skipping remote Expo push token registration.');
      }
      return null;
    }

    const tokenResponse = await Notifications.getExpoPushTokenAsync({ projectId });
    const expoPushToken = tokenResponse?.data;
    if (!expoPushToken) {
      return null;
    }

    await AppStorage.setPushToken(expoPushToken);
    await AuthService.registerPushToken(expoPushToken, Platform.OS);
    return expoPushToken;
  } catch (err) {
    console.warn('[Heal6 Push] Could not register push notifications:', err);
    return null;
  }
}

export function subscribeToPushNotificationTaps(
  onRoute: (data: Record<string, any>) => void
): () => void {
  let active = true;

  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (!active || !response) return;
      const data = (response.notification?.request?.content?.data || {}) as Record<string, any>;
      if (Object.keys(data).length > 0) {
        onRoute(data);
      }
    })
    .catch(() => {});

  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = (response?.notification?.request?.content?.data || {}) as Record<string, any>;
    onRoute(data);
  });

  return () => {
    active = false;
    subscription.remove();
  };
}
