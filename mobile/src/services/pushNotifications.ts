import { Platform } from 'react-native';
import { isRunningInExpoGo as expoIsRunningInExpoGo } from 'expo';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { AppStorage } from './appStorage';
import { AuthService } from '../api/authService';

const isInExpoGo = (): boolean => {
  try {
    if (typeof expoIsRunningInExpoGo === 'function' && expoIsRunningInExpoGo()) {
      return true;
    }
  } catch {
    // ignore check error
  }
  return Constants.executionEnvironment === 'storeClient' || Constants.appOwnership === 'expo';
};

type NotificationsModule = typeof import('expo-notifications');

let cachedNotificationsModule: NotificationsModule | null | undefined;
let notificationHandlerInitialized = false;

function getNotificationsModule(): NotificationsModule | null {
  if (cachedNotificationsModule !== undefined) {
    return cachedNotificationsModule;
  }
  if (Platform.OS === 'web' || isInExpoGo()) {
    cachedNotificationsModule = null;
    return null;
  }
  try {
    // Lazy-load so Android Expo Go SDK 53+ never emits warnings or NPEs on import
    const mod = require('expo-notifications') as NotificationsModule;
    cachedNotificationsModule = mod;
    if (!notificationHandlerInitialized && typeof mod?.setNotificationHandler === 'function') {
      notificationHandlerInitialized = true;
      try {
        mod.setNotificationHandler({
          handleNotification: async () => ({
            shouldPlaySound: true,
            shouldSetBadge: true,
            shouldShowBanner: true,
            shouldShowList: true,
          }),
        });
      } catch {
        // Non-fatal in environments without native notification handler support
      }
    }
    return mod;
  } catch {
    cachedNotificationsModule = null;
    return null;
  }
}

let warnedMissingProjectId = false;

export async function registerDeviceForPushNotificationsAsync(): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice || isInExpoGo()) {
    return null;
  }
  const Notifications = getNotificationsModule();
  if (!Notifications) {
    return null;
  }

  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('clinical-alerts', {
        name: 'Clinical & Triage Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#12464E',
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
  if (Platform.OS === 'web' || isInExpoGo()) {
    return () => {};
  }
  const Notifications = getNotificationsModule();
  if (!Notifications) {
    return () => {};
  }

  let active = true;
  let subscription: { remove?: () => void } | null = null;

  try {
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (!active || !response) return;
        const data = (response.notification?.request?.content?.data || {}) as Record<string, any>;
        if (Object.keys(data).length > 0) {
          onRoute(data);
        }
      })
      .catch(() => {});
  } catch {
    // Non-fatal in Expo Go / headless environments
  }

  try {
    subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = (response?.notification?.request?.content?.data || {}) as Record<string, any>;
      onRoute(data);
    });
  } catch {
    subscription = null;
  }

  return () => {
    active = false;
    try {
      subscription?.remove?.();
    } catch {
      // ignore cleanup error
    }
  };
}
