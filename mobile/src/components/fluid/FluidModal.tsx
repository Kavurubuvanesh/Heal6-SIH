import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  ViewStyle,
  StyleProp,
} from 'react-native';
import { BlurView } from 'expo-blur';
import {
  FLUID_BLUR_INTENSITY,
  FLUID_SPRING_CONFIG,
  FluidColors,
  FluidRadii,
  FluidShadows,
  useReducedMotion,
} from '../../theme/fluidTokens';

interface FluidModalProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  variant?: 'center' | 'sheet';
  avoidKeyboard?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Spring-animated modal/sheet presentation with backdrop blur ramp-in/out
 * (iOS native BlurView, Web CSS backdrop-filter, Android crisp tinted scrim)
 * and guaranteed unmount safety so an interrupted close animation can never
 * leave an invisible touch-blocking Modal mounted.
 */
export const FluidModal: React.FC<FluidModalProps> = ({
  visible,
  onClose,
  children,
  variant = 'center',
  avoidKeyboard = false,
  style,
}) => {
  const reducedMotion = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  const [androidKbHeight, setAndroidKbHeight] = useState(0);
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    if (!avoidKeyboard || Platform.OS !== 'android' || !mounted) {
      setAndroidKbHeight(0);
      return;
    }
    const showSub = Keyboard.addListener('keyboardDidShow', (e) => {
      setAndroidKbHeight(e.endCoordinates?.height || 0);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setAndroidKbHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [avoidKeyboard, mounted]);
  const isClosingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  // 1. Mount immediately when visible turns true (no animation on detached view)
  useEffect(() => {
    if (visible) {
      clearCloseTimer();
      isClosingRef.current = false;
      setMounted(true);
    }
  }, [visible]);

  // 2. Drive enter/exit animation once mounted state matches
  useEffect(() => {
    if (!mounted) return;

    if (visible) {
      clearCloseTimer();
      isClosingRef.current = false;
      if (reducedMotion) {
        progress.stopAnimation();
        progress.setValue(1);
        return;
      }
      progress.stopAnimation();
      Animated.spring(progress, {
        toValue: 1,
        stiffness: 330,
        damping: 30,
        mass: 1,
        useNativeDriver: true,
      }).start();
    } else {
      isClosingRef.current = true;
      clearCloseTimer();
      if (reducedMotion) {
        progress.stopAnimation();
        progress.setValue(0);
        setMounted(false);
        return;
      }
      // Guarantee unmount even if OS cancels animation (e.g. Animator Duration Scale = 0)
      closeTimerRef.current = setTimeout(() => {
        if (isClosingRef.current) {
          setMounted(false);
        }
      }, 240);

      progress.stopAnimation();
      Animated.timing(progress, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }).start(() => {
        clearCloseTimer();
        if (isClosingRef.current) {
          setMounted(false);
        }
      });
    }

    return () => {
      clearCloseTimer();
    };
  }, [visible, mounted, reducedMotion, progress]);

  const cardTransform = useMemo(
    () =>
      variant === 'sheet'
        ? {
            transform: [
              {
                translateY: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [220, 0],
                }),
              },
            ],
          }
        : {
            transform: [
              {
                scale: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.95, 1],
                }),
              },
              {
                translateY: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [14, 0],
                }),
              },
            ],
          },
    [variant, progress]
  );

  if (!mounted) {
    return null;
  }

  const webBackdropBlur =
    Platform.OS === 'web'
      ? ({ backdropFilter: 'blur(14px) saturate(135%)', WebkitBackdropFilter: 'blur(14px) saturate(135%)' } as any)
      : undefined;

  const handleBackdropPress = () => {
    if (!isClosingRef.current) {
      onClose();
    }
  };

  const content = (
    <View
      style={[
        styles.overlay,
        variant === 'sheet' && styles.sheetOverlay,
        Platform.OS === 'android' && androidKbHeight > 0 && { paddingBottom: androidKbHeight + 12 },
      ]}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          styles.backdrop,
          webBackdropBlur,
          { opacity: progress },
        ]}
      >
        {Platform.OS === 'ios' && (
          <BlurView
            intensity={FLUID_BLUR_INTENSITY.modalBackdrop}
            tint="dark"
            style={StyleSheet.absoluteFill}
          />
        )}
        <Pressable style={StyleSheet.absoluteFill} onPress={handleBackdropPress} />
      </Animated.View>
      <Animated.View
        style={[
          styles.cardShadow,
          variant === 'sheet' && styles.sheetCardShadow,
          { opacity: progress },
          cardTransform,
          style,
        ]}
      >
        <View
          style={[
            styles.cardInner,
            variant === 'sheet' && styles.sheetCardInner,
          ]}
        >
          {variant === 'sheet' && <View pointerEvents="none" style={styles.grabHandle} />}
          {children}
        </View>
      </Animated.View>
    </View>
  );

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onRequestClose={handleBackdropPress}
      statusBarTranslucent
    >
      {avoidKeyboard && Platform.OS === 'ios' ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          {content}
        </KeyboardAvoidingView>
      ) : (
        content
      )}
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  sheetOverlay: {
    justifyContent: 'flex-end',
    padding: 0,
  },
  backdrop: {
    backgroundColor: Platform.OS === 'ios' ? 'rgba(10, 32, 40, 0.36)' : 'rgba(10, 32, 40, 0.58)',
  },
  cardShadow: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '90%',
    borderRadius: FluidRadii.sheet,
    backgroundColor: FluidColors.glassClinical,
    ...(Platform.OS === 'ios' ? FluidShadows.sheet : { elevation: 0 }),
  },
  grabHandle: {
    position: 'absolute',
    top: 8,
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.36)',
    zIndex: 10,
  },
  sheetCardShadow: {
    maxWidth: '100%',
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  cardInner: {
    width: '100%',
    maxHeight: '100%',
    backgroundColor: FluidColors.glassClinical,
    borderRadius: FluidRadii.sheet,
    borderWidth: Platform.OS === 'android' ? 1.25 : 1,
    borderColor:
      Platform.OS === 'android' ? 'rgba(18, 70, 78, 0.14)' : 'rgba(255, 255, 255, 0.88)',
    overflow: 'hidden',
  },
  sheetCardInner: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    borderRightWidth: 0,
  },
});
