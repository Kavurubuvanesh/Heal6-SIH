import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  ViewStyle,
  StyleProp,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import {
  FLUID_SPRING_CONFIG,
  FluidColors,
  FluidRadii,
  FluidTypography,
  MIN_TOUCH_TARGET,
  useReducedMotion,
} from '../../theme/fluidTokens';

export interface FluidTabOption<T extends string = string> {
  id: T;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  count?: number;
}

interface FluidTabsProps<T extends string = string> {
  tabs: FluidTabOption<T>[];
  activeId: T;
  onChange: (id: T) => void;
  tone?: 'teal' | 'light' | 'mint-dark';
  style?: StyleProp<ViewStyle>;
}

/**
 * Animated segmented control with a spring-gliding pill indicator and >= 44px targets.
 * Tones match Doctor Portal & Patient Web 1:1:
 * - 'teal': Deep Teal #12464E active pill on light frosted track
 * - 'light': Crisp white active pill on light frosted track
 * - 'mint-dark': Glowing Mint #ACEBA7 active pill on dark translucent track (for #12464E modal headers)
 */
export function FluidTabs<T extends string = string>({
  tabs,
  activeId,
  onChange,
  tone = 'teal',
  style,
}: FluidTabsProps<T>) {
  const reducedMotion = useReducedMotion();
  const [innerWidth, setInnerWidth] = useState(0);
  const translateX = useRef(new Animated.Value(0)).current;
  const hasMeasuredRef = useRef(false);

  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId)
  );
  const pillWidth = tabs.length > 0 && innerWidth > 0 ? innerWidth / tabs.length : 0;

  useEffect(() => {
    if (pillWidth === 0) return;
    const target = activeIndex * pillWidth;
    if (!hasMeasuredRef.current || reducedMotion) {
      hasMeasuredRef.current = true;
      translateX.setValue(target);
      return;
    }
    Animated.spring(translateX, {
      toValue: target,
      ...FLUID_SPRING_CONFIG,
    }).start();
  }, [activeIndex, pillWidth, reducedMotion, translateX]);

  const handleLayout = (e: LayoutChangeEvent) => {
    setInnerWidth(e.nativeEvent.layout.width);
  };

  const trackToneStyle =
    tone === 'mint-dark'
      ? styles.trackMintDark
      : tone === 'light'
      ? styles.trackLight
      : styles.trackTeal;

  const pillToneStyle =
    tone === 'mint-dark'
      ? styles.pillMintDark
      : tone === 'light'
      ? styles.pillLight
      : styles.pillTeal;

  const getActiveTextColor = () =>
    tone === 'teal' ? '#FFFFFF' : FluidColors.accentTealDark;
  const getInactiveTextColor = () =>
    tone === 'mint-dark' ? 'rgba(255, 255, 255, 0.84)' : '#475569';
  const getActiveIconColor = () =>
    tone === 'mint-dark'
      ? FluidColors.accentTealDark
      : tone === 'light'
      ? FluidColors.accentTeal
      : FluidColors.accentMint;

  return (
    <View style={[styles.track, trackToneStyle, style]}>
      <View onLayout={handleLayout} style={styles.innerRow}>
        {pillWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.activePill,
              pillToneStyle,
              {
                width: pillWidth,
                transform: [{ translateX }],
              },
            ]}
          />
        )}
        {tabs.map((tab) => {
          const isActive = tab.id === activeId;
          const textColor = isActive ? getActiveTextColor() : getInactiveTextColor();
          const iconColor = isActive ? getActiveIconColor() : getInactiveTextColor();
          return (
            <Pressable
              key={tab.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              onPress={() => {
                if (tab.id !== activeId) {
                  Haptics.selectionAsync().catch(() => {});
                  onChange(tab.id);
                }
              }}
              style={({ pressed }) => [styles.tabBtn, pressed && { opacity: 0.84 }]}
            >
              {Boolean(tab.icon) && (
                <Ionicons name={tab.icon!} size={15} color={iconColor} />
              )}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[
                  styles.tabText,
                  { color: textColor },
                  isActive && styles.tabTextActive,
                ]}
              >
                {tab.label}
              </Text>
              {typeof tab.count === 'number' && (
                <View
                  style={[
                    styles.countPill,
                    isActive
                      ? tone === 'mint-dark'
                        ? { backgroundColor: 'rgba(15, 61, 68, 0.14)' }
                        : tone === 'light'
                        ? { backgroundColor: 'rgba(18, 70, 78, 0.10)' }
                        : { backgroundColor: 'rgba(255, 255, 255, 0.18)' }
                      : tone === 'mint-dark'
                      ? { backgroundColor: 'rgba(255, 255, 255, 0.14)' }
                      : { backgroundColor: 'rgba(15, 23, 42, 0.06)' },
                  ]}
                >
                  <Text style={[styles.countText, { color: textColor }]}>{tab.count}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    borderRadius: FluidRadii.pill,
    padding: 4,
    borderWidth: 1,
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  trackTeal: {
    backgroundColor: 'rgba(18, 70, 78, 0.08)',
    borderColor: 'rgba(18, 70, 78, 0.10)',
  },
  trackLight: {
    backgroundColor: 'rgba(18, 70, 78, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.72)',
  },
  trackMintDark: {
    backgroundColor: 'rgba(9, 43, 48, 0.62)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  activePill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: FluidRadii.pill,
    elevation: 0, // Must stay 0 so Android never paints opaque pill ON TOP OF tab text/icons
  },
  pillTeal: {
    backgroundColor: FluidColors.accentTeal,
    shadowColor: '#12464E',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: Platform.OS === 'ios' ? 0.28 : 0,
    shadowRadius: 8,
    elevation: 0,
  },
  pillLight: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#0F2A36',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: Platform.OS === 'ios' ? 0.12 : 0,
    shadowRadius: 8,
    elevation: 0,
  },
  pillMintDark: {
    backgroundColor: FluidColors.accentMint,
    shadowColor: '#ACEBA7',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: Platform.OS === 'ios' ? 0.42 : 0,
    shadowRadius: 10,
    elevation: 0,
  },
  tabBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
    borderRadius: FluidRadii.pill,
    zIndex: 1,
  },
  tabText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
    ...FluidTypography.base,
  },
  tabTextActive: {
    fontWeight: '800',
  },
  countPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: FluidRadii.pill,
  },
  countText: {
    fontSize: 11,
    fontWeight: '800',
    ...FluidTypography.tabularNums,
  },
});
