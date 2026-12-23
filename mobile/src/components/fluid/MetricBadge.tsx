import React from 'react';
import { StyleSheet, Text, View, ViewStyle, StyleProp } from 'react-native';
import { FluidColors, FluidRadii, FluidTypography } from '../../theme/fluidTokens';

export type MetricTone = keyof typeof FluidColors.status;

interface MetricBadgeProps {
  label: string;
  tone?: MetricTone;
  dot?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * WCAG AA semantic clinical status/metric pill with enforced tabular-nums.
 */
export const MetricBadge: React.FC<MetricBadgeProps> = ({
  label,
  tone = 'neutral',
  dot = false,
  style,
}) => {
  const palette = FluidColors.status[tone] || FluidColors.status.neutral;
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: palette.bg, borderColor: palette.border },
        style,
      ]}
    >
      {dot && <View style={[styles.dot, { backgroundColor: palette.dot }]} />}
      <Text numberOfLines={1} style={[styles.text, { color: palette.text, flexShrink: 1 }]}>
        {label}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: FluidRadii.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  text: {
    fontSize: 11.5,
    fontWeight: '800',
    ...FluidTypography.tabularNums,
  },
});
