import React from 'react';
import { StyleSheet, Text, View, ViewStyle, StyleProp, ActivityIndicator } from 'react-native';
import { Colors } from '../../constants/colors';
import { FluidPressable } from '../fluid';
import { FluidColors, FluidRadii, FluidShadows, FluidTypography } from '../../theme/fluidTokens';

interface Heal6ButtonProps {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'outline';
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export const Heal6Button: React.FC<Heal6ButtonProps> = ({
  title,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  icon,
  style,
}) => {
  const isOutline = variant === 'outline';
  const isDisabled = disabled || loading;

  return (
    <FluidPressable
      haptic={!isDisabled}
      style={[
        styles.base,
        isOutline ? styles.outline : styles.primary,
        isDisabled && styles.disabled,
        style,
      ]}
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <View style={styles.content}>
        {loading ? (
          <ActivityIndicator color={isOutline ? Colors.primaryTeal : Colors.white} />
        ) : (
          <>
            {icon}
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              style={[
                styles.text,
                { flexShrink: 1 },
                isOutline ? styles.outlineText : styles.primaryText,
                icon ? { marginLeft: 8 } : undefined,
              ]}
            >
              {title}
            </Text>
          </>
        )}
      </View>
    </FluidPressable>
  );
};

const styles = StyleSheet.create({
  base: {
    minHeight: 50,
    borderRadius: FluidRadii.buttonLg,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 16,
  },
  primary: {
    backgroundColor: Colors.primaryTeal,
    ...FluidShadows.buttonPrimary,
  },
  outline: {
    backgroundColor: FluidColors.buttonSurface,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.24)',
    elevation: 0,
  },
  disabled: { opacity: 0.52, shadowOpacity: 0, elevation: 0 },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: 15, fontWeight: '800', letterSpacing: -0.15, ...FluidTypography.base },
  primaryText: { color: Colors.white },
  outlineText: { color: Colors.primaryDark },
});
