import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/colors';
import type { FlashMode } from 'expo-camera';
import { FluidPressable } from '../fluid';
import { FLUID_BLUR_INTENSITY, FluidColors, MIN_TOUCH_TARGET } from '../../theme/fluidTokens';

interface FlashControlProps {
  flash: FlashMode;
  onToggle: () => void;
}

export const FlashControl: React.FC<FlashControlProps> = ({ flash, onToggle }) => {
  const isOn = flash === 'on';
  const icon = (
    <Ionicons
      name={isOn ? 'flash' : 'flash-off'}
      size={21}
      color={isOn ? FluidColors.accentMint : Colors.white}
    />
  );
  const borderStyle = isOn
    ? { borderColor: 'rgba(172, 235, 167, 0.75)', borderWidth: 1.5 }
    : { borderColor: FluidColors.specularBorderDark, borderWidth: 1 };

  return (
    <FluidPressable
      haptic
      onPress={onToggle}
      style={styles.outer}
      accessibilityRole="button"
      accessibilityLabel={isOn ? 'Turn camera flash off' : 'Turn camera flash on'}
    >
      {Platform.OS === 'ios' ? (
        <BlurView intensity={FLUID_BLUR_INTENSITY.darkCamera} tint="dark" style={[styles.iconBtn, borderStyle]}>
          {icon}
        </BlurView>
      ) : (
        <View style={[styles.iconBtn, { backgroundColor: FluidColors.glassDarkAndroid }, borderStyle]}>
          {icon}
        </View>
      )}
    </FluidPressable>
  );
};

const styles = StyleSheet.create({
  outer: {
    borderRadius: MIN_TOUCH_TARGET / 2,
    overflow: 'hidden',
  },
  iconBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: MIN_TOUCH_TARGET / 2,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
});
