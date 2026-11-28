import React, { useEffect } from 'react';
import { Alert, LogBox } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CommonActions, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from './src/context/AppContext';
import { AppNavigator } from './src/navigation/AppNavigator';
import { RootStackParamList, ROUTES } from './src/navigation/routes';
import { registerUnauthorizedHandler } from './src/api/client';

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

export default function App() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <NavigationContainer ref={navigationRef}>
          <StatusBar style="dark" />
          <SessionExpiryBridge />
          <AppNavigator />
        </NavigationContainer>
      </AppProvider>
    </SafeAreaProvider>
  );
}
