import React, { useState, useEffect } from 'react';
import {
  Alert,
  AppState,
  AppStateStatus,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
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
  const { language } = useApp();
  const t = getDictionary(language);
  const tabNav = navigation.getParent?.();
  const rootFromParent = tabNav?.getParent?.() as NativeStackNavigationProp<RootStackParamList> | undefined;
  const root = (rootFromParent || navigation) as NativeStackNavigationProp<RootStackParamList>;
  const isInsideScanStack = Boolean(rootFromParent);
  const canGoBack = Boolean(navigation.canGoBack?.());

  const reportId = response.reportNumber || record.reportNumber || response.assessmentId || '';
  const patientIdentifier = (response as any).patientIdentifier || record.patientIdentifier || '';
  const isLocal = reportId.includes('LOCAL') || record.syncStatus === 'pending_upload';

  useEffect(() => {
    setFullResponse(initialResponse);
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
    const hasHeavyFields = Boolean(
      fullResponse?.aiDiagnostics?.maskImageBase64 || (fullResponse as any)?.originalImage
    );
    if (hasHeavyFields) return;
    let mounted = true;
    ScreeningService.getReportDetail(reportId)
      .then((detail) => {
        if (mounted && detail) {
          setFullResponse((prev) => ({ ...prev, ...detail }));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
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
              setDoctorReview(rev);
              setReverifySent(false);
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

  const handleRequestReverify = () => {
    if (isLocal || !patientIdentifier) {
      Alert.alert('Offline Report', 'Connect to the Heal6 server to request a physician re-verification.');
      return;
    }
    setReverifyNotes('');
    setReverifyPhotos([]);
    setReverifyModalOpen(true);
  };

  const handleAddReverifyPhoto = async () => {
    if (reverifyPhotos.length >= 4) {
      Alert.alert('Photo Limit Reached', 'You can attach up to 4 additional wound photos per request.');
      return;
    }
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission Needed', 'Please allow photo library access to attach wound photographs.');
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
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
      Alert.alert('Photo Error', 'Could not attach selected photo. Please try another image.');
    }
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
        reverifyPhotos
      );
      setReverifyModalOpen(false);
      setReverifyPhotos([]);
      setDoctorReview(null);
      setReverifySent(true);
      Alert.alert('Request Sent', 'Your attending physician has been notified in real time with your notes.');
    } catch {
      Alert.alert('Request Failed', 'Could not reach the clinical server. Please try again.');
    } finally {
      setRequestingReverify(false);
    }
  };

  const handleExportFhir = async () => {
    if (isLocal) return;
    setExportingFhir(true);
    try {
      const bundle = await ScreeningService.fetchFhirBundle(reportId || patientIdentifier);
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
  const isNormalSkin = formattedClassification.includes('Normal') || !d?.woundDetected || isZeroWound;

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
    : record.triageStatus;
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
    ? isNormalSkin || isZeroWound
      ? `${d!.convnextConfidence}% (No Ulcer Flagged)`
      : `${d!.convnextConfidence}% (Ulcer Screening)`
    : 'N/A (Not Reported)';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: Math.max(insets.top + 8, 20),
          paddingBottom: Math.max(insets.bottom + 24, 40),
        },
      ]}
    >
      {/* Header Bar */}
      <View style={styles.headerRow}>
        <View style={styles.headerTitleGroup}>
          {canGoBack && (
            <TouchableOpacity
              style={styles.backHeaderBtn}
              onPress={() => navigation.goBack()}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Go back"
            >
              <Ionicons name="chevron-back" size={20} color={Colors.primaryTeal} />
            </TouchableOpacity>
          )}
          <Text style={styles.header}>{t.screeningResult || 'Screening Result'}</Text>
        </View>
        <View style={styles.completeBadge}>
          <Ionicons name="checkmark-circle" size={16} color={Colors.success} />
          <Text style={styles.completeText}>{t.completed || 'Completed'}</Text>
        </View>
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
          {new Date(response.generatedAt).toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}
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
        patientId={record.patientIdentifier}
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
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {d?.croppedImageBase64 ? (
              <TouchableOpacity
                style={[styles.maskToggleBtn, viewMode === 'roi' && styles.maskToggleBtnActive]}
                onPress={() => setViewMode((prev) => (prev === 'framed' ? 'roi' : 'framed'))}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={viewMode === 'roi' ? 'crop' : 'crop-outline'}
                  size={13}
                  color={viewMode === 'roi' ? '#FFFFFF' : Colors.primaryTeal}
                />
                <Text style={[styles.maskToggleText, viewMode === 'roi' && styles.maskToggleTextActive]}>
                  {viewMode === 'roi' ? 'Wound ROI: ON' : 'Wound ROI: OFF'}
                </Text>
              </TouchableOpacity>
            ) : null}

            {d?.maskImageBase64 ? (
              <TouchableOpacity
                style={[styles.maskToggleBtn, showMask && styles.maskToggleBtnActive]}
                onPress={() => setShowMask((prev) => !prev)}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={showMask ? 'layers' : 'layers-outline'}
                  size={13}
                  color={showMask ? '#FFFFFF' : Colors.primaryTeal}
                />
                <Text style={[styles.maskToggleText, showMask && styles.maskToggleTextActive]}>
                  {showMask ? (t.aiMaskOn || 'AI Mask: ON') : (t.aiMaskOff || 'AI Mask: OFF')}
                </Text>
              </TouchableOpacity>
            ) : null}

            {d?.arucoDetected ? (
              <View style={styles.arucoBadge}>
                <Ionicons name="scan-outline" size={14} color={Colors.success} />
                <Text style={styles.arucoText}>{t.arucoCalibrated || 'ArUco Calibrated'}</Text>
              </View>
            ) : (
              <View style={[styles.arucoBadge, { backgroundColor: '#FEF3C7' }]}>
                <Ionicons name="alert-circle-outline" size={14} color="#B45309" />
                <Text style={[styles.arucoText, { color: '#B45309' }]}>Uncalibrated Estimate</Text>
              </View>
            )}
          </View>
        </View>

        {/* Frame / ROI Image Rendering */}
        {(() => {
          const resolvedBaseUri =
            (record?.imageUri && typeof record.imageUri === 'string' && record.imageUri.trim().length > 0)
              ? record.imageUri.trim()
              : ((response as any)?.originalImage && typeof (response as any).originalImage === 'string' && (response as any).originalImage.trim().length > 0)
              ? (response as any).originalImage.trim()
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
            <View style={styles.intactEpitheliumContainer}>
              <View style={styles.intactEpitheliumBar}>
                <Ionicons name="shield-checkmark" size={17} color="#059669" />
                <Text style={styles.intactEpitheliumText}>{t.intactEpithelium || 'Intact Epithelium: 100% (Healthy tissue)'}</Text>
              </View>
              <Text style={styles.intactSubtext}>
                {t.intactEpitheliumSub || 'No necrotic tissue, slough, or active ulcerative breach identified by computer vision segmentation.'}
              </Text>
            </View>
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
                  <View>
                    <Text style={styles.tissueTitle}>{t.granulation || 'Granulation'}</Text>
                    <Text style={styles.tissuePercent}>{gran}%</Text>
                    <Text style={styles.tissueDesc}>{t.healingTissue || 'Healing tissue'}</Text>
                  </View>
                </View>

                <View style={styles.tissueItem}>
                  <View style={[styles.tissueDot, { backgroundColor: '#F59E0B' }]} />
                  <View>
                    <Text style={styles.tissueTitle}>{t.slough || 'Slough'}</Text>
                    <Text style={styles.tissuePercent}>{slough}%</Text>
                    <Text style={styles.tissueDesc}>{t.nonViableSlough || 'Non-viable slough'}</Text>
                  </View>
                </View>

                <View style={styles.tissueItem}>
                  <View style={[styles.tissueDot, { backgroundColor: '#334155' }]} />
                  <View>
                    <Text style={styles.tissueTitle}>{t.necrotic || 'Necrotic'}</Text>
                    <Text style={styles.tissuePercent}>{necrotic}%</Text>
                    <Text style={styles.tissueDesc}>{t.necroticEschar || 'Necrotic eschar'}</Text>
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
              value={`${d.calculatedAreaCm2} cm²${d.arucoDetected ? '' : ' (Uncalibrated)'}`}
            />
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
              <Ionicons name="cube-outline" size={13} color="#0284C7" />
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
            <Text style={[styles.sectionTitle, { marginBottom: 0, marginLeft: 8 }]}>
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
          <Text style={[styles.sectionTitle, { marginBottom: 0, marginLeft: 8 }]}>Healing Timeline & Area Summary</Text>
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
              {isNormalSkin ? '0.0 cm²' : `${d?.calculatedAreaCm2 != null ? d.calculatedAreaCm2.toFixed(2) : '0.00'} cm²`}
            </Text>
            <Text style={styles.healingStatLabel}>
              {d?.arucoDetected ? 'Calibrated Area' : 'Uncalibrated Area Est.'}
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
              Ordered by {ref.physicianName} · {new Date(ref.createdAt).toLocaleString()}
            </Text>
            {!!ref.clinicalNotes && (
              <Text style={{ fontSize: 12, lineHeight: 17, color: '#334155', marginBottom: 10 }}>
                {ref.clinicalNotes}
              </Text>
            )}
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: isStat ? '#DC2626' : '#D97706',
                paddingVertical: 10,
                borderRadius: 10,
              }}
              onPress={() =>
                root?.navigate(ROUTES.APPOINTMENT, {
                  isPriority: true,
                  patientIdentifier: patientIdentifier || ref.patientId,
                })
              }
              activeOpacity={0.85}
            >
              <Ionicons name="calendar-outline" size={16} color={Colors.white} />
              <Text style={{ color: Colors.white, fontSize: 12.5, fontWeight: '800' }}>
                Request Priority Consultation
              </Text>
            </TouchableOpacity>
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
          {!!doctorReview.doctorNotes && (
            <Text style={styles.doctorCardNotes}>{doctorReview.doctorNotes}</Text>
          )}

          {/* Prescriptions */}
          {doctorReview.prescriptions && doctorReview.prescriptions.length > 0 && (
            <View style={styles.doctorSection}>
              <Text style={styles.doctorSectionLabel}>
                <Ionicons name="medkit-outline" size={13} color={Colors.primaryTeal} /> {t.prescribedMedications || 'Prescribed Regimen & Dressings'}
              </Text>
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
              <Text style={styles.doctorSectionLabel}>
                <Ionicons name="checkmark-done-circle-outline" size={13} color={Colors.primaryTeal} /> {t.carePrecautions || 'Clinical Precautions & Care Plan'}
              </Text>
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
                <Ionicons name="time-outline" size={12} color="#0284C7" />
              </View>
              <Text style={[styles.timelineStepLabel, { color: '#0284C7', fontWeight: '800' }]}>Doctor Review</Text>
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
      <TouchableOpacity
        style={styles.pdfButton}
        onPress={openPdf}
        disabled={openingPdf}
        activeOpacity={0.85}
      >
        <Ionicons name="document-attach-outline" size={20} color={Colors.white} />
        <Text style={styles.pdfText}>
          {openingPdf ? 'Generating PDF Report...' : (t.downloadPdfBtn || 'Download / View PDF Report')}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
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
        activeOpacity={0.85}
      >
        <Ionicons name="calendar-outline" size={19} color={Colors.white} />
        <Text style={styles.pdfText}>
          {sinbadScore >= 4 ? 'Book Priority Clinic Consultation' : (t.bookAppointment || 'Book Clinic Appointment')}
        </Text>
      </TouchableOpacity>

      {!isLocal && (
        <TouchableOpacity
          style={[styles.outlineBtn, { marginTop: 10, borderColor: '#0284C7' }]}
          onPress={handleExportFhir}
          disabled={exportingFhir}
          activeOpacity={0.85}
        >
          <Ionicons name="code-slash-outline" size={18} color="#0284C7" />
          <Text style={[styles.outlineText, { color: '#0284C7' }]}>
            {exportingFhir ? 'Exporting Summary...' : (t.exportFhirBtn || 'Export Medical Summary (FHIR)')}
          </Text>
        </TouchableOpacity>
      )}

      {!isLocal && (
        <TouchableOpacity
          style={[styles.outlineBtn, { marginTop: 10, marginBottom: 4, borderColor: reverifySent ? '#10B981' : '#0D9488' }]}
          onPress={handleRequestReverify}
          disabled={requestingReverify || reverifySent}
          activeOpacity={0.85}
        >
          <Ionicons
            name={reverifySent ? 'checkmark-circle-outline' : 'refresh-circle-outline'}
            size={18}
            color={reverifySent ? '#10B981' : Colors.primaryTeal}
          />
          <Text style={[styles.outlineText, reverifySent && { color: '#10B981' }]}>
            {requestingReverify
              ? 'Sending Re-Verification Request...'
              : reverifySent
              ? (t.reverifyPendingBtn || 'Re-Review Requested — Waiting for Doctor')
              : (t.requestReverifyBtn || 'Request Doctor Re-Review')}
          </Text>
        </TouchableOpacity>
      )}

      <View style={styles.navButtonsRow}>
        <TouchableOpacity
          style={[styles.outlineBtn, { flex: 1, marginRight: 6 }]}
          onPress={() => goToTab('History')}
          activeOpacity={0.85}
        >
          <Ionicons name="time-outline" size={18} color={Colors.primaryTeal} />
          <Text style={styles.outlineText}>{t.myReports || 'Past Reports'}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.homeBtn, { flex: 1, marginLeft: 6 }]}
          onPress={() => goToTab('Home')}
          activeOpacity={0.85}
        >
          <Ionicons name="home-outline" size={18} color={Colors.white} />
          <Text style={styles.homeBtnText}>{t.home || 'Return Home'}</Text>
        </TouchableOpacity>
      </View>

      {/* Medical Disclaimer */}
      <View style={styles.disclaimer}>
        <Ionicons name="shield-checkmark-outline" size={20} color={Colors.textSecondary} />
        <Text style={styles.disclaimerText}>
          {t.disclaimer || 'Screening aid only — not a standalone medical diagnosis. Always consult a licensed physician for clinical diagnosis and treatment.'}
        </Text>
      </View>

      {/* Physician Re-Verification Notes Modal */}
      <Modal
        visible={reverifyModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!requestingReverify) setReverifyModalOpen(false);
        }}
      >
        <KeyboardAvoidingView
          style={styles.reverifyBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.reverifyCard}>
            <View style={styles.reverifyHeader}>
              <Text style={styles.reverifyTitle}>Request Physician Re-Verification</Text>
              <TouchableOpacity
                onPress={() => !requestingReverify && setReverifyModalOpen(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={22} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>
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
                <TouchableOpacity
                  onPress={handleAddReverifyPhoto}
                  disabled={requestingReverify || reverifyPhotos.length >= 4}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: Colors.primaryLight }}
                >
                  <Ionicons name="camera-outline" size={14} color={Colors.primaryDark} />
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: Colors.primaryDark }}>Add Photo</Text>
                </TouchableOpacity>
              </View>
              {reverifyPhotos.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {reverifyPhotos.map((uri, idx) => (
                    <View key={idx} style={{ position: 'relative' }}>
                      <Image source={{ uri }} style={{ width: 64, height: 64, borderRadius: 10, backgroundColor: '#E2E8F0' }} />
                      <TouchableOpacity
                        onPress={() => setReverifyPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        style={{ position: 'absolute', top: -5, right: -5, width: 20, height: 20, borderRadius: 10, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Ionicons name="close" size={12} color="#FFFFFF" />
                      </TouchableOpacity>
                    </View>
                  ))}
                </ScrollView>
              )}
            </View>
            <View style={styles.reverifyActions}>
              <TouchableOpacity
                style={[styles.outlineBtn, { flex: 1, height: 46 }]}
                disabled={requestingReverify}
                onPress={() => setReverifyModalOpen(false)}
              >
                <Text style={styles.outlineText}>{t.cancel || 'Cancel'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.homeBtn, { flex: 1.3, height: 46 }]}
                disabled={requestingReverify}
                onPress={submitReverificationRequest}
              >
                <Ionicons name="send-outline" size={16} color={Colors.white} />
                <Text style={styles.homeBtnText}>
                  {requestingReverify ? 'Sending...' : 'Send to Doctor'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </ScrollView>
  );
};

