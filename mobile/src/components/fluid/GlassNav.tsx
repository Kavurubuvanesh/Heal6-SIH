import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import {
  FLUID_BLUR_INTENSITY,
  FLUID_SPRING_CONFIG,
  FluidColors,
  FluidRadii,
  FluidShadows,
  FluidTypography,
  MIN_TOUCH_TARGET,
  useReducedMotion,
} from '../../theme/fluidTokens';
import { ROUTES } from '../../navigation/routes';

const ICON_MAP: Record<
  string,
  { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap }
> = {
  [ROUTES.HOME]: { active: 'home', inactive: 'home-outline' },
  [ROUTES.SCAN]: { active: 'camera', inactive: 'camera-outline' },
  [ROUTES.HISTORY]: { active: 'document-text', inactive: 'document-text-outline' },
  [ROUTES.GUIDE]: { active: 'book', inactive: 'book-outline' },
  [ROUTES.PROFILE]: { active: 'person', inactive: 'person-outline' },
};

/**
 * Floating translucent Liquid Glass bottom tab bar with a shared spring-gliding
 * Deep Teal #12464E active pill indicator & Mint Glow #ACEBA7 active icon.
 */
export const GlassNav: React.FC<BottomTabBarProps> = ({
  state,
  descriptors,
  navigation,
}) => {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [rowWidth, setRowWidth] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const translateX = useRef(new Animated.Value(0)).current;
  const hasMeasuredRef = useRef(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const focusedRoute = state.routes[state.index];
  const focusedOptions = descriptors[focusedRoute.key]?.options;
  const flatStyle = StyleSheet.flatten(focusedOptions?.tabBarStyle);
  const isHidden = Boolean(flatStyle && flatStyle.display === 'none');

  const routeCount = Math.max(1, state.routes.length);
  const pillWidth = rowWidth > 0 ? rowWidth / routeCount : 0;

  useEffect(() => {
    if (isHidden) {
      hasMeasuredRef.current = false;
      return;
    }
    if (pillWidth === 0) {
      return;
    }
    const target = state.index * pillWidth;
    if (!hasMeasuredRef.current || reducedMotion) {
      hasMeasuredRef.current = true;
      translateX.setValue(target);
      return;
    }
    Animated.spring(translateX, {
      toValue: target,
      ...FLUID_SPRING_CONFIG,
    }).start();
  }, [state.index, pillWidth, reducedMotion, isHidden, translateX]);

  // Preserve Navigator-driven hidden tab bar on active scan capture routes & hide cleanly when keyboard is open
  if (isHidden || keyboardVisible) {
    return null;
  }

  const bottomOffset = Math.max(insets.bottom, 10);

  const handleRowLayout = (e: LayoutChangeEvent) => {
    setRowWidth(e.nativeEvent.layout.width);
  };

  const renderBarContent = () => (
    <View onLayout={handleRowLayout} style={styles.row}>
      {pillWidth > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.glidingPill,
            {
              width: pillWidth,
              transform: [{ translateX }],
            },
          ]}
        />
      )}
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const label =
          typeof options.tabBarLabel === 'string'
            ? options.tabBarLabel
            : options.title || route.name;
        const isFocused = state.index === index;
        const icons = ICON_MAP[route.name] || {
          active: 'ellipse',
          inactive: 'ellipse-outline',
        };

        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!isFocused && !event.defaultPrevented) {
            Haptics.selectionAsync().catch(() => {});
            navigation.navigate(route.name);
          }
        };

        const onLongPress = () => {
          navigation.emit({ type: 'tabLongPress', target: route.key });
        };

        return (
          <Pressable
            key={route.key}
            accessibilityRole="button"
            accessibilityState={isFocused ? { selected: true } : {}}
            accessibilityLabel={options.tabBarAccessibilityLabel || label}
            onPress={onPress}
            onLongPress={onLongPress}
            style={({ pressed }) => [
              styles.tabItem,
              pressed && { opacity: 0.82 },
            ]}
          >
            <Ionicons
              name={isFocused ? icons.active : icons.inactive}
              size={20}
              color={isFocused ? FluidColors.accentMint : '#475569'}
            />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              style={[styles.tabLabel, isFocused && styles.tabLabelActive]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  const webBlurStyle =
    Platform.OS === 'web'
      ? ({ backdropFilter: 'blur(20px) saturate(180%)', WebkitBackdropFilter: 'blur(20px) saturate(180%)' } as any)
      : undefined;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.outerWrap, { bottom: bottomOffset }]}
    >
      <View style={styles.shadowShell}>
        {Platform.OS === 'ios' ? (
          <BlurView
            intensity={FLUID_BLUR_INTENSITY.nav}
            tint="light"
            style={styles.bar}
          >
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: 'rgba(255, 255, 255, 0.64)' },
              ]}
            />
            <View pointerEvents="none" style={styles.topGleam} />
            {renderBarContent()}
          </BlurView>
        ) : (
          <View
            style={[
              styles.bar,
              {
                backgroundColor:
                  Platform.OS === 'web' ? 'rgba(255, 255, 255, 0.86)' : '#F6FBFC',
              },
              webBlurStyle,
            ]}
          >
            <View pointerEvents="none" style={styles.topGleam} />
            {renderBarContent()}
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  outerWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
  },
  shadowShell: {
    borderRadius: 32,
    backgroundColor: Platform.OS === 'android' ? '#F6FBFC' : 'transparent',
    ...FluidShadows.floating,
  },
  bar: {
    borderRadius: 32,
    overflow: 'hidden',
    borderWidth: 1.25,
    borderColor:
      Platform.OS === 'android' ? 'rgba(18, 70, 78, 0.10)' : 'rgba(255, 255, 255, 0.94)',
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  topGleam: {
    position: 'absolute',
    top: 0,
    left: 22,
    right: 22,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    position: 'relative',
  },
  glidingPill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: FluidRadii.pill,
    backgroundColor: FluidColors.accentTeal,
    shadowColor: '#12464E',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: Platform.OS === 'ios' ? 0.34 : 0,
    shadowRadius: 12,
    elevation: 0, // Must stay 0 so Android never paints opaque pill ON TOP OF tab icons/labels
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_TARGET + 4,
    borderRadius: FluidRadii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 2,
    zIndex: 1,
  },
  tabLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#475569',
    textAlign: 'center',
    ...FluidTypography.base,
  },
  tabLabelActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
});
