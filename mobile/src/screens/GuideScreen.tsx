import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../constants/colors';
import { AmbientCanvas } from '../components/fluid';
import { FLUID_TAB_BAR_CLEARANCE, FluidColors, FluidShadows, FluidTypography } from '../theme/fluidTokens';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';

export const GuideScreen = () => {
  const insets = useSafeAreaInsets();
  const { language } = useApp();
  const t = getDictionary(language);

  const patientTips = [
    {
      id: 'wash',
      icon: 'water' as const,
      iconColor: '#0284C7',
      bg: '#E0F2FE',
      step: t.step1Badge || 'Step 1',
      title: t.step1Title || 'Wash & Dry Gently Every Day',
      instructions: [
        t.step1Point1 || 'Wash feet daily in lukewarm water (test warmth with your elbow or thermometer, not your feet).',
        t.step1Point2 || 'Avoid soaking your feet for longer than 5 minutes to prevent skin softening and cracks.',
        t.step1Point3 || 'Pat dry thoroughly with a soft towel, paying extra attention to drying between each toe.',
        t.step1Point4 || 'Apply fragrance-free moisturizing lotion to heels and soles, but never between the toes.',
      ],
    },
    {
      id: 'inspect',
      icon: 'eye' as const,
      iconColor: '#059669',
      bg: '#DCFCE7',
      step: t.step2Badge || 'Step 2',
      title: t.step2Title || 'Daily Evening Visual Inspection',
      instructions: [
        t.step2Point1 || 'Inspect the soles, heels, and spaces between toes every evening under bright lighting.',
        t.step2Point2 || 'Use a hand mirror on the floor or ask a family member to check hard-to-see areas.',
        t.step2Point3 || 'Look closely for blisters, tiny cuts, skin redness, bruises, calluses, or unusual skin warmth.',
        t.step2Point4 || 'Never attempt to cut corns or calluses yourself with razor blades or chemical removers.',
      ],
    },
    {
      id: 'shoes',
      icon: 'shield-checkmark' as const,
      iconColor: '#7C3AED',
      bg: '#F3E8FF',
      step: t.step3Badge || 'Step 3',
      title: t.step3Title || 'Safe Footwear & Socks',
      instructions: [
        t.step3Point1 || 'Always wear clean, light-colored seamless cotton or moisture-wicking diabetic socks.',
        t.step3Point2 || 'Always reach inside your shoes with your hand before slipping your feet in to feel for pebbles or torn linings.',
        t.step3Point3 || 'Never walk barefoot, even indoors on carpets or tiled floors.',
        t.step3Point4 || 'Wear supportive, closed-toe shoes with cushioned soles that do not pinch your toes.',
      ],
    },
    {
      id: 'camera',
      icon: 'camera' as const,
      iconColor: Colors.primaryTeal,
      bg: '#EDF7F6',
      step: t.step4Badge || 'Step 4',
      title: t.step4Title || 'How to Take a Clear Screening Photo',
      instructions: [
        t.step4Point1 || 'Sit comfortably and rest your foot on a clean, flat surface in a brightly lit room.',
        t.step4Point2 || 'Hold the phone 20–30 cm away, keeping the camera lens parallel to the sole of your foot.',
        'Rest your foot against a clean, plain background with even room lighting and no dark shadows.',
        t.step4Point4 || 'Hold the camera steady and tap Capture once the foot is sharply in focus.',
      ],
    },
    {
      id: 'warning',
      icon: 'alert-circle' as const,
      iconColor: '#DC2626',
      bg: '#FEE2E2',
      step: t.step5Badge || 'Warning Signs',
      title: t.step5Title || 'When to Seek Urgent Medical Care',
      instructions: [
        t.step5Point1 || 'A sore or cut that does not improve after 48 hours.',
        t.step5Point2 || 'Spreading redness, swelling, or heat radiating from your foot.',
        t.step5Point3 || 'Any yellowish or cloudy fluid draining from a wound, or fever/chills.',
        t.step5Point4 || 'Skin turning dark purple, blue, or black — go to an Emergency Department immediately.',
      ],
    },
  ];

  return (
    <AmbientCanvas>
      <ScrollView
        showsVerticalScrollIndicator={false}
        style={[styles.container, { backgroundColor: 'transparent' }]}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 8, 18),
            paddingBottom: FLUID_TAB_BAR_CLEARANCE + insets.bottom,
          },
        ]}
      >
      <View style={styles.headerArea}>
        <Text style={styles.title}>{t.guideTitle || 'Foot Care & Prevention Guide'}</Text>
        <Text style={styles.lead}>{t.disclaimer}</Text>
      </View>

      <View style={styles.patientOnlyHeaderBadge}>
        <Ionicons name="shield-checkmark" size={15} color={Colors.primaryTeal} />
        <Text style={styles.patientOnlyHeaderBadgeText}>
          {t.diabeticSelfCareRoutine || 'Diabetic Foot Self-Care & Prevention Routine'}
        </Text>
      </View>

      <View style={styles.patientContainer}>
        <View style={styles.patientBanner}>
          <View style={styles.patientBannerIcon}>
            <Ionicons name="heart" size={24} color={Colors.primaryTeal} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.patientBannerTitle}>{t.dailyHabitsTitle || 'Daily Habits for Healthy Feet'}</Text>
            <Text style={styles.patientBannerSub}>
              {t.dailyHabitsSub || 'Consistent daily inspection and protective footwear help prevent serious diabetic foot complications.'}
            </Text>
          </View>
        </View>

        {patientTips.map((tip) => (
          <View key={tip.id} style={styles.tipCard}>
            <View style={styles.tipCardHeader}>
              <View style={[styles.tipIconCircle, { backgroundColor: tip.bg }]}>
                <Ionicons name={tip.icon} size={20} color={tip.iconColor} />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={[styles.tipStep, { color: tip.iconColor }]}>{tip.step}</Text>
                <Text style={styles.tipTitle}>{tip.title}</Text>
              </View>
            </View>

            <View style={styles.tipList}>
              {tip.instructions.map((inst, idx) => (
                <View key={idx} style={styles.tipBulletRow}>
                  <View style={[styles.bulletDot, { backgroundColor: tip.iconColor }]} />
                  <Text style={styles.tipBulletText}>{inst}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}
      </View>
      </ScrollView>
    </AmbientCanvas>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { paddingHorizontal: 16 },
  headerArea: { paddingVertical: 4 },
  title: { fontSize: 24, fontWeight: '900', color: Colors.textPrimary },
  lead: { fontSize: 13.5, color: Colors.textSecondary, lineHeight: 20, marginTop: 4 },
  patientOnlyHeaderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginTop: 12,
    marginBottom: 8,
    alignSelf: 'flex-start',
  },
  patientOnlyHeaderBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primaryDark,
    flexShrink: 1,
    ...FluidTypography.base,
  },
  patientContainer: {
    marginTop: 6,
    gap: 12,
  },
  patientBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 18,
    gap: 12,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.12)',
    ...FluidShadows.card,
  },
  patientBannerIcon: {
    width: 46,
    height: 46,
    borderRadius: 16,
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  patientBannerTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F3D44',
    letterSpacing: -0.2,
  },
  patientBannerSub: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 19,
    marginTop: 2,
  },
  tipCard: {
    backgroundColor: FluidColors.cardSurface,
    borderRadius: 24,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    padding: 18,
    ...FluidShadows.card,
  },
  tipCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  tipIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tipStep: {
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  tipTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: Colors.textPrimary,
    marginTop: 1,
  },
  tipList: {
    gap: 8,
  },
  tipBulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  bulletDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 8,
  },
  tipBulletText: {
    flex: 1,
    fontSize: 14,
    color: Colors.textSecondary,
    lineHeight: 21,
  },
});

export default GuideScreen;
