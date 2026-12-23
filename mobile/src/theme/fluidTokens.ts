import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, ViewStyle, TextStyle } from 'react-native';

/**
 * Apple Fluid Clinical Design System — Mobile Tokens
 * Matched 1:1 with Doctor Portal & Patient Web (Deep Teal #12464E + Mint Glow #ACEBA7).
 */

export const MIN_TOUCH_TARGET = 44;
export const FLUID_TAB_BAR_CLEARANCE = 108;

export const FluidRadii = {
  control: 14,
  card: 22,
  sheet: 28,
  buttonLg: 26,
  buttonMd: 24,
  buttonSm: 21,
  pill: 999,
} as const;

export const FluidSpacing = {
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
} as const;

export const FluidColors = {
  canvasStops: ['#D8EBF2', '#E8F3F7', '#DCF2E9'] as const,
  glassSurfaceIOS: 'rgba(255, 255, 255, 0.62)',
  glassSurfaceAndroid: 'rgba(255, 255, 255, 0.84)',
  glassElevatedIOS: 'rgba(255, 255, 255, 0.78)',
  glassElevatedAndroid: 'rgba(255, 255, 255, 0.92)',
  cardSurface: Platform.OS === 'ios' ? 'rgba(255, 255, 255, 0.86)' : '#F9FCFD',
  cardSurfaceStrong: Platform.OS === 'ios' ? 'rgba(255, 255, 255, 0.94)' : '#FFFFFF',
  buttonSurface: Platform.OS === 'ios' ? 'rgba(255, 255, 255, 0.94)' : '#FFFFFF',
  glassClinical: '#FFFFFF',
  glassDarkIOS: 'rgba(12, 34, 42, 0.52)',
  glassDarkAndroid: 'rgba(12, 34, 42, 0.80)',
  specularBorderLight: 'rgba(255, 255, 255, 0.92)',
  specularBorderDark: 'rgba(255, 255, 255, 0.22)',
  subtleBorder: 'rgba(18, 70, 78, 0.10)',
  accentTeal: '#12464E',
  accentTealDark: '#0F3D44',
  accentMint: '#ACEBA7',
  tintTeal: '#EDF7F6',
  status: {
    low: { bg: '#ECFDF5', border: '#A7F3D0', text: '#047857', dot: '#059669' },
    moderate: { bg: '#FFFBEB', border: '#FCD34D', text: '#92400E', dot: '#D97706' },
    critical: { bg: '#FFF1F2', border: '#FDA4AF', text: '#9F1239', dot: '#E11D48' },
    info: { bg: '#F0F9FF', border: '#BAE6FD', text: '#075985', dot: '#0284C7' },
    neutral: { bg: '#F1F5F9', border: '#CBD5E1', text: '#334155', dot: '#64748B' },
    accent: { bg: '#EDF7F6', border: 'rgba(18, 70, 78, 0.18)', text: '#0F3D44', dot: '#12464E' },
    mint: { bg: '#ACEBA7', border: '#8FD989', text: '#0F3D44', dot: '#12464E' },
  },
} as const;

export const FluidShadows: Record<'card' | 'floating' | 'sheet' | 'buttonPrimary', ViewStyle> = {
  card: {
    shadowColor: '#0F2A36',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: Platform.OS === 'android' ? 2 : 0,
  },
  floating: {
    shadowColor: '#0F2A36',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.14,
    shadowRadius: 30,
    elevation: Platform.OS === 'android' ? 6 : 0,
  },
  sheet: {
    shadowColor: '#091A22',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.22,
    shadowRadius: 32,
    elevation: Platform.OS === 'android' ? 14 : 0,
  },
  buttonPrimary: {
    shadowColor: '#0F3D44',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22,
    shadowRadius: 14,
    elevation: Platform.OS === 'android' ? 2 : 0,
  },
};

export const FluidTypography = {
  base: (Platform.OS === 'android' ? { includeFontPadding: false } : {}) as TextStyle,
  tabularNums: {
    fontVariant: ['tabular-nums'],
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  } as TextStyle,
  display: {
    letterSpacing: -0.5,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  } as TextStyle,
  screenTitle: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.45,
    lineHeight: 30,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  } as TextStyle,
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.25,
    lineHeight: 22,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  } as TextStyle,
  badge: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  } as TextStyle,
};

export const FLUID_SPRING_CONFIG = {
  stiffness: 350,
  damping: 30,
  mass: 1,
  useNativeDriver: true,
};

export const FLUID_PRESS_SCALE = 0.97;

export const FLUID_BLUR_INTENSITY = {
  light: Platform.OS === 'ios' ? 62 : 0,
  elevated: Platform.OS === 'ios' ? 76 : 0,
  nav: Platform.OS === 'ios' ? 84 : 0,
  darkCamera: Platform.OS === 'ios' ? 42 : 0,
  modalBackdrop: Platform.OS === 'ios' ? 36 : 0,
};

let sharedReducedMotion = false;
let reducedMotionInitialized = false;
let reducedMotionSubscription: { remove?: () => void } | null = null;
const reducedMotionListeners = new Set<(val: boolean) => void>();

function ensureReducedMotionStore() {
  if (reducedMotionInitialized) return;
  reducedMotionInitialized = true;

  AccessibilityInfo.isReduceMotionEnabled()
    .then((val) => {
      const next = Boolean(val);
      if (next !== sharedReducedMotion) {
        sharedReducedMotion = next;
        reducedMotionListeners.forEach((cb) => cb(next));
      }
    })
    .catch(() => {});

  reducedMotionSubscription =
    AccessibilityInfo.addEventListener?.('reduceMotionChanged', (val) => {
      const next = Boolean(val);
      if (next !== sharedReducedMotion) {
        sharedReducedMotion = next;
        reducedMotionListeners.forEach((cb) => cb(next));
      }
    }) || null;
}

/**
 * Tracks OS "Reduce Motion" preference via a single shared native listener
 * so dozens of FluidPressable instances never cause duplicate IPC calls.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    ensureReducedMotionStore();
    return sharedReducedMotion;
  });

  useEffect(() => {
    ensureReducedMotionStore();
    const listener = (val: boolean) => setReduced(val);
    reducedMotionListeners.add(listener);
    if (sharedReducedMotion !== reduced) {
      setReduced(sharedReducedMotion);
    }
    return () => {
      reducedMotionListeners.delete(listener);
      if (reducedMotionListeners.size === 0 && reducedMotionSubscription) {
        reducedMotionSubscription.remove?.();
        reducedMotionSubscription = null;
        reducedMotionInitialized = false;
      }
    };
  }, []);

  return reduced;
}
