import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { FluidPressable } from '../fluid';

interface Props {
  compact?: boolean;
  onLongPress?: () => void;
  onPress?: () => void;
}

const HEAL6_LOGO_ASSET = require('../../../assets/heal6_logo.png');

/**
 * Original Heal6 brand logo shared across Doctor Portal, Patient Web & Mobile App
 * (1024x455 transparent RGBA, aspect ratio ~2.25:1).
 */
export const Heal6Logo = ({ compact = false, onLongPress, onPress }: Props) => {
  const content = (
    <View style={styles.wrap}>
      <Image
        source={HEAL6_LOGO_ASSET}
        resizeMode="contain"
        style={compact ? styles.logoImgCompact : styles.logoImgFull}
        accessibilityLabel="Heal6 - Diabetic Foot Risk Analysis"
      />
    </View>
  );

  if (onLongPress || onPress) {
    return (
      <FluidPressable
        haptic
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={700}
      >
        {content}
      </FluidPressable>
    );
  }

  return content;
};

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
  },
  logoImgFull: {
    width: 176,
    height: 78,
  },
  logoImgCompact: {
    width: 108,
    height: 48,
  },
});
