import React from 'react';
import { StyleSheet, View, ViewStyle, StyleProp } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { FluidColors } from '../../theme/fluidTokens';

interface AmbientCanvasProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Subtle multi-stop ambient canvas with soft feathered diagonal light washes
 * so translucent Liquid Glass cards & floating nav bars have depth with zero hard circle edges.
 */
export const AmbientCanvas: React.FC<AmbientCanvasProps> = ({ children, style }) => {
  return (
    <View style={[styles.root, style]}>
      <LinearGradient
        pointerEvents="none"
        colors={FluidColors.canvasStops}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {/* Feathered teal glow — top right */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(18, 70, 78, 0.14)', 'rgba(18, 70, 78, 0.05)', 'rgba(18, 70, 78, 0)']}
        locations={[0, 0.42, 1]}
        start={{ x: 1, y: 0 }}
        end={{ x: 0.25, y: 0.52 }}
        style={StyleSheet.absoluteFill}
      />
      {/* Feathered mint wash — mid left */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(172, 235, 167, 0.26)', 'rgba(172, 235, 167, 0.08)', 'rgba(172, 235, 167, 0)']}
        locations={[0, 0.45, 1]}
        start={{ x: 0, y: 0.36 }}
        end={{ x: 0.78, y: 0.62 }}
        style={StyleSheet.absoluteFill}
      />
      {/* Feathered cyan wash — bottom right */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(14, 165, 233, 0.12)', 'rgba(14, 165, 233, 0.04)', 'rgba(14, 165, 233, 0)']}
        locations={[0, 0.45, 1]}
        start={{ x: 1, y: 1 }}
        end={{ x: 0.15, y: 0.55 }}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#DFEEF4',
    overflow: 'hidden',
  },
});
