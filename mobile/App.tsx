import React, { useEffect, useRef } from 'react';
import { Alert, LogBox } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CommonActions, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from './src/context/AppContext';
import { AppNavigator } from './src/navigation/AppNavigator';
import { RootStackParamList, ROUTES } from './src/navigation/routes';
import { registerUnauthorizedHandler } from './src/api/client';
import {
  registerDeviceForPushNotificationsAsync,
  subscribeToPushNotificationTaps,
} from './src/services/pushNotifications';

LogBox.ignoreLogs([
  'source.uri should not be an empty string',
]);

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
    const handleTapRoute = (data: Record<string, any>) => {
      if (!data || !profile?.email) return;
      const dispatchRoute = () => {
        if (!navigationRef.isReady()) return false;
        const kind = String(data.type || '').toLowerCase();
        if (kind === 'appointment_updated' || kind === 'appointment_booked') {
          navigationRef.navigate(ROUTES.APPOINTMENT);
        } else if (data.reportNumber) {
          navigationRef.navigate(ROUTES.MAIN_APP, { screen: ROUTES.HISTORY });
        } else {
          navigationRef.navigate(ROUTES.MAIN_APP, { screen: ROUTES.HOME });
        }
        return true;
      };
      if (!dispatchRoute()) {
        setTimeout(() => {
          dispatchRoute();
        }, 450);
      }
    };

    return subscribeToPushNotificationTaps(handleTapRoute);
  }, [profile?.email]);

  return null;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <NavigationContainer ref={navigationRef}>
          <StatusBar style="dark" />
          <SessionExpiryBridge />
          <PushNotificationBridge />
          <AppNavigator />
        </NavigationContainer>
      </AppProvider>
    </SafeAreaProvider>
  );
}
