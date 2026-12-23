import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  AppStateStatus,
  Image,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidModal, FluidModalHeader, FluidPressable, MetricBadge } from '../components/fluid';
import { FLUID_TAB_BAR_CLEARANCE, FluidColors, FluidRadii, FluidShadows, FluidTypography } from '../theme/fluidTokens';
import { RootStackParamList, ROUTES } from '../navigation/routes';
import { SinbadResponse } from '../types/sinbad.types';
import { PatientRecord } from '../types/assessment.types';
import { TriageCard } from '../components/common/TriageCard';
import { ScreeningService, PatientReferral } from '../api/screeningService';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';
import { downloadAndShareClinicalPdf } from '../utils/pdfDownload';
import { extractApiErrorMessage } from '../utils/errorFormat';

type ResultSummaryParams = { record: PatientRecord; response: SinbadResponse };
type Props = {
  route: { params: ResultSummaryParams };
  navigation: any;
};

export const ResultSummaryScreen = ({ route, navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const { record, response: initialResponse } = route.params;
  const [fullResponse, setFullResponse] = useState<SinbadResponse>(initialResponse);
  const response = fullResponse;
  const [openingPdf, setOpeningPdf] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const fetchedDetailForRef = useRef<string | null>(null);
  const lastVerifiedAtRef = useRef<string | null>(null);
  const [exportingFhir, setExportingFhir] = useState(false);
  const [requestingReverify, setRequestingReverify] = useState(false);
  const [reverifySent, setReverifySent] = useState(false);
  const [reverifyModalOpen, setReverifyModalOpen] = useState(false);
  const [reverifyNotes, setReverifyNotes] = useState('');
  const [reverifyPhotos, setReverifyPhotos] = useState<string[]>([]);
  const [imgLoadFailed, setImgLoadFailed] = useState(false);
  const [showMask, setShowMask] = useState(true);
  const [viewMode, setViewMode] = useState<'framed' | 'roi'>('framed');
  const [doctorReview, setDoctorReview] = useState<any>(null);
  const [referrals, setReferrals] = useState<PatientReferral[]>([]);
  const [acknowledgingRef, setAcknowledgingRef] = useState<string | null>(null);
  const { language } = useApp();
  const t = getDictionary(language);
  const tabNav = navigation.getParent?.();
  const rootFromParent = tabNav?.getParent?.() as NativeStackNavigationProp<RootStackParamList> | undefined;
  const root = (rootFromParent || navigation) as NativeStackNavigationProp<RootStackParamList>;
  const isInsideScanStack = Boolean(rootFromParent);
  const canGoBack = Boolean(navigation.canGoBack?.());

  const reportId = response.reportNumber || record.reportNumber || response.assessmentId || '';
  const patientIdentifier = (response as any).patientIdentifier || (response as any).patient_id || record.patientIdentifier || '';
  const isLocal = reportId.includes('LOCAL') || record.syncStatus === 'pending_upload';

  useEffect(() => {
    setFullResponse(initialResponse);
    fetchedDetailForRef.current = null;
    lastVerifiedAtRef.current = null;
    setImgLoadFailed(false);
    setDoctorReview(null);
    setReverifySent(false);
    setReverifyNotes('');
    setReverifyPhotos([]);
    setReverifyModalOpen(false);
    setShowMask(true);
    setViewMode('framed');
  }, [reportId, initialResponse]);

  useEffect(() => {
    if (isLocal || !reportId) return;
    const expectsHeavyOverlay = Boolean(
      fullResponse?.aiDiagnostics?.woundDetected ||
      fullResponse?.aiDiagnostics?.doctorConfirmedUlcerOverride ||
      Number(fullResponse?.aiDiagnostics?.calculatedAreaCm2 ?? 0) > 0
    );
    const hasHeavyFields = Boolean(
      fullResponse?.aiDiagnostics?.maskImageBase64 ||
      fullResponse?.aiDiagnostics?.croppedImageBase64 ||
      fullResponse?.aiDiagnostics?.volumetric?.depth_map_base64 ||
      fullResponse?.aiDiagnostics?.volumetric?.mesh_3d ||
      (!expectsHeavyOverlay && Boolean(fullResponse?.aiDiagnostics?.task1Classification))
    );
    const hasImageUri = Boolean(
      (fullResponse as any)?.originalImage ||
      (fullResponse as any)?.croppedImage ||
      record?.imageUri
    );
    if ((hasHeavyFields && hasImageUri && !imgLoadFailed) || fetchedDetailForRef.current === reportId) return;
    fetchedDetailForRef.current = reportId;
    let mounted = true;
    ScreeningService.getReportDetail(reportId)
      .then((detail) => {
        if (mounted && detail) {
          setFullResponse((prev) => ({ ...prev, ...detail }));
        }
      })
      .catch(() => {
        fetchedDetailForRef.current = null;
      });
    return () => {
      mounted = false;
    };
  }, [isLocal, reportId, fullResponse, imgLoadFailed, record?.imageUri]);

  const handleRefresh = useCallback(async () => {
    if (isLocal || !reportId) return;
    setRefreshing(true);
    try {
      const [detailRes, revRes, refsRes] = await Promise.allSettled([
        ScreeningService.getReportDetail(reportId),
        ScreeningService.getLatestDoctorReview(reportId || undefined),
        ScreeningService.getMyReferralsResult(),
      ]);
      if (detailRes.status === 'fulfilled' && detailRes.value) {
        setFullResponse((prev) => ({ ...prev, ...detailRes.value! }));
        setImgLoadFailed(false);
      }
      if (revRes.status === 'fulfilled' && revRes.value && revRes.value.ok !== false) {
        const rev = revRes.value;
        if (rev.reverificationRequested && !rev.hasReview) {
          setDoctorReview(null);
          setReverifySent(true);
        } else if (rev.hasReview && (!rev.reportNumber || rev.reportNumber === reportId)) {
          setDoctorReview(rev);
          setReverifySent(false);
        } else if (!rev.hasReview) {
          setDoctorReview(null);
          setReverifySent(false);
        }
      }
      if (refsRes.status === 'fulfilled' && refsRes.value.ok) {
        setReferrals(refsRes.value.referrals);
      }
    } finally {
      setRefreshing(false);
    }
  }, [isLocal, reportId]);

  useEffect(() => {
    setImgLoadFailed(false);
  }, [viewMode]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  // Foreground-only, focused-only polling (15s awaiting doctor review, 30s post-review so amendments & discontinued meds sync live)
  useEffect(() => {
    if (isLocal || !isFocused || !isAppActive) return;
    let isSubscribed = true;
    const fetchReviewAndReferrals = async () => {
      try {
        const [rev, refsRes] = await Promise.all([
          ScreeningService.getLatestDoctorReview(reportId || undefined),
          ScreeningService.getMyReferralsResult(),
        ]);
        if (isSubscribed && refsRes.ok) {
          setReferrals(refsRes.referrals);
        }
        if (isSubscribed && rev && rev.ok !== false) {
          if (rev.reverificationRequested && !rev.hasReview) {
            setDoctorReview(null);
            setReverifySent(true);
          } else if (rev.hasReview) {
            if (!rev.reportNumber || !reportId || rev.reportNumber === reportId) {
              const nextVerifiedAt = rev.verifiedAt || 'reviewed';
              const reviewChanged = lastVerifiedAtRef.current !== nextVerifiedAt;
              lastVerifiedAtRef.current = nextVerifiedAt;
              setDoctorReview(rev);
              setReverifySent(false);
              if (reviewChanged && reportId) {
                ScreeningService.getReportDetail(reportId)
                  .then((detail) => {
                    if (isSubscribed && detail) {
                      setFullResponse((prev) => ({ ...prev, ...detail }));
                      setImgLoadFailed(false);
                    }
                  })
                  .catch(() => {});
              }
            }
          } else {
            setDoctorReview(null);
            setReverifySent(false);
          }
        }
      } catch {
        // ignore offline
      }
    };
    fetchReviewAndReferrals();
    const intervalMs = doctorReview?.hasReview ? 30000 : 15000;
    const timer = setInterval(fetchReviewAndReferrals, intervalMs);
    return () => {
      isSubscribed = false;
      clearInterval(timer);
    };
  }, [isLocal, isFocused, isAppActive, reportId, doctorReview?.hasReview]);

  const handleAcknowledgeReferral = async (referralCode: string) => {
    if (!referralCode || acknowledgingRef) return;
    setAcknowledgingRef(referralCode);
    try {
      await ScreeningService.acknowledgeReferral(referralCode);
      setReferrals((prev) => prev.filter((r) => r.referralCode !== referralCode));
    } catch {
      Alert.alert('Could Not Update', 'Please check your connection and try again.');
    } finally {
      setAcknowledgingRef(null);
    }
  };

  const handleRequestReverify = () => {
    if (isLocal || !patientIdentifier) {
      Alert.alert('Offline Report', 'Connect to the Heal6 server to request a physician re-verification.');
      return;
    }
    setReverifyNotes('');
    setReverifyPhotos([]);
    setReverifyModalOpen(true);
  };

  const pickReverifyPhotoFromSource = async (source: 'camera' | 'gallery') => {
    try {
      const perm =
        source === 'camera'
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Permission Needed',
          source === 'camera'
            ? 'Please allow camera access to take a wound photograph.'
            : 'Please allow photo library access to attach wound photographs.'
        );
        return;
      }
      const picked =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({
              mediaTypes: ['images'],
              quality: 0.85,
            })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              allowsMultipleSelection: false,
              quality: 0.85,
            });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      const manipulated = await ImageManipulator.manipulateAsync(
        picked.assets[0].uri,
        [{ resize: { width: 1024 } }],
        { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );
      if (manipulated.base64) {
        setReverifyPhotos((prev) => [...prev, `data:image/jpeg;base64,${manipulated.base64}`].slice(0, 4));
      }
    } catch {
      Alert.alert(
        'Photo Error',
        source === 'camera'
          ? 'Could not capture photo with camera. Please try again.'
          : 'Could not attach selected photo. Please try another image.'
      );
    }
  };

  const handleAddReverifyPhoto = () => {
    if (reverifyPhotos.length >= 4) {
      Alert.alert('Photo Limit Reached', 'You can attach up to 4 additional wound photos per request.');
      return;
    }
    Alert.alert(
      'Add Wound Photo',
      'Choose how to attach an additional wound photograph:',
      [
        { text: 'Take Photo (Camera)', onPress: () => { void pickReverifyPhotoFromSource('camera'); } },
        { text: 'Choose from Gallery', onPress: () => { void pickReverifyPhotoFromSource('gallery'); } },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const submitReverificationRequest = async () => {
    setRequestingReverify(true);
    try {
      const noteText =
        reverifyNotes.trim() || `Patient requested manual re-verification for report ${reportId}`;
      await ScreeningService.requestReverification(
        patientIdentifier,
        noteText,
        reportId || undefined,
        reverifyPhotos,
        response.assessmentId || record.id || undefined
      );
      setReverifyModalOpen(false);
      setReverifyPhotos([]);
      setDoctorReview(null);
      setReverifySent(true);
      Alert.alert('Request Sent', 'Your attending physician has been notified in real time with your notes.');
    } catch (err: any) {
      Alert.alert('Request Failed', extractApiErrorMessage(err, 'Could not reach the clinical server. Please try again.'));
    } finally {
      setRequestingReverify(false);
    }
  };

  const handleExportFhir = async () => {
    if (isLocal) return;
    setExportingFhir(true);
    try {
      const bundle = await ScreeningService.fetchFhirBundle(response.assessmentId || record.id || patientIdentifier);
      const jsonStr = JSON.stringify(bundle, null, 2);
      const safeId = String(reportId || patientIdentifier || 'export').replace(/[^A-Za-z0-9_-]/g, '_');
      if (Platform.OS === 'web') {
        const blob = new Blob([jsonStr], { type: 'application/fhir+json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Heal6_FHIR_R4_${safeId}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        return;
      }
      const outFile = new File(Paths.cache, `Heal6_FHIR_R4_${safeId}.json`);
      outFile.create({ intermediates: true, overwrite: true });
      await outFile.write(jsonStr);
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(outFile.uri, {
          mimeType: 'application/json',
          dialogTitle: 'HL7 FHIR R4 Bundle',
        });
      } else {
        Alert.alert('FHIR Export Saved', `Saved HL7 FHIR R4 Bundle to ${outFile.uri}`);
      }
    } catch (err: any) {
      Alert.alert('FHIR Export Failed', extractApiErrorMessage(err, 'Could not download HL7 FHIR R4 Bundle.'));
    } finally {
      setExportingFhir(false);
    }
  };

  const openPdf = async () => {
    if (isLocal) {
      Alert.alert(
        'Offline Local Screening',
        'This screening was saved offline. Connect to the Heal6 clinical server to generate and download the official PDF report.'
      );
      return;
    }
    setOpeningPdf(true);
    try {
      await downloadAndShareClinicalPdf(response.reportNumber || response.assessmentId);
    } catch (err: any) {
      Alert.alert('PDF unavailable', extractApiErrorMessage(err, 'The server could not create or open the PDF report.'));
    } finally {
      setOpeningPdf(false);
    }
  };

  const goToTab = (tab: 'History' | 'Home') => {
    if (isInsideScanStack && navigation.canGoBack?.()) {
      navigation.popToTop();
    }
    root.navigate(ROUTES.MAIN_APP, { screen: tab });
  };

  const d = response.aiDiagnostics;
  const p = response.clinicalProtocol;
  const sinbad = response.sinbadBreakdown;

  // Granulation, Slough, Necrotic percentages
  const gran = d?.tissueBreakdown?.granulation ?? 0;
  const slough = d?.tissueBreakdown?.slough ?? 0;
  const necrotic = d?.tissueBreakdown?.necrotic ?? 0;
  const isZeroWound = (gran === 0 && slough === 0 && necrotic === 0) || (d?.calculatedAreaCm2 === 0);
  const rawClassification = d?.task1Classification || 'Evaluated';
  const formattedClassification = rawClassification
    .replace('Normal(Healthy skin)', 'Normal (Healthy skin)')
    .replace('Abnormal(Ulcer)', 'Abnormal (Ulcer)');
  const doctorCleared = Boolean((doctorReview as any)?.doctorClearedUlcer || d?.doctorClearedUlcer);
  const doctorConfirmedOverride = Boolean(
    (doctorReview as any)?.doctorConfirmedUlcerOverride ||
    d?.doctorConfirmedUlcerOverride ||
    rawClassification.toLowerCase().includes('clinician confirmed ulcer')
  );
  const doctorOverrideSummary = String(
    (doctorReview as any)?.doctorOverrideSummary || d?.doctorOverrideSummary || ''
  ).trim();
  const isNormalSkin = doctorCleared
    ? true
    : doctorConfirmedOverride
    ? false
    : rawClassification.startsWith('Normal') || !d?.woundDetected || isZeroWound;
  const hasRealCalipers = !isNormalSkin && Number(d?.majorAxisCm || 0) > 0 && Number(d?.minorAxisCm || 0) > 0;
  const modelWarningsList = Array.isArray(d?.modelWarnings)
    ? d!.modelWarnings.filter((w) => String(w || '').trim().length > 0)
    : [];

  // Prefer attending physician's verified overrides across ALL top-level cards once signed off
  const hasDocReview = Boolean(doctorReview?.hasReview);
  const effectiveSinbad = hasDocReview && doctorReview?.sinbadBreakdown
    ? {
        ...(sinbad || {}),
        ...doctorReview.sinbadBreakdown,
        totalScore:
          typeof doctorReview.finalScore === 'number'
            ? doctorReview.finalScore
            : (doctorReview.sinbadBreakdown.totalScore ?? sinbad?.totalScore ?? 0),
      }
    : sinbad;
  const sinbadScore =
    hasDocReview && typeof doctorReview.finalScore === 'number'
      ? doctorReview.finalScore
      : (effectiveSinbad?.totalScore ?? 0);
  const effectiveCategory = hasDocReview
    ? ((doctorReview.triageCategory ||
        (sinbadScore >= 4
          ? 'URGENT_ATTENTION'
          : sinbadScore >= 2
          ? 'ATTENTION_RECOMMENDED'
          : 'LOW_CONCERN')) as any)
    : (response.triageCategory || record.triageStatus);
  const effectiveRiskLevel =
    hasDocReview && doctorReview.triageLevel
      ? doctorReview.triageLevel
      : (response.riskLevel || response.severityTier || '—');
  const effectiveHealingTimeline =
    hasDocReview && doctorReview.healingEstimateWeeks
      ? doctorReview.healingEstimateWeeks
      : (isNormalSkin ? 'Intact Skin' : sinbadScore >= 4 ? '20 - 28 Wks' : (sinbadScore >= 2 ? '8 - 12 Wks' : '3 - 4 Wks'));
  const effectiveProtocol = hasDocReview
    ? {
        recommendation:
          doctorReview.clinicalProtocol?.recommendation ||
          (sinbadScore >= 4
            ? 'Urgent physician-verified diabetic foot escalation. Arrange specialist / vascular evaluation immediately.'
            : sinbadScore >= 2
            ? 'Physician-verified moderate risk. Follow prescribed wound care, offloading, and scheduled clinic follow-up.'
            : 'Physician-verified low risk. Continue daily foot checks, protective footwear, and routine glycemic control.'),
        actionDeadline:
          doctorReview.followUpDate
            ? `Scheduled clinic follow-up: ${doctorReview.followUpDate}`
            : (doctorReview.clinicalProtocol?.actionDeadline ||
                (sinbadScore >= 4
                  ? 'Seek Specialist / Vascular Care within 24-48 Hours'
                  : sinbadScore >= 2
                  ? 'Clinic Follow-Up within 7 Days'
                  : 'Routine Preventive Diabetic Foot Care')),
        doctorFeedback:
          (typeof doctorReview.doctorNotes === 'string' && doctorReview.doctorNotes.trim().length > 0)
            ? doctorReview.doctorNotes.trim()
            : (doctorReview.clinicalProtocol?.doctorFeedback ||
                'Reviewed and signed off by your attending physician. Follow the care directives below.'),
      }
    : p;

  // Report only real model confidence — never fabricate 98.8% / 94.5% fallbacks
  const hasRealConfidence = typeof d?.convnextConfidence === 'number' && d.convnextConfidence > 0;
  const confidenceLabel = hasRealConfidence
    ? doctorConfirmedOverride
      ? `${d!.convnextConfidence}% (AI Baseline — Overridden by Physician)`
      : isNormalSkin
      ? `${d!.convnextConfidence}% (No Ulcer Flagged)`
      : `${d!.convnextConfidence}% (Ulcer Screening)`
    : 'N/A (Not Reported)';

  return (
    <AmbientCanvas>
      <ScrollView
        showsVerticalScrollIndicator={false}
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 8, 20),
            paddingBottom: isInsideScanStack ? FLUID_TAB_BAR_CLEARANCE + insets.bottom : Math.max(insets.bottom + 24, 40),
          },
        ]}
      refreshControl={
        !isLocal && reportId ? (
          <RefreshControl
            refreshing={refreshing}
            tintColor={Colors.primaryTeal}
            colors={[Colors.primaryTeal]}
            onRefresh={handleRefresh}
          />
        ) : undefined
      }
    >
      {/* Header Bar */}
      <View style={styles.headerRow}>
        <View style={styles.headerTitleGroup}>
          {canGoBack && (
            <FluidPressable
              haptic
              style={styles.backHeaderBtn}
              onPress={() => navigation.goBack()}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Go back"
            >
              <Ionicons name="chevron-back" size={20} color={Colors.primaryDark} />
            </FluidPressable>
          )}
          <Text style={styles.header}>{t.screeningResult || 'Screening Result'}</Text>
        </View>
        <MetricBadge label={t.completed || 'Completed'} tone="low" dot />
      </View>

      {/* Report Identifier Card */}
      <View style={styles.reportHeader}>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <Text style={styles.reportLabel}>{t.reportIdentifier || 'REPORT IDENTIFIER'}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
            <Text style={styles.reportNumber}>
              {reportId}
            </Text>
            <View style={[styles.syncBadge, isLocal ? styles.syncBadgeLocal : styles.syncBadgeSynced]}>
              <Ionicons
                name={isLocal ? 'cloud-offline-outline' : 'shield-checkmark'}
                size={12}
                color={isLocal ? '#B45309' : '#15803D'}
              />
              <Text style={[styles.syncBadgeText, isLocal ? styles.syncBadgeTextLocal : styles.syncBadgeTextSynced]}>
                {isLocal ? (t.offlineBaseline || 'Offline Local Baseline') : (t.liveAiEngine || 'Cloud Screening Verified')}
              </Text>
            </View>
          </View>
        </View>
        <Text style={styles.dateLabel}>
          {(() => {
            const dt = new Date(response.generatedAt);
            return Number.isNaN(dt.getTime())
              ? 'Date pending'
              : dt.toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                });
          })()}
        </Text>
      </View>

      {/* Offline Storage Notice */}
      {record.syncStatus === 'pending_upload' && (
        <View style={styles.offline}>
          <Ionicons name="cloud-offline-outline" size={18} color={Colors.warning} />
          <Text style={styles.offlineText}>
            {t.serverUnavailable || 'Server unavailable. Stored securely on this device and queued for cloud sync.'}
          </Text>
        </View>
      )}

      {/* Clinical Triage Banner */}
      <TriageCard
        category={effectiveCategory}
        reportNumber={response.reportNumber}
        patientId={patientIdentifier}
        date={response.generatedAt}
        score={sinbadScore}
      />

      {/* Non-Ulcerated Triage Explanation Banner (Resolves Normal Skin vs SINBAD Paradox) */}
      {isNormalSkin && sinbadScore > 0 && (
        <View style={styles.nonUlceratedBanner}>
          <View style={styles.nonUlceratedHeader}>
            <Ionicons name="information-circle" size={18} color="#0284C7" />
            <Text style={styles.nonUlceratedTitle}>{t.nonUlceratedTitle || 'Note on Non-Ulcerated Triage'}</Text>
          </View>
          <Text style={styles.nonUlceratedBody}>
            {t.nonUlceratedBody || 'No open skin breach detected by computer vision. SINBAD points assigned represent systemic patient-reported symptoms (neuropathy, ischemia, or clinical infection signs) recorded during intake.'}
          </Text>
        </View>
      )}

      {/* Wound Photograph with Interactive AI Segmentation Overlay */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.sectionTitle}>{t.capturedPhotograph || 'Captured Photograph'}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {d?.croppedImageBase64 ? (
              <FluidPressable
                haptic
                style={[styles.maskToggleBtn, viewMode === 'roi' && styles.maskToggleBtnActive]}
                onPress={() => setViewMode((prev) => (prev === 'framed' ? 'roi' : 'framed'))}
              >
                <Ionicons
                  name={viewMode === 'roi' ? 'crop' : 'crop-outline'}
                  size={13}
                  color={viewMode === 'roi' ? Colors.accentMint : Colors.primaryTeal}
                />
                <Text style={[styles.maskToggleText, viewMode === 'roi' && styles.maskToggleTextActive]}>
                  {viewMode === 'roi' ? 'Wound ROI: ON' : 'Wound ROI: OFF'}
                </Text>
              </FluidPressable>
            ) : null}

            {Boolean(
              d?.maskImageBase64 ||
              d?.croppedMaskBase64 ||
              (response as any)?.aiMaskImage ||
              (response as any)?.maskImage ||
              (response as any)?.croppedMaskImage
            ) ? (
              <FluidPressable
                haptic
                style={[styles.maskToggleBtn, showMask && styles.maskToggleBtnActive]}
                onPress={() => setShowMask((prev) => !prev)}
              >
                <Ionicons
                  name={showMask ? 'layers' : 'layers-outline'}
                  size={13}
                  color={showMask ? Colors.accentMint : Colors.primaryTeal}
                />
                <Text style={[styles.maskToggleText, showMask && styles.maskToggleTextActive]}>
                  {showMask ? (t.aiMaskOn || 'AI Mask: ON') : (t.aiMaskOff || 'AI Mask: OFF')}
                </Text>
              </FluidPressable>
            ) : null}

            {d?.arucoDetected ? (
              <MetricBadge label={t.arucoCalibrated || 'ArUco Calibrated'} tone="low" dot />
            ) : (
              <MetricBadge label="Uncalibrated Est." tone="moderate" dot />
            )}
          </View>
        </View>

        {/* Frame / ROI Image Rendering */}
        {(() => {
          const resolvedBaseUri =
            ((response as any)?.originalImage && typeof (response as any).originalImage === 'string' && (response as any).originalImage.trim().length > 0)
              ? (response as any).originalImage.trim()
              : (record?.imageUri && typeof record.imageUri === 'string' && record.imageUri.trim().length > 0)
              ? record.imageUri.trim()
              : ((response as any)?.croppedImage && typeof (response as any).croppedImage === 'string' && (response as any).croppedImage.trim().length > 0)
              ? (response as any).croppedImage.trim()
              : null;

          const rawRoi = d?.croppedImageBase64;
          const resolvedRoiUri =
            (rawRoi && typeof rawRoi === 'string' && rawRoi.trim().length > 0)
              ? (rawRoi.startsWith('data:') ? rawRoi : `data:image/jpeg;base64,${rawRoi}`)
              : resolvedBaseUri;

          const activeMainUri = viewMode === 'roi' ? (resolvedRoiUri || resolvedBaseUri) : resolvedBaseUri;

          const rawRoiMask = d?.croppedMaskBase64 || (response as any)?.croppedMaskImage;
          const rawFullMask = d?.maskImageBase64 || (response as any)?.aiMaskImage || (response as any)?.maskImage;
          const validRoiMask = (rawRoiMask && typeof rawRoiMask === 'string' && rawRoiMask.trim().length > 0)
            ? (rawRoiMask.startsWith('data:') ? rawRoiMask : `data:image/png;base64,${rawRoiMask}`)
            : null;
          const validFullMask = (rawFullMask && typeof rawFullMask === 'string' && rawFullMask.trim().length > 0)
            ? (rawFullMask.startsWith('data:') ? rawFullMask : `data:image/png;base64,${rawFullMask}`)
            : null;
          const activeMaskUri = viewMode === 'roi' ? (validRoiMask || validFullMask) : validFullMask;

          return (
            <View style={styles.imageWrapper}>
              {activeMainUri && !imgLoadFailed ? (
                <Image
                  source={{ uri: activeMainUri }}
                  style={styles.image}
                  resizeMode="contain"
                  onError={() => setImgLoadFailed(true)}
                />
              ) : (
                <View style={[styles.image, styles.placeholderImage]}>
                  <Ionicons name="camera-outline" size={42} color={Colors.textSecondary} />
                  <Text style={styles.placeholderImageText}>
                    {imgLoadFailed ? 'Scan Image Unavailable (Pull to Refresh)' : 'Clinical Foot Scan'}
                  </Text>
                </View>
              )}

              {showMask && activeMaskUri && !imgLoadFailed && (
                <Image
                  source={{ uri: activeMaskUri }}
                  style={[StyleSheet.absoluteFill, { opacity: 0.72 }]}
                  resizeMode="contain"
                />
              )}

              {showMask && activeMaskUri ? (
                <View style={styles.maskLegendPill}>
                  <View style={styles.coralDot} />
                  <Text style={styles.maskLegendText}>
                    {viewMode === 'roi' ? 'Focused Wound Region' : 'AI Wound Boundary Overlay'}
                  </Text>
                </View>
              ) : null}
            </View>
          );
        })()}
      </View>

      {/* Tissue Composition Breakdown (Progress Bar & Badges) */}
      {d?.tissueBreakdown && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{t.woundTissueComposition || 'Wound Tissue Composition'}</Text>
          <Text style={styles.subText}>{t.tissueBreakdownSub || 'Automated deep learning tissue segment breakdown'}</Text>

          {isZeroWound ? (
            doctorConfirmedOverride ? (
              <View style={[styles.intactEpitheliumContainer, { backgroundColor: '#FEF2F2', borderColor: '#FECACA' }]}>
                <View style={styles.intactEpitheliumBar}>
                  <Ionicons name="alert-circle" size={17} color="#DC2626" />
                  <Text style={[styles.intactEpitheliumText, { color: '#991B1B' }]}>
                    Ulcer Confirmed by Physician
                  </Text>
                </View>
                <Text style={[styles.intactSubtext, { color: '#7F1D1D' }]}>
                  Automated segmentation did not measure an open boundary on this photo, but your attending clinician confirmed an active ulcer. Follow your physician care plan and confirm measurements at bedside.
                </Text>
              </View>
            ) : (
              <View style={styles.intactEpitheliumContainer}>
                <View style={styles.intactEpitheliumBar}>
                  <Ionicons name="shield-checkmark" size={17} color="#059669" />
                  <Text style={styles.intactEpitheliumText}>{t.intactEpithelium || 'Intact Epithelium: 100% (Healthy tissue)'}</Text>
                </View>
                <Text style={styles.intactSubtext}>
                  {t.intactEpitheliumSub || 'No necrotic tissue, slough, or active ulcerative breach identified by computer vision segmentation.'}
                </Text>
              </View>
            )
          ) : (
            <>
              {/* Stacked Progress Bar */}
              <View style={styles.stackedBar}>
                <View style={[styles.barSegment, { flex: Math.max(gran, 1), backgroundColor: '#10B981' }]} />
                <View style={[styles.barSegment, { flex: Math.max(slough, 1), backgroundColor: '#F59E0B' }]} />
                <View style={[styles.barSegment, { flex: Math.max(necrotic, 1), backgroundColor: '#334155' }]} />
              </View>

              {/* Legend / Metrics */}
              <View style={styles.tissueGrid}>
                <View style={styles.tissueItem}>
                  <View style={[styles.tissueDot, { backgroundColor: '#10B981' }]} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.tissueTitle} numberOfLines={1}>{t.granulation || 'Granulation'}</Text>
                    <Text style={styles.tissuePercent}>{gran}%</Text>
                    <Text style={styles.tissueDesc} numberOfLines={2}>{t.healingTissue || 'Healing tissue'}</Text>
                  </View>
                </View>

                <View style={styles.tissueItem}>
                  <View style={[styles.tissueDot, { backgroundColor: '#F59E0B' }]} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.tissueTitle} numberOfLines={1}>{t.slough || 'Slough'}</Text>
                    <Text style={styles.tissuePercent}>{slough}%</Text>
                    <Text style={styles.tissueDesc} numberOfLines={2}>{t.nonViableSlough || 'Non-viable slough'}</Text>
                  </View>
                </View>

                <View style={styles.tissueItem}>
                  <View style={[styles.tissueDot, { backgroundColor: '#334155' }]} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.tissueTitle} numberOfLines={1}>{t.necrotic || 'Necrotic'}</Text>
                    <Text style={styles.tissuePercent}>{necrotic}%</Text>
                    <Text style={styles.tissueDesc} numberOfLines={2}>{t.necroticEschar || 'Necrotic eschar'}</Text>
                  </View>
                </View>
              </View>
            </>
          )}
        </View>
      )}

      {/* Key Clinical & AI Diagnostics */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Diagnostics & Measurements</Text>
        <Row label="Risk Level" value={effectiveRiskLevel} />
        <Row label="SINBAD Total" value={`${sinbadScore} / 6${hasDocReview ? ' (MD Verified)' : ''}`} />
        {d && (
          <>
            <Row label="AI Screening Class" value={formattedClassification} />
            <Row label="Model Confidence" value={confidenceLabel} />
            <Row label="Ulcer / Infection Signal" value={`${d.infectionRiskPercent}% (Confirm clinically)`} />
            <Row
              label="Estimated Wound Area"
              value={
                doctorCleared
                  ? '0.00 cm² (Ruled out by physician)'
                  : doctorConfirmedOverride && isZeroWound
                  ? 'Confirm at bedside (Physician Override)'
                  : `${d.calculatedAreaCm2} cm²${d.arucoDetected ? '' : ' (Uncalibrated)'}`
              }
            />
            {hasRealCalipers && (
              <Row
                label="Measured Axes"
                value={`${Number(d.majorAxisCm).toFixed(1)} × ${Number(d.minorAxisCm).toFixed(1)} cm${d.arucoDetected ? '' : ' (Uncalibrated)'}`}
              />
            )}
            {Boolean(d.depthVisualAlert) && (
              <View style={{ backgroundColor: '#FFFBEB', borderColor: '#FDE68A', borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 8 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#92400E' }}>
                  Depth Notice: 2D visual shading suggests a potentially deeper lesion. Clinical bedside exam required.
                </Text>
              </View>
            )}
            {modelWarningsList.map((warning, idx) => (
              <View key={`mw-${idx}`} style={{ backgroundColor: '#FFFBEB', borderColor: '#FDE68A', borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 6 }}>
                <Text style={{ fontSize: 12, color: '#92400E', lineHeight: 17 }}>{String(warning)}</Text>
              </View>
            ))}
            <Row label="Foot Coverage" value={`${d.coveragePercentage}%`} />
            <Row
              label="Spatial Scale"
              value={
                d.arucoDetected
                  ? `${d.pixelsPerCm} px/cm (ArUco 25mm)`
                  : `${d.pixelsPerCm} px/cm (Uncalibrated Estimate)`
              }
            />
          </>
        )}
        <Row label="Assessment ID" value={response.assessmentId} />
      </View>

      {/* Estimated Depth (2D Visual Heuristic) Card */}
      {d?.volumetric && (
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.sectionTitle}>Estimated Depth (2D Visual Heuristic)</Text>
            <View style={styles.metrologyBadge}>
              <Ionicons name="cube-outline" size={13} color={Colors.primaryTeal} />
              <Text style={styles.metrologyBadgeText}>
                {d.volumetric.depth_classification || '2D Heuristic'}
              </Text>
            </View>
          </View>
          <Text style={styles.subText}>
            Approximated from a 2D photograph — not hardware depth or LiDAR. Confirm depth by clinical examination.
          </Text>

          <View style={styles.metricGrid}>
            <View style={styles.metricBox}>
              <Text style={styles.metricVal}>{d.volumetric.max_depth_mm ?? 0.0} mm</Text>
              <Text style={styles.metricLabel}>Est. Max Depth</Text>
            </View>
            <View style={styles.metricBox}>
              <Text style={styles.metricVal}>{d.volumetric.mean_depth_mm ?? 0.0} mm</Text>
              <Text style={styles.metricLabel}>Est. Mean Depth</Text>
            </View>
            <View style={styles.metricBox}>
              <Text style={styles.metricVal}>{d.volumetric.wound_volume_cm3 ?? 0.0} cm³</Text>
              <Text style={styles.metricLabel}>Est. Volume</Text>
            </View>
          </View>
        </View>
      )}

      {/* SINBAD 6-Factor Breakdown Grid */}
      {effectiveSinbad && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            {hasDocReview ? 'SINBAD Scoring Breakdown (MD Verified)' : 'SINBAD Scoring Breakdown'}
          </Text>
          <View style={styles.sinbadGrid}>
            {[
              { name: 'Site', score: effectiveSinbad.siteScore ?? 0, desc: effectiveSinbad.siteScore ? 'Midfoot / Hindfoot' : 'Forefoot' },
              { name: 'Ischemia', score: effectiveSinbad.ischemiaScore ?? 0, desc: effectiveSinbad.ischemiaScore ? 'Pulse reduced' : 'Intact pulses' },
              { name: 'Neuropathy', score: effectiveSinbad.neuropathyScore ?? 0, desc: effectiveSinbad.neuropathyScore ? 'Loss of sensation' : 'Intact sensation' },
              { name: 'Bacterial Infection', score: effectiveSinbad.infectionScore ?? 0, desc: effectiveSinbad.infectionScore ? 'Present' : 'None detected' },
              { name: 'Area', score: effectiveSinbad.areaScore ?? 0, desc: effectiveSinbad.areaScore ? '≥ 1 cm²' : '< 1 cm²' },
              { name: 'Depth', score: effectiveSinbad.depthScore ?? 0, desc: effectiveSinbad.depthScore ? 'Subcutaneous / Deep' : 'Superficial' },
            ].map((item, idx) => (
              <View key={idx} style={styles.sinbadItem}>
                <View style={styles.sinbadTop}>
                  <Text style={styles.sinbadName}>{item.name}</Text>
                  <View style={[styles.sinbadBadge, item.score ? styles.sinbadBadgeActive : styles.sinbadBadgeZero]}>
                    <Text style={[styles.sinbadBadgeText, item.score ? styles.sinbadActiveText : styles.sinbadZeroText]}>
                      {item.score} pt
                    </Text>
                  </View>
                </View>
                <Text style={styles.sinbadDesc}>{item.desc}</Text>
              </View>
            ))}
          </View>
        </View>
      )}

      {/* Clinical Findings */}
      {!!response.findings?.length && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Clinical Findings</Text>
          {response.findings.map((item, idx) => (
            <View key={idx} style={styles.findingRow}>
              <Ionicons name="checkmark-outline" size={16} color={Colors.primaryTeal} style={{ marginTop: 2 }} />
              <Text style={styles.findingText}>{item}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Recommended Clinical Protocol */}
      {effectiveProtocol && (
        <View style={[styles.card, { borderColor: Colors.primaryTeal }]}>
          <View style={styles.actionHeader}>
            <Ionicons name="medical-outline" size={20} color={Colors.primaryTeal} />
            <Text style={[styles.sectionTitle, { marginBottom: 0, marginLeft: 8, flex: 1 }]}>
              {hasDocReview ? 'Physician-Verified Care Protocol' : 'Recommended Care Protocol'}
            </Text>
          </View>
          <Text style={styles.actionTitle}>{effectiveProtocol.recommendation}</Text>
          <View style={styles.deadlinePill}>
            <Ionicons name="time-outline" size={14} color={Colors.primaryTeal} />
            <Text style={styles.deadlineText}>{effectiveProtocol.actionDeadline}</Text>
          </View>
          <Text style={styles.protocolBody}>{effectiveProtocol.doctorFeedback}</Text>
        </View>
      )}

      {/* Healing Timeline & Area Summary (tissue breakdown is shown cleanly in the dedicated card above) */}
      <View style={styles.card}>
        <View style={styles.actionHeader}>
          <Ionicons name="analytics-outline" size={20} color={Colors.primaryTeal} />
          <Text style={[styles.sectionTitle, { marginBottom: 0, marginLeft: 8, flex: 1 }]}>Healing Timeline & Area Summary</Text>
        </View>

        <View style={styles.healingRow}>
          <View style={styles.healingStatBox}>
            <Text style={styles.healingStatVal}>
              {effectiveHealingTimeline}
            </Text>
            <Text style={styles.healingStatLabel}>
              {hasDocReview ? 'Physician Est. Timeline' : 'Illustrative Timeline'}
            </Text>
          </View>
          <View style={styles.healingStatBox}>
            <Text style={[styles.healingStatVal, { color: isNormalSkin ? Colors.success : Colors.warning }]}>
              {doctorCleared
                ? '0.0 cm²'
                : doctorConfirmedOverride && isZeroWound
                ? 'Bedside Exam'
                : isNormalSkin
                ? '0.0 cm²'
                : `${d?.calculatedAreaCm2 != null ? d.calculatedAreaCm2.toFixed(2) : '0.00'} cm²`}
            </Text>
            <Text style={styles.healingStatLabel}>
              {doctorConfirmedOverride && isZeroWound
                ? 'Physician Confirmed'
                : d?.arucoDetected
                ? 'Calibrated Area'
                : 'Uncalibrated Area Est.'}
            </Text>
          </View>
        </View>
      </View>

      {/* Specialist Vascular Directive Banner (if doctor dispatched one) */}
      {referrals.length > 0 && (() => {
        const ref = referrals[0];
        const isStat = String(ref.priority || '').toLowerCase() === 'stat';
        return (
          <View style={[styles.card, { borderColor: isStat ? '#EF4444' : '#F59E0B', backgroundColor: isStat ? '#FEF2F2' : '#FFFBEB', borderWidth: 1.5 }]}>
            <View style={styles.cardHeaderRow}>
              <Text style={[styles.sectionTitle, { color: isStat ? '#B91C1C' : '#B45309', marginBottom: 0 }]}>
                Vascular Specialist Directive ({String(ref.priority || 'EXPEDITED').toUpperCase()})
              </Text>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#475569' }}>{ref.referralCode}</Text>
            </View>
            <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A', marginTop: 6 }}>
              {ref.departmentLabel}
            </Text>
            <Text style={{ fontSize: 11, color: '#64748B', marginTop: 2, marginBottom: 6 }}>
              Ordered by {ref.physicianName} · {(() => {
                const dt = new Date(ref.createdAt);
                return Number.isNaN(dt.getTime()) ? 'Recent' : dt.toLocaleString();
              })()}
            </Text>
            {!!ref.clinicalNotes && (
              <Text style={{ fontSize: 12, lineHeight: 17, color: '#334155', marginBottom: 10 }}>
                {ref.clinicalNotes}
              </Text>
            )}
            <FluidPressable
              haptic
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: isStat ? '#DC2626' : '#D97706',
                minHeight: 46,
                paddingVertical: 12,
                paddingHorizontal: 16,
                borderRadius: FluidRadii.buttonMd,
              }}
              onPress={() =>
                root?.navigate(ROUTES.APPOINTMENT, {
                  isPriority: true,
                  patientIdentifier: patientIdentifier || ref.patientId,
                  referralCode: ref.referralCode,
                })
              }
            >
              <Ionicons name="calendar-outline" size={16} color={Colors.white} />
              <Text style={{ color: Colors.white, fontSize: 13, fontWeight: '800' }} numberOfLines={1}>
                Request Priority Consultation
              </Text>
            </FluidPressable>
            <FluidPressable
              haptic
              disabled={acknowledgingRef === ref.referralCode}
              style={{
                marginTop: 8,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: 'rgba(255, 255, 255, 0.80)',
                borderWidth: 1,
                borderColor: isStat ? 'rgba(185, 28, 28, 0.28)' : 'rgba(180, 83, 9, 0.28)',
                minHeight: 40,
                paddingVertical: 9,
                paddingHorizontal: 14,
                borderRadius: FluidRadii.buttonMd,
              }}
              onPress={() => handleAcknowledgeReferral(ref.referralCode)}
            >
              <Ionicons name="checkmark-done-outline" size={15} color={isStat ? '#B91C1C' : '#92400E'} />
              <Text style={{ color: isStat ? '#B91C1C' : '#92400E', fontSize: 12.5, fontWeight: '800' }}>
                {acknowledgingRef === ref.referralCode ? 'Clearing...' : 'Mark as Handled'}
              </Text>
            </FluidPressable>
          </View>
        );
      })()}

      {/* Attending Physician Assessment & Prescriptions (Closed Loop Sync) */}
      {doctorReview?.hasReview ? (
        <LinearGradient
          colors={['#FFFFFF', '#F0FDFA']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.doctorCard}
        >
          <View style={styles.doctorCardHeader}>
            <View style={styles.doctorBadge}>
              <Ionicons name="shield-checkmark" size={15} color={Colors.primaryTeal} />
              <Text style={styles.doctorBadgeText}>{doctorReview.physicianName || 'Attending Physician'}</Text>
            </View>
            <View style={styles.doctorStatusPill}>
              <Text style={styles.doctorStatusText}>{doctorReview.reviewStatus || 'Verified'}</Text>
            </View>
          </View>

          <Text style={styles.doctorCardTitle}>
            {t.doctorAssessment || 'Attending Physician Assessment & Directives'}
          </Text>
          {Boolean(doctorOverrideSummary) && (
            <View
              style={{
                backgroundColor: doctorCleared ? '#ECFDF5' : '#FEF2F2',
                borderColor: doctorCleared ? '#A7F3D0' : '#FECACA',
                borderWidth: 1,
                borderRadius: 10,
                padding: 10,
                marginBottom: 8,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: doctorCleared ? '#065F46' : '#991B1B', lineHeight: 17 }}>
                {doctorOverrideSummary}
              </Text>
            </View>
          )}
          {!!doctorReview.doctorNotes && (
            <Text style={styles.doctorCardNotes}>{doctorReview.doctorNotes}</Text>
          )}

          {/* Prescriptions */}
          {doctorReview.prescriptions && doctorReview.prescriptions.length > 0 && (
            <View style={styles.doctorSection}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 6 }}>
                <Ionicons name="medkit-outline" size={13} color={Colors.primaryTeal} />
                <Text style={[styles.doctorSectionLabel, { marginBottom: 0 }]}>
                  {t.prescribedMedications || 'Prescribed Regimen & Dressings'}
                </Text>
              </View>
              <View style={styles.medsChipsRow}>
                {doctorReview.prescriptions.map((med: string, idx: number) => (
                  <View key={idx} style={styles.medChip}>
                    <Ionicons name="bandage-outline" size={12} color={Colors.primaryTeal} />
                    <Text style={styles.medChipText}>{med}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* Precautions */}
          {doctorReview.precautions && doctorReview.precautions.length > 0 && (
            <View style={styles.doctorSection}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 6 }}>
                <Ionicons name="checkmark-done-circle-outline" size={13} color={Colors.primaryTeal} />
                <Text style={[styles.doctorSectionLabel, { marginBottom: 0 }]}>
                  {t.carePrecautions || 'Clinical Precautions & Care Plan'}
                </Text>
              </View>
              {doctorReview.precautions.map((prec: string, idx: number) => (
                <View key={idx} style={styles.precRow}>
                  <Ionicons name="checkmark-circle" size={13} color={Colors.primaryTeal} style={{ marginTop: 2 }} />
                  <Text style={styles.precText}>{prec}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Follow-Up Scheduled Date */}
          {!!doctorReview.followUpDate && (
            <View style={styles.doctorFollowUpBox}>
              <Ionicons name="calendar-outline" size={15} color={Colors.primaryTeal} />
              <Text style={styles.doctorFollowUpText}>
                {t.nextConsultation || 'Next Follow-up Consultation'}: <Text style={{ fontWeight: '800' }}>{doctorReview.followUpDate}</Text>
              </Text>
            </View>
          )}
        </LinearGradient>
      ) : (
        <LinearGradient
          colors={['#FFFFFF', '#F8FAFC']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.triagePendingCard}
        >
          <View style={styles.triagePendingHeader}>
            <View style={styles.triagePendingBadge}>
              <View style={styles.pulseDotBlue} />
              <Text style={styles.triagePendingBadgeText}>{t.inClinicQueue || 'IN CLINIC QUEUE'}</Text>
            </View>
            <Text style={styles.triagePendingReportId}>
              #{response?.reportNumber || (response?.assessmentId ? String(response.assessmentId).slice(0, 8).toUpperCase() : 'ACTIVE')}
            </Text>
          </View>

          <Text style={styles.triagePendingTitle}>{t.awaitingDoctorTitle || 'Awaiting Attending Doctor Review'}</Text>
          <Text style={styles.triagePendingDesc}>
            {t.awaitingDoctorDesc || 'Your foot scan and wound summary are in the doctor review queue. Your clinician will review this report and add your care plan.'}
          </Text>

          <View style={styles.triagePendingTimeline}>
            <View style={styles.triageTimelineStep}>
              <View style={[styles.timelineIconCircle, styles.timelineIconDone]}>
                <Ionicons name="checkmark" size={12} color="#FFFFFF" />
              </View>
              <Text style={styles.timelineStepLabel}>Scan Processed</Text>
            </View>
            <View style={[styles.timelineConnector, styles.timelineConnectorActive]} />
            <View style={styles.triageTimelineStep}>
              <View style={[styles.timelineIconCircle, styles.timelineIconCurrent]}>
                <Ionicons name="time-outline" size={12} color={Colors.primaryTeal} />
              </View>
              <Text style={[styles.timelineStepLabel, { color: Colors.primaryTeal, fontWeight: '800' }]}>Doctor Review</Text>
            </View>
            <View style={styles.timelineConnector} />
            <View style={styles.triageTimelineStep}>
              <View style={[styles.timelineIconCircle, styles.timelineIconWaiting]}>
                <Ionicons name="document-text-outline" size={12} color="#94A3B8" />
              </View>
              <Text style={styles.timelineStepLabel}>Directives</Text>
            </View>
          </View>
        </LinearGradient>
      )}

      {/* Action Buttons */}
      <FluidPressable
        haptic
        style={styles.pdfButton}
        onPress={openPdf}
        disabled={openingPdf}
      >
        <Ionicons name="document-attach-outline" size={20} color={Colors.accentMint} />
        <Text style={styles.pdfText}>
          {openingPdf ? 'Generating PDF Report...' : (t.downloadPdfBtn || 'Download / View PDF Report')}
        </Text>
      </FluidPressable>

      <FluidPressable
        haptic
        style={[
          styles.bookApptBtn,
          sinbadScore >= 4 && { backgroundColor: '#DC2626' },
        ]}
        onPress={() =>
          root?.navigate(ROUTES.APPOINTMENT, {
            isPriority: sinbadScore >= 4,
            patientIdentifier,
          })
        }
      >
        <Ionicons name="calendar-outline" size={19} color={sinbadScore >= 4 ? Colors.white : Colors.accentMint} />
        <Text style={styles.pdfText}>
          {sinbadScore >= 4 ? 'Book Priority Clinic Consultation' : (t.bookAppointment || 'Book Clinic Appointment')}
        </Text>
      </FluidPressable>

      {!isLocal && (
        <FluidPressable
          haptic
          style={[styles.outlineBtn, { marginTop: 10 }]}
          onPress={handleExportFhir}
          disabled={exportingFhir}
        >
          <Ionicons name="code-slash-outline" size={18} color={Colors.primaryTeal} />
          <Text style={styles.outlineText}>
            {exportingFhir ? 'Exporting Summary...' : (t.exportFhirBtn || 'Export Medical Summary (FHIR)')}
          </Text>
        </FluidPressable>
      )}

      {!isLocal && (
        <FluidPressable
          haptic
          style={[styles.outlineBtn, { marginTop: 10, marginBottom: 4, borderColor: reverifySent ? '#10B981' : 'rgba(18, 70, 78, 0.24)' }]}
          onPress={handleRequestReverify}
          disabled={requestingReverify || reverifySent}
        >
          <Ionicons
            name={reverifySent ? 'checkmark-circle-outline' : 'refresh-circle-outline'}
            size={18}
            color={reverifySent ? '#047857' : Colors.primaryTeal}
          />
          <Text style={[styles.outlineText, reverifySent && { color: '#047857' }]}>
            {requestingReverify
              ? 'Sending Re-Verification Request...'
              : reverifySent
              ? (t.reverifyPendingBtn || 'Re-Review Requested — Waiting for Doctor')
              : (t.requestReverifyBtn || 'Request Doctor Re-Review')}
          </Text>
        </FluidPressable>
      )}

      <View style={styles.navButtonsRow}>
        <FluidPressable
          haptic
          containerStyle={{ flex: 1, marginRight: 6 }}
          style={styles.outlineBtn}
          onPress={() => goToTab('History')}
        >
          <Ionicons name="time-outline" size={18} color={Colors.primaryDark} />
          <Text style={styles.outlineText} numberOfLines={1}>{t.myReports || 'Past Reports'}</Text>
        </FluidPressable>

        <FluidPressable
          haptic
          containerStyle={{ flex: 1, marginLeft: 6 }}
          style={styles.homeBtn}
          onPress={() => goToTab('Home')}
        >
          <Ionicons name="home-outline" size={18} color={Colors.accentMint} />
          <Text style={styles.homeBtnText} numberOfLines={1}>{t.home || 'Return Home'}</Text>
        </FluidPressable>
      </View>

      {/* Medical Disclaimer */}
      <View style={styles.disclaimer}>
        <Ionicons name="shield-checkmark-outline" size={20} color={Colors.primaryTeal} />
        <Text style={styles.disclaimerText}>
          {t.disclaimer || 'Screening aid only — not a standalone medical diagnosis. Always consult a licensed physician for clinical diagnosis and treatment.'}
        </Text>
      </View>

      {/* Physician Re-Verification Notes Modal */}
      <FluidModal
        visible={reverifyModalOpen}
        onClose={() => {
          if (!requestingReverify) setReverifyModalOpen(false);
        }}
        avoidKeyboard
      >
        <FluidModalHeader
          title="Request Physician Re-Verification"
          subtitle={reportId ? `Report ${reportId}` : 'Attach notes or extra wound angles'}
          icon="refresh-circle"
          onClose={() => {
            if (!requestingReverify) setReverifyModalOpen(false);
          }}
          closeDisabled={requestingReverify}
        />
        <ScrollView contentContainerStyle={styles.reverifyBody} keyboardShouldPersistTaps="handled">
          <Text style={styles.reverifySub}>
            Share any changes in pain, redness, swelling, drainage, or questions for your attending physician:
          </Text>
          <TextInput
            style={styles.reverifyInput}
            value={reverifyNotes}
            onChangeText={setReverifyNotes}
            multiline
            textAlignVertical="top"
            placeholder="e.g., Redness around the heel increased since yesterday, mild warmth..."
            placeholderTextColor={Colors.textMuted}
            maxLength={600}
          />
          <View style={{ marginBottom: 14 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={{ fontSize: 12, fontWeight: '800', color: Colors.textSecondary }}>
                Additional Wound Photos ({reverifyPhotos.length}/4)
              </Text>
              <FluidPressable
                haptic
                onPress={handleAddReverifyPhoto}
                disabled={requestingReverify || reverifyPhotos.length >= 4}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: FluidRadii.pill,
                  backgroundColor: '#EDF7F6',
                  borderWidth: 1,
                  borderColor: 'rgba(18, 70, 78, 0.18)',
                }}
              >
                <Ionicons name="camera-outline" size={14} color={Colors.primaryDark} />
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: Colors.primaryDark }}>Add Photo</Text>
              </FluidPressable>
            </View>
            {reverifyPhotos.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingTop: 6, paddingRight: 6 }}>
                {reverifyPhotos.map((uri, idx) => (
                  <View key={idx} style={{ position: 'relative' }}>
                    <Image source={{ uri }} style={{ width: 64, height: 64, borderRadius: 12, backgroundColor: '#E2E8F0' }} />
                    <TouchableOpacity
                      onPress={() => setReverifyPhotos((prev) => prev.filter((_, i) => i !== idx))}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      style={{ position: 'absolute', top: -5, right: -5, width: 22, height: 22, borderRadius: 11, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Ionicons name="close" size={12} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
          <View style={styles.reverifyActions}>
            <FluidPressable
              haptic
              containerStyle={{ flex: 1 }}
              style={[styles.outlineBtn, { height: 48 }]}
              disabled={requestingReverify}
              onPress={() => setReverifyModalOpen(false)}
            >
              <Text style={styles.outlineText}>{t.cancel || 'Cancel'}</Text>
            </FluidPressable>
            <FluidPressable
              haptic
              containerStyle={{ flex: 1.3 }}
              style={[styles.homeBtn, { height: 48 }]}
              disabled={requestingReverify}
              onPress={submitReverificationRequest}
            >
              <Ionicons name="send-outline" size={16} color={Colors.accentMint} />
              <Text style={styles.homeBtnText}>
                {requestingReverify ? 'Sending...' : 'Send to Doctor'}
              </Text>
            </FluidPressable>
          </View>
        </ScrollView>
      </FluidModal>
      </ScrollView>
    </AmbientCanvas>
  );
};

const Row = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.dataRow}>
    <Text style={styles.dataLabel}>{label}</Text>
    <Text style={styles.dataValue}>{value || '—'}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16, paddingBottom: 36 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  headerTitleGroup: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  backHeaderBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: { ...FluidTypography.screenTitle, color: Colors.primaryDark, flexShrink: 1 },
  completeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E8F7EF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  completeText: { fontSize: 11, fontWeight: '800', color: Colors.success },
  reportHeader: {
    backgroundColor: FluidColors.cardSurface,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 20,
    padding: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    ...FluidShadows.card,
  },
  reportLabel: { fontSize: 11, fontWeight: '900', color: Colors.textMuted, letterSpacing: 0.8 },
  reportNumber: { fontSize: 17, fontWeight: '900', color: Colors.primaryTeal, marginTop: 2, fontVariant: ['tabular-nums'] },
  dateLabel: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary, fontVariant: ['tabular-nums'] },
  offline: {
    backgroundColor: '#FFF6E1',
    padding: 12,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  offlineText: { fontSize: 12, color: Colors.warning, marginLeft: 8, flex: 1, lineHeight: 17 },
  nonUlceratedBanner: {
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: 14,
    padding: 13,
    marginTop: 10,
  },
  nonUlceratedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 5,
  },
  nonUlceratedTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0369A1',
  },
  nonUlceratedBody: {
    fontSize: 11.5,
    color: '#0C4A6E',
    lineHeight: 17,
  },
  intactEpitheliumContainer: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 4,
  },
  intactEpitheliumBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  intactEpitheliumText: {
    flex: 1,
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '800',
    color: '#15803D',
  },
  intactSubtext: {
    fontSize: 11.5,
    color: '#166534',
    marginTop: 4,
    lineHeight: 16,
  },
  card: {
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 22,
    padding: 16,
    marginTop: 10,
    ...FluidShadows.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: Colors.primaryDark, marginBottom: 8, flexShrink: 1, ...FluidTypography.base },
  subText: { fontSize: 11, color: Colors.textSecondary, marginBottom: 12 },
  arucoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#E8F7EF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  arucoText: { fontSize: 11.5, fontWeight: '700', color: Colors.success },
  image: { width: '100%', height: 250, borderRadius: 12, backgroundColor: '#EEF2F4' },
  placeholderImage: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#F1F5F9',
  },
  placeholderImageText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  stackedBar: {
    height: 14,
    borderRadius: 7,
    flexDirection: 'row',
    overflow: 'hidden',
    backgroundColor: '#EEF2F4',
    marginBottom: 14,
  },
  barSegment: { height: '100%' },
  tissueGrid: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  tissueItem: { flexDirection: 'row', alignItems: 'flex-start', flex: 1, minWidth: 0 },
  tissueDot: { width: 10, height: 10, borderRadius: 5, marginTop: 4, marginRight: 6, flexShrink: 0 },
  tissueTitle: { fontSize: 11, fontWeight: '700', color: Colors.primaryDark, ...FluidTypography.base },
  tissuePercent: { fontSize: 16, fontWeight: '800', color: Colors.primaryDark, marginTop: 1, ...FluidTypography.tabularNums },
  tissueDesc: { fontSize: 10.5, color: Colors.textMuted, marginTop: 1, lineHeight: 14 },
  dataRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(18, 70, 78, 0.08)',
  },
  dataLabel: { fontSize: 12, color: Colors.textSecondary, flex: 1 },
  dataValue: { fontSize: 12, color: Colors.primaryDark, fontWeight: '800', textAlign: 'right', flex: 1.2, ...FluidTypography.tabularNums },
  sinbadGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginTop: 4 },
  sinbadItem: {
    width: '48.5%',
    backgroundColor: '#F8FCFB',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
  },
  sinbadTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 4 },
  sinbadName: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark, flex: 1, minWidth: 0, ...FluidTypography.base },
  sinbadBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, flexShrink: 0 },
  sinbadBadgeActive: { backgroundColor: '#FEE2E2' },
  sinbadBadgeZero: { backgroundColor: '#E6EFF0' },
  sinbadBadgeText: { fontSize: 10.5, fontWeight: '800', ...FluidTypography.tabularNums },
  sinbadActiveText: { color: '#DC2626' },
  sinbadZeroText: { color: '#475569' },
  sinbadDesc: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 4 },
  findingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginBottom: 6 },
  findingText: { fontSize: 12, color: Colors.textPrimary, lineHeight: 18, flex: 1 },
  actionHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  actionTitle: { fontSize: 14, fontWeight: '800', color: Colors.textPrimary, lineHeight: 20 },
  deadlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: '100%',
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    alignSelf: 'flex-start',
    marginVertical: 8,
  },
  deadlineText: { fontSize: 11.5, fontWeight: '800', color: Colors.primaryDark, flexShrink: 1 },
  protocolBody: { fontSize: 12.5, color: Colors.textSecondary, lineHeight: 18, marginTop: 4 },
  pdfButton: {
    minHeight: 52,
    paddingVertical: 13,
    paddingHorizontal: 20,
    borderRadius: FluidRadii.buttonLg,
    backgroundColor: Colors.primaryTeal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
    ...FluidShadows.buttonPrimary,
  },
  pdfText: { color: Colors.white, fontWeight: '800', fontSize: 14.5, flexShrink: 1, textAlign: 'center', ...FluidTypography.base },
  navButtonsRow: { flexDirection: 'row', marginTop: 10 },
  outlineBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: FluidRadii.buttonMd,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.24)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: FluidColors.buttonSurface,
    elevation: 0,
  },
  outlineText: { color: Colors.primaryDark, fontWeight: '800', fontSize: 13, flexShrink: 1, textAlign: 'center', ...FluidTypography.base },
  homeBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: FluidRadii.buttonMd,
    backgroundColor: Colors.primaryTeal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    ...FluidShadows.buttonPrimary,
  },
  homeBtnText: { color: Colors.white, fontWeight: '800', fontSize: 13, flexShrink: 1, textAlign: 'center', ...FluidTypography.base },
  disclaimer: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceVariant,
    padding: 12,
    borderRadius: 12,
    marginTop: 14,
    alignItems: 'center',
  },
  disclaimerText: {
    flex: 1,
    fontSize: 11.5,
    color: Colors.textSecondary,
    lineHeight: 16,
    marginLeft: 8,
  },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  syncBadgeLocal: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  syncBadgeSynced: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  syncBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  syncBadgeTextLocal: {
    color: '#B45309',
  },
  syncBadgeTextSynced: {
    color: '#15803D',
  },
  imageWrapper: {
    position: 'relative',
    width: '100%',
    height: 250,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  maskToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: FluidRadii.pill,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.24)',
    backgroundColor: Colors.white,
  },
  maskToggleBtnActive: {
    backgroundColor: Colors.primaryTeal,
    borderColor: Colors.primaryTeal,
  },
  maskToggleText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: Colors.primaryTeal,
  },
  maskToggleTextActive: {
    color: Colors.white,
  },
  maskLegendPill: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  coralDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgb(250, 117, 106)',
  },
  maskLegendText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  metrologyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: FluidRadii.pill,
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
  },
  metrologyBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  metricGrid: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  metricBox: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#F8FCFB',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
    paddingVertical: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricVal: {
    fontSize: 15.5,
    fontWeight: '800',
    color: Colors.primaryTeal,
    textAlign: 'center',
    ...FluidTypography.tabularNums,
  },
  metricLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: Colors.textSecondary,
    marginTop: 3,
    textAlign: 'center',
    textTransform: 'uppercase',
    ...FluidTypography.base,
  },
  healingRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  healingStatBox: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#F8FCFB',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  healingStatVal: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.primaryTeal,
    textAlign: 'center',
    ...FluidTypography.tabularNums,
  },
  healingStatLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: Colors.textSecondary,
    marginTop: 3,
    textAlign: 'center',
    textTransform: 'uppercase',
    ...FluidTypography.base,
  },
  tissueBarContainer: {
    height: 12,
    borderRadius: 6,
    flexDirection: 'row',
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
  },
  tissueBarSegment: {
    height: '100%',
  },
  tissueLegendRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
    flexWrap: 'wrap',
    gap: 6,
  },
  tissueLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  doctorCard: {
    borderRadius: 22,
    padding: 16,
    marginTop: 10,
    marginBottom: 4,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    ...FluidShadows.card,
  },
  doctorCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  doctorBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    maxWidth: '100%',
    backgroundColor: '#EDF7F6',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
  },
  doctorBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primaryDark,
    flexShrink: 1,
    ...FluidTypography.base,
  },
  doctorStatusPill: {
    backgroundColor: Colors.primaryTeal,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 0,
  },
  doctorStatusText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    ...FluidTypography.base,
  },
  doctorCardTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: Colors.primaryDark,
    marginBottom: 4,
    ...FluidTypography.base,
  },
  doctorCardNotes: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    lineHeight: 18,
    marginBottom: 10,
  },
  doctorSection: {
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(18, 70, 78, 0.08)',
    paddingTop: 8,
  },
  doctorSectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryTeal,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 6,
    flexShrink: 1,
    ...FluidTypography.base,
  },
  medsChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  medChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.12)',
  },
  medChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.primaryDark,
    flexShrink: 1,
  },
  precRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginBottom: 4,
  },
  precText: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    flex: 1,
    lineHeight: 16,
  },
  doctorFollowUpBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FCFB',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    marginTop: 10,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.12)',
  },
  doctorFollowUpText: {
    flex: 1,
    fontSize: 12,
    color: Colors.primaryDark,
    ...FluidTypography.tabularNums,
  },

  /* Triage Pending Card */
  triagePendingCard: {
    borderRadius: 22,
    padding: 16,
    marginTop: 10,
    marginBottom: 4,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.12)',
    ...FluidShadows.card,
  },
  triagePendingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  triagePendingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#EDF7F6',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: FluidRadii.pill,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
  },
  pulseDotBlue: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.primaryTeal,
  },
  triagePendingBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryDark,
    letterSpacing: 0.3,
  },
  triagePendingReportId: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.textMuted,
    letterSpacing: 0.5,
  },
  triagePendingTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: Colors.textPrimary,
    marginBottom: 3,
  },
  triagePendingDesc: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    lineHeight: 16,
    marginBottom: 12,
  },
  triagePendingTimeline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  triageTimelineStep: {
    alignItems: 'center',
    gap: 4,
  },
  timelineIconCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineIconDone: {
    backgroundColor: '#10B981',
  },
  timelineIconCurrent: {
    backgroundColor: '#EDF7F6',
    borderWidth: 1.5,
    borderColor: Colors.primaryTeal,
  },
  timelineIconWaiting: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  timelineStepLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  timelineConnector: {
    flex: 1,
    height: 1.5,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 6,
    marginBottom: 14,
  },
  timelineConnectorActive: {
    backgroundColor: 'rgba(18, 70, 78, 0.30)',
  },
  bookApptBtn: {
    minHeight: 50,
    paddingVertical: 13,
    paddingHorizontal: 20,
    borderRadius: FluidRadii.buttonLg,
    backgroundColor: Colors.primaryDark,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 10,
    ...FluidShadows.buttonPrimary,
  },
  reverifyBody: {
    backgroundColor: '#FFFFFF',
    padding: 20,
  },
  reverifySub: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    lineHeight: 18,
    marginBottom: 12,
  },
  reverifyInput: {
    minHeight: 96,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: 14,
    backgroundColor: '#F8FCFB',
    padding: 12,
    fontSize: 13.5,
    color: Colors.primaryDark,
    marginBottom: 14,
  },
  reverifyActions: {
    flexDirection: 'row',
    gap: 10,
  },
});
