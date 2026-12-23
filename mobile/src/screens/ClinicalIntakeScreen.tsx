import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidPressable } from '../components/fluid';
import { FluidColors, FluidRadii, FluidShadows, FluidTypography, MIN_TOUCH_TARGET } from '../theme/fluidTokens';
import { Heal6Button } from '../components/common/Heal6Button';
import { SinbadClinicalData } from '../types/sinbad.types';
import { ScanStackParamList, ROUTES } from '../navigation/routes';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';

type Props = NativeStackScreenProps<ScanStackParamList, 'ClinicalIntake'>;

export const ClinicalIntakeScreen = ({ route, navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { imageUri, cropData } = route.params;
  const { symptomFlags, profile, language } = useApp();
  const t = getDictionary(language);

  const activeSymptomNames = Object.entries(symptomFlags || {})
    .filter(([_, v]) => Boolean(v))
    .map(([k]) => k.charAt(0).toUpperCase() + k.slice(1));

  // Let the server resolve the authenticated user's canonical MRN so existing charts are never split or collided
  const patientId = '';

  const infCount = [symptomFlags?.redness, symptomFlags?.warmth, symptomFlags?.swelling].filter(Boolean).length;
  const hasPurulence = Boolean((symptomFlags as any)?.pus || (symptomFlags as any)?.drainage);
  const hasInfection = infCount >= 2 || hasPurulence;
  const hasNeuropathy = Boolean(symptomFlags?.numbness || symptomFlags?.tingling);
  const hasUlcer = Boolean(symptomFlags?.ulcer);

  const locationLabelForSite = (siteVal: SinbadClinicalData['site']) =>
    siteVal === 'midfoot'
      ? 'Plantar Hindfoot / Midfoot'
      : siteVal === 'forefoot'
      ? 'Plantar Forefoot'
      : 'Intact Foot Screening';

  const [clinicalData, setClinicalData] = useState<SinbadClinicalData>(() => ({
    site: hasUlcer ? 'forefoot' : 'none',
    ischemia: 'normal_pulse',
    neuropathy: hasNeuropathy ? 'loss_of_sensation' : 'protective_sensation_intact',
    bacterialInfection: hasInfection ? 'present' : 'none',
    area: hasUlcer ? 'greater_or_equal_1cm' : 'less_than_1cm',
    depth: 'superficial',
    has_infection: hasInfection,
    has_neuropathy: hasNeuropathy,
    locationLabel: locationLabelForSite(hasUlcer ? 'forefoot' : 'none'),
    symptomFlags: symptomFlags,
    consentAccepted: true,
    consentVersion: '2026-12-v1',
  }));

  const handleNext = () => {
    navigation.navigate(ROUTES.ANALYSIS_LOADING, { imageUri, patientId, clinicalData, cropData });
  };

  const renderSelectGroup = <T extends string>(
    title: string,
    currentValue: T,
    options: { label: string; value: T }[],
    onSelect: (val: T) => void
  ) => (
    <View style={styles.groupContainer}>
      <Text style={styles.groupTitle}>{title}</Text>
      <View style={styles.optionsRow}>
        {options.map((opt) => {
          const isSelected = currentValue === opt.value;
          return (
            <FluidPressable
              key={opt.value}
              haptic
              containerStyle={{ flexGrow: 1, maxWidth: '100%' }}
              style={[styles.optionCard, isSelected && styles.optionCardSelected]}
              onPress={() => onSelect(opt.value)}
            >
              <Text style={[styles.optionText, isSelected && styles.optionTextSelected]}>{opt.label}</Text>
            </FluidPressable>
          );
        })}
      </View>
    </View>
  );

  return (
    <AmbientCanvas>
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 8, 20),
            paddingBottom: 36 + insets.bottom,
          },
        ]}
      >
        {/* Header with Back Button */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          {navigation.canGoBack() && (
            <FluidPressable
              haptic
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: 'rgba(18, 70, 78, 0.14)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              onPress={() => navigation.goBack()}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Go back"
            >
              <Ionicons name="chevron-back" size={20} color={Colors.primaryDark} />
            </FluidPressable>
          )}
          <Text style={{ ...FluidTypography.screenTitle, color: Colors.primaryDark, flex: 1, minWidth: 0 }}>
            {t.stepSinbad || 'Quick Foot Check'}
          </Text>
        </View>
        {/* Visual Step Progress Bar */}
        <View style={styles.progressContainer}>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: '66.6%' }]} />
          </View>
          <View style={styles.progressLabels}>
            <Text style={styles.progressStepDone}>{t.stepPhoto || '✓ Photo'}</Text>
            <Text style={styles.progressStepActive}>{t.stepSinbad || 'Quick Foot Check'}</Text>
            <Text style={styles.progressStepNext}>{t.stepAnalysis || 'Results'}</Text>
          </View>
        </View>

        {activeSymptomNames.length > 0 && (
          <View style={styles.calibrationCard}>
            <View style={styles.calibrationHeader}>
              <Ionicons name="sparkles" size={16} color={Colors.primaryTeal} />
              <Text style={styles.calibrationTitle}>{t.calibratedFromSymptoms || 'Pre-filled from Your Symptoms'}</Text>
            </View>
            <Text style={styles.calibrationSubtitle}>
              {t.calibratedSubtitle || 'Answers pre-selected based on: '}{activeSymptomNames.join(', ')}
            </Text>
          </View>
        )}

        <View style={styles.inputGroup}>
          <Text style={styles.label}>{t.patientIdentifierLabel || 'Your Clinic Reference ID (Auto-filled)'}</Text>
          <TextInput
            style={[styles.textInput, styles.textInputReadOnly]}
            placeholder="Auto-assigned on upload"
            value={patientId}
            editable={false}
          />
          <Text style={styles.helperNote}>Linked to your signed-in account</Text>
        </View>

        {renderSelectGroup(
          t.siteGroup || '1. Where on your foot is the sore or spot?',
          clinicalData.site,
          [
            { label: t.siteForefoot || 'Toes or Ball of Foot', value: 'forefoot' },
            { label: t.siteMidfoot || 'Arch or Heel', value: 'midfoot' },
            { label: t.siteNone || 'No Sore Visible', value: 'none' },
          ],
          (site) =>
            setClinicalData((prev: SinbadClinicalData) => ({
              ...prev,
              site,
              locationLabel: locationLabelForSite(site),
            }))
        )}

        {renderSelectGroup(
          t.ischemiaGroup || '2. Foot Circulation (Blood Flow)',
          clinicalData.ischemia,
          [
            { label: t.ischemiaNormal || 'Feet Feel Warm / Normal', value: 'normal_pulse' },
            { label: t.ischemiaReduced || 'Cold Foot / Poor Circulation', value: 'reduced_or_absent' },
          ],
          (ischemia) => setClinicalData((prev: SinbadClinicalData) => ({ ...prev, ischemia }))
        )}

        {renderSelectGroup(
          t.neuropathyGroup || '3. Foot Feeling / Sensation',
          clinicalData.neuropathy,
          [
            { label: t.neuropathyIntact || 'Normal Feeling', value: 'protective_sensation_intact' },
            { label: t.neuropathyLoss || 'Numbness or Tingling', value: 'loss_of_sensation' },
          ],
          (neuropathy) =>
            setClinicalData((prev: SinbadClinicalData) => ({
              ...prev,
              neuropathy,
              has_neuropathy: neuropathy === 'loss_of_sensation',
            }))
        )}

        {renderSelectGroup(
          t.infectionGroup || '4. Signs of Infection (Redness, Swelling, Warmth, Pus)',
          clinicalData.bacterialInfection,
          [
            { label: t.infectionNone || 'None Noticed', value: 'none' },
            { label: t.infectionPresent || 'Yes — Red, Swollen, or Draining', value: 'present' },
          ],
          (bacterialInfection) =>
            setClinicalData((prev: SinbadClinicalData) => ({
              ...prev,
              bacterialInfection,
              has_infection: bacterialInfection === 'present',
            }))
        )}

        {renderSelectGroup(
          t.areaGroup || '5. Approximate Size of the Spot',
          clinicalData.area,
          [
            { label: t.areaLess || 'Small (smaller than a fingernail)', value: 'less_than_1cm' },
            { label: t.areaGreater || 'Larger (fingernail size or bigger)', value: 'greater_or_equal_1cm' },
          ],
          (area) => setClinicalData((prev: SinbadClinicalData) => ({ ...prev, area }))
        )}
        <Text style={styles.helperNote}>
          Recorded as context for your doctor. Official SINBAD area scoring requires a 25mm calibration marker in the photo.
        </Text>

        {renderSelectGroup(
          t.depthGroup || '6. How Deep Does It Look?',
          clinicalData.depth,
          [
            { label: t.depthSuperficial || 'Surface Skin Only', value: 'superficial' },
            { label: t.depthDeep || 'Deep Open Wound', value: 'deep_ulcer_or_bone' },
          ],
          (depth) => setClinicalData((prev: SinbadClinicalData) => ({ ...prev, depth }))
        )}

        <Heal6Button title={t.proceedToAnalysis || 'Proceed to Analysis'} onPress={handleNext} style={{ marginTop: 20, marginBottom: 30 }} />
      </ScrollView>
      </KeyboardAvoidingView>
    </AmbientCanvas>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 20 },
  stepHeader: { fontSize: 13, fontWeight: '700', color: Colors.primaryTeal, marginBottom: 16 },
  calibrationCard: {
    backgroundColor: '#EDF7F6',
    borderColor: 'rgba(18, 70, 78, 0.18)',
    borderWidth: 1.25,
    borderRadius: 20,
    padding: 14,
    marginBottom: 16,
    ...FluidShadows.card,
  },
  calibrationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  calibrationTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  calibrationSubtitle: {
    fontSize: 12,
    color: Colors.primaryTeal,
    lineHeight: 17,
  },
  inputGroup: { marginBottom: 16 },
  label: { fontSize: 13, fontWeight: '800', color: Colors.primaryDark, marginBottom: 6 },
  textInput: {
    height: 48,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: 14,
    paddingHorizontal: 14,
    fontSize: 15,
    color: Colors.primaryDark,
  },
  textInputReadOnly: { backgroundColor: '#EEF4F4', color: Colors.textSecondary },
  helperNote: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 4, marginBottom: 10 },
  groupContainer: {
    backgroundColor: FluidColors.cardSurface,
    borderRadius: 20,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    padding: 14,
    marginBottom: 12,
    ...FluidShadows.card,
  },
  groupTitle: { fontSize: 13.5, fontWeight: '800', color: Colors.primaryDark, marginBottom: 10 },
  optionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  optionCard: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionCardSelected: { borderColor: Colors.primaryTeal, backgroundColor: '#EDF7F6', borderWidth: 1.5 },
  optionText: { fontSize: 13, color: Colors.textSecondary, textAlign: 'center', fontWeight: '600', flexShrink: 1 },
  optionTextSelected: { color: Colors.primaryDark, fontWeight: '800' },
  progressContainer: { marginBottom: 18 },
  progressTrack: { height: 7, backgroundColor: 'rgba(18, 70, 78, 0.10)', borderRadius: FluidRadii.pill, overflow: 'hidden', marginBottom: 8 },
  progressFill: { height: 7, backgroundColor: Colors.primaryTeal, borderRadius: FluidRadii.pill },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  progressStepDone: { fontSize: 11.5, fontWeight: '800', color: Colors.success },
  progressStepActive: { fontSize: 11.5, fontWeight: '900', color: Colors.primaryDark },
  progressStepNext: { fontSize: 11.5, fontWeight: '600', color: Colors.textMuted },
});
