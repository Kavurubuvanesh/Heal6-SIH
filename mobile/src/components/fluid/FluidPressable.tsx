import React, { useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  PressableProps,
  StyleProp,
  StyleSheet,
  ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  FLUID_PRESS_SCALE,
  FLUID_SPRING_CONFIG,
  useReducedMotion,
} from '../../theme/fluidTokens';

interface FluidPressableProps extends Omit<PressableProps, 'style'> {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  haptic?: boolean;
  scaleTo?: number;
}

const HOIST_LAYOUT_KEYS = new Set([
  'flex',
  'flexGrow',
  'flexShrink',
  'flexBasis',
  'width',
  'maxWidth',
  'alignSelf',
  'position',
  'top',
  'bottom',
  'left',
  'right',
  'zIndex',
  'margin',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginHorizontal',
  'marginVertical',
  'marginStart',
  'marginEnd',
  'opacity',
]);

/**
 * Tactile spring-scale pressable (default scale: 0.97) with optional light haptic feedback.
 * Automatically hoists outer layout keys onto the Animated.View wrapper so flex/width/margin/
 * alignSelf/position never collapse inner Pressable children.
 */
export const FluidPressable: React.FC<FluidPressableProps> = ({
  children,
  style,
  containerStyle,
  haptic = false,
  scaleTo = FLUID_PRESS_SCALE,
  onPressIn,
  onPressOut,
  onPress,
  disabled,
  ...rest
}) => {
  const reducedMotion = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (disabled) {
      scale.stopAnimation();
      scale.setValue(1);
    }
  }, [disabled, scale]);

  const { outerStyle, innerStyle } = useMemo(() => {
    const flat = StyleSheet.flatten(style) as Record<string, any> | undefined;
    const hoisted: Record<string, any> = {};
    const inner: Record<string, any> = {};

    if (flat) {
      for (const [key, val] of Object.entries(flat)) {
        if (HOIST_LAYOUT_KEYS.has(key) || (key === 'minWidth' && val === 0)) {
          hoisted[key] = val;
        } else {
          inner[key] = val;
        }
      }
    }

    const flatContainer = StyleSheet.flatten(containerStyle) as Record<string, any> | undefined;
    const combinedOuter: Record<string, any> = {
      ...hoisted,
      ...(flatContainer || {}),
    };

    if (
      combinedOuter.width !== undefined ||
      combinedOuter.flex !== undefined ||
      combinedOuter.flexGrow !== undefined
    ) {
      inner.width = '100%';
    }
    if (flatContainer?.height !== undefined) {
      inner.height = '100%';
    }
    if (
      Platform.OS === 'android' &&
      (disabled || (typeof combinedOuter.opacity === 'number' && combinedOuter.opacity < 1))
    ) {
      inner.elevation = 0;
    }

    return {
      outerStyle: combinedOuter as ViewStyle,
      innerStyle: inner as ViewStyle,
    };
  }, [style, containerStyle, disabled]);

  const handlePressIn: PressableProps['onPressIn'] = (e) => {
    if (!disabled && !reducedMotion) {
      Animated.spring(scale, {
        toValue: scaleTo,
        stiffness: 460,
        damping: 32,
        mass: 1,
        useNativeDriver: true,
      }).start();
    }
    onPressIn?.(e);
  };

  const handlePressOut: PressableProps['onPressOut'] = (e) => {
    if (!reducedMotion) {
      Animated.spring(scale, {
        toValue: 1,
        stiffness: 350,
        damping: 28,
        mass: 1,
        useNativeDriver: true,
      }).start();
    }
    onPressOut?.(e);
  };

  const handlePress: PressableProps['onPress'] = (e) => {
    if (haptic && !disabled) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    onPress?.(e);
  };

  return (
    <Animated.View style={[outerStyle, { transform: [{ scale }] }]}>
      <Pressable
        disabled={disabled}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={handlePress}
        style={({ pressed }) => [
          innerStyle,
          pressed && reducedMotion && !disabled ? { opacity: 0.78 } : null,
        ]}
        {...rest}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
};
