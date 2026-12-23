import React from 'react';
import { getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Colors } from '../constants/colors';
import { GlassNav } from '../components/fluid';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';
import { RootStackParamList, MainTabParamList, ScanStackParamList, ROUTES } from './routes';
import AuthScreen from '../screens/AuthScreen';
import { ProfileSetupScreen } from '../screens/ProfileSetupScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { PatientHistoryScreen } from '../screens/PatientHistoryScreen';
import { GuideScreen } from '../screens/GuideScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { AppointmentScreen } from '../screens/AppointmentScreen';
import { ScannerInstructionsScreen } from '../screens/ScannerInstructionsScreen';
import { CameraScanScreen } from '../screens/CameraScanScreen';
import { ImageReviewScreen } from '../screens/ImageReviewScreen';
import { ClinicalIntakeScreen } from '../screens/ClinicalIntakeScreen';
import { AnalysisLoadingScreen } from '../screens/AnalysisLoadingScreen';
import { ResultSummaryScreen } from '../screens/ResultSummaryScreen';

const RootStack = createNativeStackNavigator<RootStackParamList>();
const ScanStack = createNativeStackNavigator<ScanStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

function ScanStackNavigator() {
  return (
    <ScanStack.Navigator
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: Colors.background },
        animation: 'slide_from_right',
        statusBarStyle: 'dark',
        statusBarTranslucent: true,
        statusBarColor: 'transparent',
        navigationBarColor: '#DCF2E9',
      }}
    >
      <ScanStack.Screen name={ROUTES.SCANNER_INSTRUCTIONS} component={ScannerInstructionsScreen} />
      <ScanStack.Screen
        name={ROUTES.CAMERA_SCAN}
        component={CameraScanScreen}
        options={{
          contentStyle: { backgroundColor: '#000000' },
          animation: 'fade_from_bottom',
          statusBarStyle: 'light',
          navigationBarColor: '#000000',
        }}
      />
      <ScanStack.Screen name={ROUTES.IMAGE_REVIEW} component={ImageReviewScreen} />
      <ScanStack.Screen name={ROUTES.CLINICAL_INTAKE} component={ClinicalIntakeScreen} />
      <ScanStack.Screen
        name={ROUTES.ANALYSIS_LOADING}
        component={AnalysisLoadingScreen}
        options={{ animation: 'fade' }}
      />
      <ScanStack.Screen
        name={ROUTES.RESULT_SUMMARY}
        component={ResultSummaryScreen}
        options={{ animation: 'fade' }}
      />
    </ScanStack.Navigator>
  );
}

const HIDDEN_SCAN_ROUTES = new Set<string>([
  ROUTES.CAMERA_SCAN,
  ROUTES.IMAGE_REVIEW,
  ROUTES.CLINICAL_INTAKE,
  ROUTES.ANALYSIS_LOADING,
]);

function MainTabNavigator() {
  const { language } = useApp();
  const t = getDictionary(language);

  return (
    <Tab.Navigator
      tabBar={(props) => <GlassNav {...props} />}
      sceneContainerStyle={{ backgroundColor: Colors.background }}
      screenOptions={({ route }) => {
        const focusedChild = route.name === ROUTES.SCAN ? getFocusedRouteNameFromRoute(route) : undefined;
        const hideTabBar = Boolean(focusedChild && HIDDEN_SCAN_ROUTES.has(focusedChild));

        return {
          headerShown: false,
          tabBarActiveTintColor: Colors.primaryTeal,
          tabBarInactiveTintColor: Colors.textMuted,
          tabBarStyle: hideTabBar ? { display: 'none' } : undefined,
        };
      }}
    >
      <Tab.Screen name={ROUTES.HOME} component={HomeScreen} options={{ tabBarLabel: t.home || 'Home' }} />
      <Tab.Screen
        name={ROUTES.SCAN}
        component={ScanStackNavigator}
        options={{ tabBarLabel: t.scan || 'Scan' }}
        listeners={({ navigation, route }) => ({
          tabPress: (e) => {
            const focusedChild = getFocusedRouteNameFromRoute(route);
            if (focusedChild === ROUTES.RESULT_SUMMARY || focusedChild === ROUTES.ANALYSIS_LOADING) {
              e.preventDefault();
              navigation.navigate(ROUTES.SCAN, { screen: ROUTES.SCANNER_INSTRUCTIONS });
            }
          },
        })}
      />
      <Tab.Screen name={ROUTES.HISTORY} component={PatientHistoryScreen} options={{ tabBarLabel: t.reports || 'Reports' }} />
      <Tab.Screen name={ROUTES.GUIDE} component={GuideScreen} options={{ tabBarLabel: t.guide || 'Guide' }} />
      <Tab.Screen name={ROUTES.PROFILE} component={ProfileScreen} options={{ tabBarLabel: t.profile || 'Profile' }} />
    </Tab.Navigator>
  );
}

export const AppNavigator = () => (
  <RootStack.Navigator
    screenOptions={{
      headerShown: false,
      contentStyle: { backgroundColor: Colors.background },
      animation: 'slide_from_right',
      statusBarStyle: 'dark',
      statusBarTranslucent: true,
      statusBarColor: 'transparent',
      navigationBarColor: '#DCF2E9',
    }}
    initialRouteName={ROUTES.AUTH}
  >
    <RootStack.Screen name={ROUTES.AUTH} component={AuthScreen} />
    <RootStack.Screen name={ROUTES.PROFILE_SETUP} component={ProfileSetupScreen} />
    <RootStack.Screen name={ROUTES.MAIN_APP} component={MainTabNavigator} />
    <RootStack.Screen
      name={ROUTES.APPOINTMENT}
      component={AppointmentScreen}
      options={{ animation: 'slide_from_bottom' }}
    />
    <RootStack.Screen
      name={ROUTES.RESULT_SUMMARY}
      component={ResultSummaryScreen}
      options={{ animation: 'fade' }}
    />
  </RootStack.Navigator>
);