const Row = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.dataRow}>
    <Text style={styles.dataLabel}>{label}</Text>
    <Text style={styles.dataValue}>{value || '—'}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  headerTitleGroup: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  backHeaderBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: { fontSize: 22, fontWeight: '900', color: Colors.textPrimary, flexShrink: 1 },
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
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  reportLabel: { fontSize: 11, fontWeight: '900', color: Colors.textMuted, letterSpacing: 0.8 },
  reportNumber: { fontSize: 17, fontWeight: '900', color: Colors.primaryTeal, marginTop: 2 },
  dateLabel: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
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
    fontSize: 13,
    fontWeight: '800',
    color: '#15803D',
  },
  intactSubtext: {
    fontSize: 11,
    color: '#166534',
    marginTop: 4,
    lineHeight: 15,
  },
  card: {
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 16,
    padding: 14,
    marginTop: 10,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: Colors.textPrimary, marginBottom: 8 },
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
  tissueGrid: { flexDirection: 'row', justifyContent: 'space-between' },
  tissueItem: { flexDirection: 'row', alignItems: 'flex-start', flex: 1 },
  tissueDot: { width: 10, height: 10, borderRadius: 5, marginTop: 4, marginRight: 6 },
  tissueTitle: { fontSize: 11, fontWeight: '700', color: Colors.textPrimary },
  tissuePercent: { fontSize: 16, fontWeight: '900', color: Colors.textPrimary, marginTop: 1 },
  tissueDesc: { fontSize: 11, color: Colors.textMuted, marginTop: 1 },
  dataRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF3F5',
  },
  dataLabel: { fontSize: 12, color: Colors.textSecondary, flex: 1 },
  dataValue: { fontSize: 12, color: Colors.textPrimary, fontWeight: '800', textAlign: 'right', flex: 1.2 },
  sinbadGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  sinbadItem: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sinbadTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sinbadName: { fontSize: 11, fontWeight: '800', color: Colors.textPrimary, flex: 1 },
  sinbadBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  sinbadBadgeActive: { backgroundColor: '#FEE2E2' },
  sinbadBadgeZero: { backgroundColor: '#E2E8F0' },
  sinbadBadgeText: { fontSize: 11.5, fontWeight: '900' },
  sinbadActiveText: { color: '#DC2626' },
  sinbadZeroText: { color: '#64748B' },
  sinbadDesc: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 4 },
  findingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginBottom: 6 },
  findingText: { fontSize: 12, color: Colors.textPrimary, lineHeight: 18, flex: 1 },
  actionHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  actionTitle: { fontSize: 14, fontWeight: '800', color: Colors.textPrimary, lineHeight: 20 },
  deadlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    alignSelf: 'flex-start',
    marginVertical: 8,
  },
  deadlineText: { fontSize: 11, fontWeight: '800', color: Colors.primaryTeal },
  protocolBody: { fontSize: 12, color: Colors.textSecondary, lineHeight: 18, marginTop: 4 },
  pdfButton: {
    height: 52,
    borderRadius: 14,
    backgroundColor: Colors.primaryTeal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
    shadowColor: Colors.primaryTeal,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 3,
  },
  pdfText: { color: Colors.white, fontWeight: '900', fontSize: 15 },
  navButtonsRow: { flexDirection: 'row', marginTop: 10 },
  outlineBtn: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: Colors.primaryTeal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.white,
  },
  outlineText: { color: Colors.primaryTeal, fontWeight: '800', fontSize: 13 },
  homeBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#0F766E',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  homeBtnText: { color: Colors.white, fontWeight: '800', fontSize: 13 },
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
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.primaryTeal,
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
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  metrologyBadgeText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#0369A1',
  },
  metricGrid: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  metricBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricVal: {
    fontSize: 16,
    fontWeight: '900',
    color: Colors.primaryTeal,
  },
  metricLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.textSecondary,
    marginTop: 2,
    textTransform: 'uppercase',
  },
  healingRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  healingStatBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  healingStatVal: {
    fontSize: 17,
    fontWeight: '900',
    color: Colors.primaryTeal,
  },
  healingStatLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.textSecondary,
    marginTop: 2,
    textTransform: 'uppercase',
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
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#CCFBF1',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 3,
  },
  doctorCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  doctorBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0FDFA',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CCFBF1',
  },
  doctorBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F766E',
  },
  doctorStatusPill: {
    backgroundColor: '#0D9488',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  doctorStatusText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  doctorCardTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: Colors.textPrimary,
    marginBottom: 4,
  },
  doctorCardNotes: {
    fontSize: 12,
    color: Colors.textSecondary,
    lineHeight: 18,
    marginBottom: 10,
  },
  doctorSection: {
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 8,
  },
  doctorSectionLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#0F766E',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 6,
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
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  medChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  precRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginBottom: 4,
  },
  precText: {
    fontSize: 11,
    color: Colors.textSecondary,
    flex: 1,
    lineHeight: 16,
  },
  doctorFollowUpBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  doctorFollowUpText: {
    fontSize: 11.5,
    color: Colors.textPrimary,
  },

  /* Triage Pending Card */
  triagePendingCard: {
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 2,
  },
  triagePendingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  triagePendingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0F9FF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  pulseDotBlue: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#0284C7',
  },
  triagePendingBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0369A1',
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
    backgroundColor: '#E0F2FE',
    borderWidth: 1.5,
    borderColor: '#0284C7',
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
    backgroundColor: '#BAE6FD',
  },
  bookApptBtn: {
    height: 50,
    borderRadius: 14,
    backgroundColor: '#0284C7',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 10,
  },
  reverifyBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  reverifyCard: {
    backgroundColor: Colors.white,
    borderRadius: 18,
    padding: 18,
  },
  reverifyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  reverifyTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: Colors.textPrimary,
    flex: 1,
    paddingRight: 8,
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
    borderColor: Colors.border,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    padding: 12,
    fontSize: 13.5,
    color: Colors.textPrimary,
    marginBottom: 14,
  },
  reverifyActions: {
    flexDirection: 'row',
    gap: 10,
  },
});
