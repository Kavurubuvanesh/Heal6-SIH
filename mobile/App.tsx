import React, { useEffect, useRef } from 'react';
import { Alert, LogBox } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  CommonActions,
  DefaultTheme,
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from './src/context/AppContext';
import { AppNavigator } from './src/navigation/AppNavigator';
import { RootStackParamList, ROUTES } from './src/navigation/routes';
import { Colors } from './src/constants/colors';
import { registerUnauthorizedHandler } from './src/api/client';
import {
  registerDeviceForPushNotificationsAsync,
  subscribeToPushNotificationTaps,
} from './src/services/pushNotifications';

LogBox.ignoreLogs([
  'source.uri should not be an empty string',
]);

const HEAL6_NAV_THEME = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: Colors.background,
    card: Colors.background,
    primary: Colors.primaryTeal,
    text: Colors.primaryDark,
    border: Colors.border,
  },
};

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

function SessionExpiryBridge() {
  const { signOut } = useApp();

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      signOut().catch(() => {});
      if (navigationRef.isReady()) {
        const current = navigationRef.getCurrentRoute()?.name;
        if (current !== ROUTES.AUTH) {
          navigationRef.dispatch(
            CommonActions.reset({
              index: 0,
              routes: [{ name: ROUTES.AUTH }],
            })
          );
          Alert.alert(
            'Session Expired',
            'Your 24-hour secure login session has expired. Please sign in again to continue.'
          );
        }
      }
    });
    return () => registerUnauthorizedHandler(null);
  }, [signOut]);

  return null;
}

function PushNotificationBridge() {
  const { profile } = useApp();
  const registeredEmailRef = useRef<string | null>(null);
  const handledTapKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const email = profile?.email ? String(profile.email).trim().toLowerCase() : '';
    if (!email) {
      registeredEmailRef.current = null;
      return;
    }
    if (registeredEmailRef.current === email) return;
    registeredEmailRef.current = email;
    registerDeviceForPushNotificationsAsync().catch(() => {});
  }, [profile?.email]);

  useEffect(() => {
    let pendingTimer: ReturnType<typeof setTimeout> | null = null;

    const handleTapRoute = (data: Record<string, any>) => {
      if (!data || !profile?.email) return;
      const tapKey = `${data.type || ''}:${data.reportNumber || ''}:${data.appointmentId || ''}:${data.notificationId || ''}:${data.referralCode || ''}`;
      if (tapKey !== '::::' && handledTapKeysRef.current.has(tapKey)) return;
      if (tapKey !== '::::') handledTapKeysRef.current.add(tapKey);

      const dispatchRoute = () => {
        if (!navigationRef.isReady()) return false;
        const kind = String(data.type || '').toLowerCase();
        if (kind === 'vascular_referral') {
          navigationRef.navigate(ROUTES.APPOINTMENT, {
            isPriority: true,
            patientIdentifier: data.patientId,
          });
        } else if (kind.startsWith('appointment')) {
          navigationRef.navigate(ROUTES.APPOINTMENT);
        } else if (data.reportNumber) {
          navigationRef.navigate(ROUTES.MAIN_APP, { screen: ROUTES.HISTORY });
        } else {
          navigationRef.navigate(ROUTES.MAIN_APP, { screen: ROUTES.HOME });
        }
        return true;
      };
      if (!dispatchRoute()) {
        if (pendingTimer) clearTimeout(pendingTimer);
        pendingTimer = setTimeout(() => {
          pendingTimer = null;
          dispatchRoute();
        }, 450);
      }
    };

    const unsubscribe = subscribeToPushNotificationTaps(handleTapRoute);
    return () => {
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      unsubscribe();
    };
  }, [profile?.email]);

  return null;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <NavigationContainer ref={navigationRef} theme={HEAL6_NAV_THEME}>
          <StatusBar style="dark" />
          <SessionExpiryBridge />
          <PushNotificationBridge />
          <AppNavigator />
        </NavigationContainer>
      </AppProvider>
    </SafeAreaProvider>
  );
}
