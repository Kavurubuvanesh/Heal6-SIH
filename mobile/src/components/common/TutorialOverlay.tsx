import React, { useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/colors';
import { AppStorage } from '../../services/appStorage';
import { useApp } from '../../context/AppContext';
import { getDictionary } from '../../constants/i18n';
import { FluidModal, FluidModalHeader, FluidPressable } from '../fluid';
import { FluidRadii, FluidShadows, FluidTypography, MIN_TOUCH_TARGET, useReducedMotion } from '../../theme/fluidTokens';

const ICONS: (keyof typeof Ionicons.glyphMap)[] = [
  'camera-outline',
  'document-text-outline',
  'medkit-outline',
  'book-outline',
];
const KEYS = ['tutorialScan', 'tutorialReports', 'tutorialAppointment', 'tutorialGuide'] as const;

export const TutorialOverlay = ({ visible, onClose }: { visible: boolean; onClose: () => void }) => {
  const { language } = useApp();
  const t = getDictionary(language);
  const reducedMotion = useReducedMotion();
  const [step, setStep] = useState(0);
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (reducedMotion) {
      fade.setValue(1);
      return;
    }
    fade.setValue(0.35);
    Animated.timing(fade, {
      toValue: 1,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [step, reducedMotion, fade]);

  const finish = async () => {
    try {
      await AppStorage.setTutorialComplete(true);
    } catch {
      // Never trap user inside tutorial overlay if storage write fails
    } finally {
      setStep(0);
      onClose();
    }
  };

  return (
    <FluidModal visible={visible} onClose={finish}>
      <FluidModalHeader
        title={t.tutorialTitle || 'Welcome to Heal6'}
        subtitle={`${step + 1} / 4 · ${t.quickTour || 'Quick Tour'}`}
        icon={ICONS[step]}
        onClose={finish}
        rightSlot={
          step < 3 ? (
            <FluidPressable
              haptic
              onPress={finish}
              style={styles.headerSkipPill}
              accessibilityRole="button"
              accessibilityLabel="Skip quick tour"
            >
              <Text style={styles.headerSkipText}>{t.skip || 'Skip'}</Text>
            </FluidPressable>
          ) : undefined
        }
      />
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={styles.bodyWrap}>
        <Animated.View style={{ opacity: fade, alignItems: 'center', width: '100%' }}>
          <View style={styles.iconBubble}>
            <Ionicons name={ICONS[step]} size={34} color={Colors.primaryTeal} />
          </View>
          <Text style={styles.stepTitle}>
            {[t.scanPrep, t.reportGuide, t.appointmentGuide, t.guideGuide][step]}
          </Text>
          <Text style={styles.body}>{t[KEYS[step]]}</Text>
        </Animated.View>
        <View style={styles.dots}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[styles.dot, i === step && styles.dotActive]} />
          ))}
        </View>
        <View style={styles.actions}>
          {step > 0 && (
            <FluidPressable
              haptic
              containerStyle={{ flex: 0.55 }}
              style={styles.backBtn}
              onPress={() => setStep(step - 1)}
            >
              <Text style={styles.backBtnText} numberOfLines={1}>{t.back || 'Back'}</Text>
            </FluidPressable>
          )}
          {step < 3 ? (
            <FluidPressable haptic containerStyle={{ flex: 1 }} style={styles.button} onPress={() => setStep(step + 1)}>
              <Text style={styles.buttonText} numberOfLines={1}>{t.next}</Text>
              <Ionicons name="arrow-forward" size={18} color={Colors.accentMint} />
            </FluidPressable>
          ) : (
            <FluidPressable haptic containerStyle={{ flex: 1 }} style={styles.button} onPress={finish}>
              <Ionicons name="checkmark-circle" size={18} color={Colors.accentMint} />
              <Text style={styles.buttonText} numberOfLines={1}>{t.done}</Text>
            </FluidPressable>
          )}
        </View>
        {step < 3 && (
          <FluidPressable style={styles.skipBtn} onPress={finish}>
            <Text style={styles.skipText}>{t.skip || 'Skip tour'}</Text>
          </FluidPressable>
        )}
      </ScrollView>
    </FluidModal>
  );
};

const styles = StyleSheet.create({
  bodyWrap: {
    backgroundColor: Colors.white,
    padding: 24,
    alignItems: 'center',
  },
  iconBubble: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: Colors.primaryLight,
    borderWidth: 1.5,
    borderColor: 'rgba(18, 70, 78, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  stepTitle: {
    color: Colors.primaryDark,
    fontSize: 18,
    fontWeight: '800',
    marginTop: 4,
    textAlign: 'center',
    letterSpacing: -0.3,
    ...FluidTypography.base,
  },
  body: {
    color: Colors.textSecondary,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    marginTop: 8,
  },
  dots: { flexDirection: 'row', marginVertical: 20, gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.disabled },
  dotActive: { width: 24, backgroundColor: Colors.primaryTeal },
  actions: { width: '100%', flexDirection: 'row', gap: 10 },
  backBtn: {
    minHeight: Math.max(50, MIN_TOUCH_TARGET),
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: FluidRadii.buttonLg,
    backgroundColor: '#EDF7F6',
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnText: { color: Colors.primaryDark, fontWeight: '700', fontSize: 14, ...FluidTypography.base },
  button: {
    minHeight: Math.max(50, MIN_TOUCH_TARGET),
    paddingVertical: 13,
    paddingHorizontal: 20,
    borderRadius: FluidRadii.buttonLg,
    backgroundColor: Colors.primaryTeal,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    ...FluidShadows.buttonPrimary,
  },
  buttonText: { color: Colors.white, fontWeight: '800', fontSize: 15, flexShrink: 1, ...FluidTypography.base },
  skipBtn: { marginTop: 10, paddingVertical: 6, paddingHorizontal: 14 },
  skipText: { fontSize: 12.5, fontWeight: '700', color: Colors.textMuted },
  headerSkipPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  headerSkipText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
    ...FluidTypography.base,
  },
});
