import React from 'react';
import { Platform, StyleSheet, View, ViewStyle, StyleProp } from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import {
  FLUID_BLUR_INTENSITY,
  FluidColors,
  FluidRadii,
  FluidShadows,
} from '../../theme/fluidTokens';

interface GlassCardProps {
  children: React.ReactNode;
  variant?: 'glass' | 'elevated' | 'clinical' | 'teal';
  radius?: number;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * Layered Apple Fluid Clinical surface card.
 * - 'glass' / 'elevated': Native BlurView on iOS (with inner tint overlay), CSS backdropFilter on Web, crisp opaque tinted fill on Android.
 * - 'clinical': Solid opaque white surface (zero blur) for wound photography, metrics & forms.
 * - 'teal': Signature solid Deep Teal #12464E hero surface with subtle mint specular border.
 */
export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  variant = 'glass',
  radius = FluidRadii.card,
  style,
  contentStyle,
}) => {
  const flatStyle = StyleSheet.flatten(style) as ViewStyle | undefined;
  const shouldFill = Boolean(
    flatStyle &&
      (flatStyle.flex !== undefined ||
        flatStyle.flexGrow !== undefined ||
        flatStyle.height !== undefined)
  );
  const fillStyle = shouldFill ? styles.fill : undefined;

  if (variant === 'teal') {
    return (
      <View style={[styles.tealShadowWrap, { borderRadius: radius }, style]}>
        <LinearGradient
          colors={['#145059', '#12464E', '#0D353C']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.tealInner, { borderRadius: radius }, fillStyle, contentStyle]}
        >
          {children}
        </LinearGradient>
      </View>
    );
  }

  if (variant === 'clinical') {
    return (
      <View
        style={[
          styles.shadowWrap,
          { borderRadius: radius, backgroundColor: FluidColors.glassClinical },
          style,
        ]}
      >
        <View style={[styles.clinicalInner, { borderRadius: radius }, fillStyle, contentStyle]}>
          {children}
        </View>
      </View>
    );
  }

  const isElevated = variant === 'elevated';
  const androidFill = isElevated ? FluidColors.cardSurfaceStrong : FluidColors.cardSurface;
  const iosFill = isElevated ? FluidColors.glassElevatedIOS : FluidColors.glassSurfaceIOS;
  const blurIntensity = isElevated
    ? FLUID_BLUR_INTENSITY.elevated
    : FLUID_BLUR_INTENSITY.light;

  const webBlurStyle =
    Platform.OS === 'web'
      ? ({ backdropFilter: 'blur(20px) saturate(180%)', WebkitBackdropFilter: 'blur(20px) saturate(180%)' } as any)
      : undefined;

  return (
    <View
      style={[
        styles.shadowWrap,
        {
          borderRadius: radius,
          backgroundColor: Platform.OS === 'android' ? androidFill : 'transparent',
        },
        style,
      ]}
    >
      {Platform.OS === 'ios' ? (
        <BlurView
          intensity={blurIntensity}
          tint="light"
          style={[styles.blurOuter, { borderRadius: radius }, fillStyle]}
        >
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: iosFill }]}
          />
          <View pointerEvents="none" style={styles.topGleam} />
          <View style={[styles.innerContent, fillStyle, contentStyle]}>{children}</View>
        </BlurView>
      ) : Platform.OS === 'web' ? (
        <View
          style={[
            styles.blurOuter,
            {
              borderRadius: radius,
              backgroundColor: FluidColors.glassSurfaceAndroid,
            },
            webBlurStyle,
            fillStyle,
          ]}
        >
          <View pointerEvents="none" style={styles.topGleam} />
          <View style={[styles.innerContent, fillStyle, contentStyle]}>{children}</View>
        </View>
      ) : (
        <LinearGradient
          colors={isElevated ? ['#FFFFFF', '#FAFDFE'] : ['#FFFFFF', '#F5FAFC']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={[styles.blurOuter, { borderRadius: radius }, fillStyle]}
        >
          <View pointerEvents="none" style={styles.topGleam} />
          <View style={[styles.innerContent, fillStyle, contentStyle]}>{children}</View>
        </LinearGradient>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  shadowWrap: {
    ...FluidShadows.card,
  },
  tealShadowWrap: {
    backgroundColor: FluidColors.accentTeal,
    shadowColor: '#0F3D44',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.28,
    shadowRadius: 24,
    elevation: Platform.OS === 'android' ? 4 : 0,
  },
  tealInner: {
    backgroundColor: FluidColors.accentTeal,
    borderWidth: 1,
    borderColor: 'rgba(172, 235, 167, 0.22)',
    padding: 16,
    overflow: 'hidden',
  },
  blurOuter: {
    overflow: 'hidden',
    borderWidth: 1,
    borderColor:
      Platform.OS === 'android' ? 'rgba(18, 70, 78, 0.09)' : FluidColors.specularBorderLight,
    position: 'relative',
  },
  topGleam: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
  },
  innerContent: {
    padding: 16,
  },
  clinicalInner: {
    backgroundColor: FluidColors.glassClinical,
    borderWidth: 1,
    borderColor: FluidColors.subtleBorder,
    padding: 16,
    overflow: 'hidden',
  },
});
