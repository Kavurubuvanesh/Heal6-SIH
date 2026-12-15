import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { ScreeningService } from '../api/screeningService';
import { LocationService } from '../services/locationService';
import { OfflineStorage } from '../services/offlineStorage';
import { OfflineSyncQueue } from '../services/offlineSyncQueue';
import { PatientRecord } from '../types/assessment.types';
import { SinbadResponse } from '../types/sinbad.types';
import { RootStackParamList, ScanStackParamList, ROUTES } from '../navigation/routes';
import { useApp } from '../context/AppContext';
import { extractApiErrorMessage } from '../utils/errorFormat';

type Props = NativeStackScreenProps<ScanStackParamList, 'AnalysisLoading'>;

export const AnalysisLoadingScreen = ({ route, navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { profile } = useApp();
  const { imageUri, patientId, clinicalData, cropData } = route.params;
  const [step, setStep] = useState(1);
  const [queueing, setQueueing] = useState(false);
  const lastLocationRef = useRef<{ latitude: number | null; longitude: number | null }>({ latitude: null, longitude: null });
  const idempotencyKeyRef = useRef<string>(`mob-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [errorState, setErrorState] = useState<{ title: string; detail: string; isQualityIssue: boolean } | null>(null);

  useEffect(() => {
    executeAnalysis();
  }, []);

  const executeAnalysis = async () => {
    setErrorState(null);
    setUploadPct(null);
    setStep(1);
    const location = await LocationService.getCurrentLocation();
    lastLocationRef.current = location;
    setStep(2);
    try {
      if (__DEV__) console.log('⚡ [SCREENING] Submitting foot image to live AI backend...');
      const result: SinbadResponse = await ScreeningService.submit({
        patientIdentifier: patientId,
        image: { uri: imageUri, type: 'image/jpeg', name: 'foot_scan.jpg' },
        clinicalData,
        cropData,
        latitude: location.latitude ?? undefined,
        longitude: location.longitude ?? undefined,
        idempotencyKey: idempotencyKeyRef.current,
        onUploadProgress: (pct) => setUploadPct(pct),
      });
      if (__DEV__) console.log('✅ [SCREENING] Live ML pipeline result received:', result.reportNumber, result.aiDiagnostics?.task1Classification);
      setStep(3);

      const record: PatientRecord = {
        id: result.assessmentId,
        reportNumber: result.reportNumber,
        patientIdentifier: patientId,
        timestamp: result.generatedAt,
        imageUri,
        clinicalData,
        screeningResult: result,
        triageStatus: result.triageCategory,
        location,
        syncStatus: 'synced',
      };
      await OfflineStorage.saveAssessment(record, profile?.email);
      setTimeout(() => navigation.replace(ROUTES.RESULT_SUMMARY, { record, response: result }), 450);
    } catch (err: any) {
      const httpStatus = err?.response?.status;
      const serverDetail = extractApiErrorMessage(
        err,
        'Could not connect to the Heal6 clinical screening server.'
      );
      console.warn('⚠️ [SCREENING ERROR] Cloud analysis failed (fail-closed, no fake diagnosis):', serverDetail);

      const isQualityIssue = httpStatus === 422 || httpStatus === 400;
      setErrorState({
        title: isQualityIssue ? 'Photo Could Not Be Screened' : 'Cloud Analysis Unavailable — Not Diagnosed',
        detail: serverDetail,
        isQualityIssue,
      });
    }
  };

  const STEPS = [
    { label: 'Preparing photograph & visit context', icon: 'image-outline' as const },
    { label: 'Analyzing foot scan & tissue health', icon: 'hardware-chip-outline' as const },
    { label: 'Finalizing screening summary & PDF report', icon: 'document-text-outline' as const },
  ];

  const subtitles = [
    'Encoding image & capturing location metadata...',
    uploadPct !== null && uploadPct < 100
      ? `Uploading scan securely (${uploadPct}%)...`
      : 'Segmenting tissue & classifying wound markers...',
    'Generating your clinical screening PDF report...',
  ];

  const handleQueueOffline = async () => {
    if (queueing) return;
    setQueueing(true);
    try {
      await OfflineSyncQueue.enqueueScan({
        userEmail: profile?.email || null,
        patientIdentifier: patientId,
        imageUri,
        clinicalData,
        cropData,
        latitude: lastLocationRef.current.latitude,
        longitude: lastLocationRef.current.longitude,
      });
      const rootNav = navigation.getParent()?.getParent<NativeStackNavigationProp<RootStackParamList>>();
      Alert.alert(
        'Saved to Offline Sync Queue',
        'Your foot photo and clinical intake are safely queued on this device (no placeholder diagnosis was generated). They will upload automatically when your connection returns, or tap "Sync Now" on your Home screen.',
        [
          {
            text: 'Go to Home',
            onPress: () => {
              if (rootNav) {
                rootNav.navigate(ROUTES.MAIN_APP, { screen: ROUTES.HOME });
              } else {
                navigation.popToTop();
              }
            },
          },
        ]
      );
    } catch {
      Alert.alert('Queue Failed', 'Could not store this scan in the offline queue. Please retry upload.');
    } finally {
      setQueueing(false);
    }
  };

  if (errorState) {
    return (
      <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.content}>
          <View style={[styles.brandBadge, { backgroundColor: errorState.isQualityIssue ? Colors.warning : Colors.danger }]}>
            <Ionicons name={errorState.isQualityIssue ? 'camera-outline' : 'cloud-offline-outline'} size={30} color={Colors.white} />
          </View>
          <Text style={[styles.brandLabel, { color: errorState.isQualityIssue ? Colors.warning : Colors.danger }]}>
            No Automated Result Generated
          </Text>
          <Text style={styles.title}>{errorState.title}</Text>
          <Text style={styles.errorDetail}>{errorState.detail}</Text>

          <View style={styles.safetyBox}>
            <Ionicons name="shield-checkmark-outline" size={18} color="#92400E" style={{ marginTop: 1 }} />
            <Text style={styles.safetyBoxText}>
              For your safety, Heal6 never generates a placeholder &ldquo;Normal&rdquo; result when the photo is unclear or the server is unreachable. If you notice redness, swelling, warmth, drainage, or fever, seek medical evaluation right away.
            </Text>
          </View>

          <View style={styles.errorActions}>
            {!errorState.isQualityIssue && (
              <>
                <TouchableOpacity style={styles.retryBtn} onPress={executeAnalysis} activeOpacity={0.85}>
                  <Ionicons name="refresh" size={18} color={Colors.white} />
                  <Text style={styles.retryBtnText}>Retry Upload Now</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.queueBtn}
                  onPress={handleQueueOffline}
                  disabled={queueing}
                  activeOpacity={0.85}
                >
                  <Ionicons name="cloud-upload-outline" size={18} color="#92400E" />
                  <Text style={styles.queueBtnText}>
                    {queueing ? 'Saving to Queue...' : 'Save & Auto-Sync When Online'}
                  </Text>
                </TouchableOpacity>
              </>
            )}
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => {
                if (errorState.isQualityIssue) {
                  navigation.navigate(ROUTES.CAMERA_SCAN);
                } else {
                  navigation.goBack();
                }
              }}
              activeOpacity={0.85}
            >
              <Ionicons name={errorState.isQualityIssue ? 'camera-outline' : 'arrow-back'} size={18} color={Colors.primaryTeal} />
              <Text style={styles.backBtnText}>
                {errorState.isQualityIssue ? 'Retake Photo' : 'Go Back'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.content}>

        {/* Branded Header */}
        <View style={styles.brandBadge}>
          <Ionicons name="pulse" size={28} color={Colors.white} />
        </View>
        <Text style={styles.brandLabel}>Heal6 Screening Engine</Text>
        <Text style={styles.title}>Analyzing Foot Scan</Text>
        <Text style={styles.subtitle}>{subtitles[Math.min(step - 1, 2)]}</Text>

        {/* Step Cards */}
        <View style={styles.stepsCard}>
          {STEPS.map((s, i) => {
            const n = i + 1;
            const isDone = step > n;
            const isActive = step === n;
            const isPending = step < n;
            return (
              <View
                key={s.label}
                style={[
                  styles.stepRow,
                  i < STEPS.length - 1 && styles.stepRowBorder,
                  isActive && styles.stepRowActive,
                ]}
              >
                <View style={[
                  styles.stepIconBox,
                  isDone && styles.stepIconDone,
                  isActive && styles.stepIconActive,
                  isPending && styles.stepIconPending,
                ]}>
                  <Ionicons
                    name={isDone ? 'checkmark' : s.icon}
                    size={18}
                    color={isDone ? Colors.white : isActive ? Colors.primaryTeal : Colors.disabled}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[
                    styles.stepText,
                    isDone && styles.stepTextDone,
                    isActive && styles.stepTextActive,
                  ]}>
                    {s.label}
                  </Text>
                  {isActive && (
                    <Text style={styles.stepSubText}>Processing...</Text>
                  )}
                </View>
                {isActive && <ActivityIndicator size="small" color={Colors.primaryTeal} />}
              </View>
            );
          })}
        </View>

        <Text style={styles.footNote}>
          Clinical screening aid only — not a standalone medical diagnosis.
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  brandBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.primaryTeal,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    shadowColor: Colors.primaryTeal,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
  brandLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryTeal,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  title: { fontSize: 22, fontWeight: '900', color: Colors.textPrimary, textAlign: 'center' },
  subtitle: {
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 6,
    maxWidth: 300,
    marginBottom: 28,
  },
  errorDetail: {
    color: Colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 18,
    maxWidth: 320,
  },
  safetyBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    padding: 14,
    marginBottom: 22,
  },
  safetyBoxText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: '#78350F',
    fontWeight: '600',
  },
  errorActions: {
    width: '100%',
    gap: 10,
  },
  retryBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primaryTeal,
    paddingVertical: 14,
    borderRadius: 14,
  },
  retryBtnText: { color: Colors.white, fontSize: 14, fontWeight: '800' },
  queueBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    paddingVertical: 13,
    borderRadius: 14,
  },
  queueBtnText: { color: '#92400E', fontSize: 14, fontWeight: '800' },
  backBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.white,
    borderWidth: 1.5,
    borderColor: Colors.primaryTeal,
    paddingVertical: 13,
    borderRadius: 14,
  },
  backBtnText: { color: Colors.primaryTeal, fontSize: 14, fontWeight: '800' },
  stepsCard: {
    width: '100%',
    backgroundColor: Colors.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.border,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 3,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  stepRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  stepRowActive: {
    backgroundColor: Colors.primaryLight,
  },
  stepIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.white,
  },
  stepIconDone: {
    backgroundColor: Colors.success,
    borderColor: Colors.success,
  },
  stepIconActive: {
    borderColor: Colors.primaryTeal,
    backgroundColor: Colors.primaryLight,
  },
  stepIconPending: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
  },
  stepText: { fontSize: 13, fontWeight: '700', color: Colors.textMuted },
  stepTextDone: { color: Colors.success },
  stepTextActive: { color: Colors.primaryTeal, fontWeight: '800' },
  stepSubText: { fontSize: 11.5, color: Colors.primaryTeal, marginTop: 2 },
  footNote: {
    marginTop: 20,
    fontSize: 11,
    color: Colors.textMuted,
    fontWeight: '600',
    textAlign: 'center',
  },
});

export default AnalysisLoadingScreen;
