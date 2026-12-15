import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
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

  // Collision-free per-account patient identifier (never PT-<first6chars> of name!)
  const defaultPatientId = profile?.id
    ? `PT-U${String(profile.id).padStart(5, '0')}`
    : `PT-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  const [patientId] = useState(defaultPatientId);

  const hasInfection = Boolean(symptomFlags?.redness || symptomFlags?.warmth || symptomFlags?.swelling);
  const hasNeuropathy = Boolean(symptomFlags?.numbness || symptomFlags?.tingling);
  const hasUlcer = Boolean(symptomFlags?.ulcer);

  const [clinicalData, setClinicalData] = useState<SinbadClinicalData>(() => ({
    site: hasUlcer ? 'forefoot' : 'none',
    ischemia: 'normal_pulse',
    neuropathy: hasNeuropathy ? 'loss_of_sensation' : 'protective_sensation_intact',
    bacterialInfection: hasInfection ? 'present' : 'none',
    area: hasUlcer ? 'greater_or_equal_1cm' : 'less_than_1cm',
    depth: 'superficial',
    has_infection: hasInfection,
    has_neuropathy: hasNeuropathy,
    symptomFlags: symptomFlags,
  }));

  const handleNext = () => {
    if (!patientId.trim()) {
      Alert.alert('Missing Information', 'Please enter a Patient Identifier.');
      return;
    }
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
            <TouchableOpacity
              key={opt.value}
              style={[styles.optionCard, isSelected && styles.optionCardSelected]}
              onPress={() => onSelect(opt.value)}
            >
              <Text style={[styles.optionText, isSelected && styles.optionTextSelected]}>{opt.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 6, 18),
            paddingBottom: 36 + insets.bottom,
          },
        ]}
      >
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
            placeholder="e.g., PT-U00005"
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
          (site) => setClinicalData((prev: SinbadClinicalData) => ({ ...prev, site }))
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
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 20 },
  stepHeader: { fontSize: 13, fontWeight: '700', color: Colors.primaryTeal, marginBottom: 16 },
  calibrationCard: {
    backgroundColor: '#F0F9FF',
    borderColor: '#BAE6FD',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  calibrationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  calibrationTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0369A1',
  },
  calibrationSubtitle: {
    fontSize: 12,
    color: '#0284C7',
    lineHeight: 16,
  },
  inputGroup: { marginBottom: 20 },
  label: { fontSize: 14, fontWeight: '600', color: Colors.textPrimary, marginBottom: 6 },
  textInput: { height: 48, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 14, fontSize: 15, color: Colors.textPrimary },
  textInputReadOnly: { backgroundColor: '#F1F5F9', color: Colors.textSecondary },
  helperNote: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 4 },
  groupContainer: { marginBottom: 20 },
  groupTitle: { fontSize: 14, fontWeight: '600', color: Colors.textPrimary, marginBottom: 8 },
  optionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  optionCard: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white, flexGrow: 1, alignItems: 'center' },
  optionCardSelected: { borderColor: Colors.primaryTeal, backgroundColor: Colors.primaryLight },
  optionText: { fontSize: 13, color: Colors.textSecondary, textAlign: 'center' },
  optionTextSelected: { color: Colors.primaryDark, fontWeight: '700' },
  progressContainer: { marginBottom: 20 },
  progressTrack: { height: 6, backgroundColor: '#E2E8F0', borderRadius: 4, overflow: 'hidden', marginBottom: 8 },
  progressFill: { height: 6, backgroundColor: Colors.primaryTeal, borderRadius: 4 },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  progressStepDone: { fontSize: 11.5, fontWeight: '700', color: Colors.success },
  progressStepActive: { fontSize: 11.5, fontWeight: '900', color: Colors.primaryTeal },
  progressStepNext: { fontSize: 11.5, fontWeight: '600', color: Colors.textMuted },
});
