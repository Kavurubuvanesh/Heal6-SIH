import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { FluidColors, FluidTypography, MIN_TOUCH_TARGET } from '../../theme/fluidTokens';
import { FluidPressable } from './FluidPressable';

interface FluidModalHeaderProps {
  title: string;
  subtitle?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  onClose?: () => void;
  closeDisabled?: boolean;
  iconAccentColor?: string;
  rightSlot?: React.ReactNode;
  bottomSlot?: React.ReactNode;
}

/**
 * Signature solid Deep Teal #12464E modal header matched 1:1 with
 * Doctor Portal & Patient Web modal screenshots.
 */
export const FluidModalHeader: React.FC<FluidModalHeaderProps> = ({
  title,
  subtitle,
  icon,
  onClose,
  closeDisabled = false,
  iconAccentColor = FluidColors.accentMint,
  rightSlot,
  bottomSlot,
}) => {
  return (
    <LinearGradient
      colors={['#145059', '#12464E', '#0F3D44']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.header}
    >
      <View style={styles.topRow}>
        <View style={styles.leftGroup}>
          {Boolean(icon) && (
            <View style={styles.iconTile}>
              <Ionicons name={icon!} size={20} color={iconAccentColor} />
            </View>
          )}
          <View style={styles.titleWrap}>
            <Text style={styles.title} numberOfLines={2}>
              {title}
            </Text>
            {Boolean(subtitle) && (
              <Text style={styles.subtitle} numberOfLines={2}>
                {subtitle}
              </Text>
            )}
          </View>
        </View>
        <View style={styles.rightGroup}>
          {rightSlot}
          {onClose && (
            <FluidPressable
              haptic
              disabled={closeDisabled}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close dialog"
              style={[styles.closeBtn, closeDisabled && { opacity: 0.4 }]}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Ionicons name="close" size={19} color="rgba(255, 255, 255, 0.90)" />
            </FluidPressable>
          )}
        </View>
      </View>
      {bottomSlot ? <View style={styles.bottomSlot}>{bottomSlot}</View> : null}
    </LinearGradient>
  );
};

const styles = StyleSheet.create({
  header: {
    backgroundColor: FluidColors.accentTeal,
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(172, 235, 167, 0.18)',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  leftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    minWidth: 0,
  },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.25,
    lineHeight: 22,
    ...FluidTypography.base,
  },
  subtitle: {
    color: 'rgba(207, 229, 226, 0.88)',
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
    lineHeight: 18,
    ...FluidTypography.base,
  },
  rightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomSlot: {
    marginTop: 12,
  },
});
