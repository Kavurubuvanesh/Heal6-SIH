import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  AppStateStatus,
  Dimensions,
  Easing,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList, MainTabParamList, ROUTES } from '../navigation/routes';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidModal, FluidModalHeader, FluidPressable } from '../components/fluid';
import {
  FLUID_TAB_BAR_CLEARANCE,
  FluidColors,
  FluidRadii,
  FluidShadows,
  FluidTypography,
  useReducedMotion,
} from '../theme/fluidTokens';
import { Heal6Logo } from '../components/common/Heal6Logo';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';
import { OfflineStorage } from '../services/offlineStorage';
import { OfflineSyncQueue, PendingSyncCounts } from '../services/offlineSyncQueue';
import { AppStorage, SavedAppointment } from '../services/appStorage';
import { PatientRecord } from '../types/assessment.types';
import { TutorialOverlay } from '../components/common/TutorialOverlay';
import { ScreeningService, PatientReferral } from '../api/screeningService';
import { apiClient } from '../api/client';

const SCREEN_W = Dimensions.get('window').width;

const SYMPTOM_DESC: Record<string, string> = {
  ulcer: 'Sores or open wounds on your foot that are not healing.',
  redness: 'Areas of red, dark, or unusual color on your foot.',
  swelling: 'Noticeable swelling in your foot or ankle.',
  warmth: 'Your foot feels warmer than usual to the touch.',
  pain: 'Pain, soreness, or tenderness in your foot.',
  numbness: 'Difficulty feeling touch, temperature, or pain.',
  tingling: 'A tingling, pins-and-needles, or burning feeling.',
};

const symptomItems: {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  sinbadImpact: string;
  sinbadPoints: number;
}[] = [
    { key: 'ulcer', icon: 'bandage-outline', sinbadImpact: 'Context', sinbadPoints: 0 },
    { key: 'redness', icon: 'water-outline', sinbadImpact: 'Inf. Sign', sinbadPoints: 1 },
    { key: 'swelling', icon: 'footsteps-outline', sinbadImpact: 'Inf. Sign', sinbadPoints: 1 },
    { key: 'warmth', icon: 'thermometer-outline', sinbadImpact: 'Inf. Sign', sinbadPoints: 1 },
    { key: 'pain', icon: 'flash-outline', sinbadImpact: 'Context', sinbadPoints: 0 },
    { key: 'numbness', icon: 'radio-outline', sinbadImpact: '+1 Neuro.', sinbadPoints: 1 },
    { key: 'tingling', icon: 'pulse-outline', sinbadImpact: '+1 Neuro.', sinbadPoints: 1 },
  ];

type Props = BottomTabScreenProps<MainTabParamList, 'Home'>;

export const HomeScreen = ({ navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const isFocused = useIsFocused();
  const { language, profile, symptomFlags, toggleSymptomFlag } = useApp();
  const t = getDictionary(language);
  const [records, setRecords] = useState<PatientRecord[]>([]);
  const [lastAppointment, setLastAppointment] = useState<SavedAppointment | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [showAppFinder, setShowAppFinder] = useState(false);
  const [showSymptomInfo, setShowSymptomInfo] = useState(false);
  const [acknowledgingRef, setAcknowledgingRef] = useState<string | null>(null);
  const [alertsRead, setAlertsRead] = useState(false);
  const [referrals, setReferrals] = useState<PatientReferral[]>([]);
  const [pendingSync, setPendingSync] = useState<PendingSyncCounts>({ scans: 0, appointments: 0, total: 0 });
  const [syncingPending, setSyncingPending] = useState(false);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const lastSeenReferralRef = useRef<string | null>(null);
  const hasInitializedReferralsRef = useRef(false);
  const reportsEtagRef = useRef<string | null>(null);
  const healthPulseAnim = useRef(new Animated.Value(1)).current;

  const [doctorReview, setDoctorReview] = useState<{
    hasReview: boolean;
    status?: string;
    reportNumber?: string;
    patientIdentifier?: string;
    finalScore?: number;
    triageLevel?: string;
    triageCategory?: string;
    sinbadBreakdown?: {
      totalScore?: number;
      siteScore?: number;
      ischemiaScore?: number;
      neuropathyScore?: number;
      infectionScore?: number;
      areaScore?: number;
      depthScore?: number;
      category?: string;
    };
    physicianName?: string;
    doctorNotes?: string;
    reviewStatus?: string;
    prescriptions?: string[];
    precautions?: string[];
    followUpDate?: string;
    callBackDays?: number;
    verifiedAt?: string;
    doctorClearedUlcer?: boolean;
    doctorConfirmedUlcerOverride?: boolean;
    doctorOverrideSummary?: string;
  } | null>(null);

  const rootNavigation = navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();

  const load = useCallback(async () => {
    const userIdentifier = profile?.email || null;
    const local = await OfflineStorage.getAllAssessments(userIdentifier);
    const queuedCounts = await OfflineSyncQueue.getPendingCounts(userIdentifier);
    setPendingSync(queuedCounts);

    // Opportunistically drain queued offline scans/appointments whenever server is reachable
    if (queuedCounts.total > 0) {
      try {
        const syncRes = await OfflineSyncQueue.syncAllPending(userIdentifier);
        setPendingSync(syncRes.remaining);
        if (syncRes.droppedInvalidScans > 0) {
          Alert.alert(
            'Queued Scan Needs Retake',
            `${syncRes.droppedInvalidScans} offline scan(s) did not pass photo clarity checks when syncing. Please capture a clear foot photo.`
          );
        }
      } catch {
        // Still offline; retain queue safely
      }
    }

    const [reportsRes, reviewRes, referralsRes, apptsRes] = await Promise.allSettled([
      ScreeningService.listReportsSummary({ limit: 30, etag: reportsEtagRef.current }),
      ScreeningService.getLatestDoctorReview(),
      ScreeningService.getMyReferralsResult(),
      apiClient.get('/api/v1/appointments'),
    ]);

    // Only update doctorReview when remote fetch succeeded — NEVER wipe prescriptions on transient 4G error
    if (reviewRes.status === 'fulfilled' && reviewRes.value?.ok !== false) {
      setDoctorReview(reviewRes.value);
    }

    // Only update referrals when remote fetch succeeded — NEVER wipe vascular alerts on transient 4G error
    if (referralsRes.status === 'fulfilled' && referralsRes.value.ok) {
      const remoteReferrals = referralsRes.value.referrals;
      setReferrals(remoteReferrals);
      const newestRef = remoteReferrals[0];
      if (newestRef && newestRef.referralCode !== lastSeenReferralRef.current) {
        const isLiveUpdate = hasInitializedReferralsRef.current;
        lastSeenReferralRef.current = newestRef.referralCode;
        setAlertsRead(false);
        if (isLiveUpdate) {
          try { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning); } catch {}
          Alert.alert(
            'Specialist Vascular Directive',
            `${newestRef.physicianName} dispatched an ${String(newestRef.priority || 'expedited').toUpperCase()} referral (${newestRef.referralCode}) to ${newestRef.departmentLabel}.\n\nTap OK to view details on your Home screen.`
          );
        }
      }
      hasInitializedReferralsRef.current = true;
    }

    if (reportsRes.status === 'fulfilled') {
      reportsEtagRef.current = reportsRes.value.etag;
      if (!reportsRes.value.notModified && Array.isArray(reportsRes.value.reports)) {
        const remoteReports = reportsRes.value.reports;
        if (remoteReports.length > 0) {
          const mapped: PatientRecord[] = remoteReports.map((r: any) => ({
            id: r.assessmentId,
            reportNumber: r.reportNumber,
            patientIdentifier: r.patientIdentifier || r.patient_id || userIdentifier || '',
            timestamp: r.generatedAt,
            imageUri: r.imageUri || r.originalImage || '',
            clinicalData: r.clinicalData || {},
            screeningResult: r,
            triageStatus: r.triageCategory,
            location: r.location || { latitude: r.latitude ?? null, longitude: r.longitude ?? null },
            syncStatus: 'synced',
          }));
          setRecords(mapped);
          await OfflineStorage.saveAssessmentsBatch(mapped, userIdentifier);
        } else {
          setRecords([]);
          if (queuedCounts.scans === 0) {
            await OfflineStorage.clearUserAssessments(userIdentifier).catch(() => {});
          }
        }
      }
    } else {
      setRecords(local);
    }

    // Sync live server appointments (including doctor-scheduled follow-ups) onto Home
    let syncedAppt: SavedAppointment | null = null;
    if (apptsRes.status === 'fulfilled' && Array.isArray(apptsRes.value?.data)) {
      const activeAppt = apptsRes.value.data.find((a: any) => {
        const st = String(a?.status || '').toUpperCase();
        return st !== 'CANCELLED' && st !== 'COMPLETED';
      });
      if (activeAppt) {
        syncedAppt = {
          reason: activeAppt.reason || 'Clinic Consultation',
          date: activeAppt.preferredDate || '',
          preferredTime: activeAppt.preferredTime || '',
          status: String(activeAppt.status || 'REQUESTED').toUpperCase(),
          notes: activeAppt.notes || '',
          timestamp: activeAppt.createdAt || new Date().toISOString(),
        };
        await AppStorage.setLastAppointment(syncedAppt).catch(() => {});
        setLastAppointment(syncedAppt);
      } else {
        await AppStorage.clearLastAppointment().catch(() => {});
        setLastAppointment(null);
      }
    } else {
      const appt = await AppStorage.getLastAppointment();
      setLastAppointment(appt);
    }
  }, [profile?.email]);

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

  const handleManualSyncPending = async () => {
    if (syncingPending) return;
    setSyncingPending(true);
    try {
      const res = await OfflineSyncQueue.syncAllPending(profile?.email || null);
      setPendingSync(res.remaining);
      const uploaded = res.syncedScans + res.syncedAppointments;
      if (uploaded > 0) {
        await load();
        Alert.alert(
          'Offline Queue Synced',
          `Successfully transmitted ${res.syncedScans} scan(s) and ${res.syncedAppointments} appointment request(s) to the clinic.${res.remaining.total > 0 ? ` ${res.remaining.total} item(s) still waiting.` : ''}`
        );
      } else if (res.droppedInvalidScans > 0) {
        Alert.alert(
          'Photo Retake Needed',
          `${res.droppedInvalidScans} queued scan(s) could not pass photo quality checks and were cleared. Please capture a clear foot photo.`
        );
      } else {
        Alert.alert(
          'Still Offline',
          'Could not reach the Heal6 server yet. Your queued items remain safely stored and will auto-sync once connectivity returns.'
        );
      }
    } finally {
      setSyncingPending(false);
    }
  };

  useEffect(() => {
    reportsEtagRef.current = null;
  }, [profile?.email]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (isFocused && isAppActive) {
      load();
    }
  }, [isFocused, isAppActive, load]);

  // Foreground-only, focused-only clinical sync (30s interval — paused in background or other tabs)
  useEffect(() => {
    if (!isFocused || !isAppActive) return;
    const timer = setInterval(() => {
      load();
    }, 30000);
    return () => clearInterval(timer);
  }, [isFocused, isAppActive, load]);

  useEffect(() => {
    AppStorage.getTutorialComplete().then((done) => setShowTutorial(!done));
  }, []);

  const latest = records[0];

  useEffect(() => {
    if (!isFocused || !isAppActive || reducedMotion || !latest) {
      healthPulseAnim.stopAnimation();
      healthPulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(healthPulseAnim, {
          toValue: 1.03,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(healthPulseAnim, {
          toValue: 1.0,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [isFocused, isAppActive, reducedMotion, latest, healthPulseAnim]);

  const selectedCount = Object.values(symptomFlags).filter(Boolean).length;

  const reviewMatchesLatest = Boolean(
    latest &&
    doctorReview?.hasReview &&
    (!doctorReview.reportNumber || !latest.reportNumber || doctorReview.reportNumber === latest.reportNumber)
  );
  const rawSinbadBreakdown = latest?.screeningResult?.sinbadBreakdown;
  const sinbadBreakdown = reviewMatchesLatest && doctorReview?.sinbadBreakdown
    ? {
        ...(rawSinbadBreakdown || {}),
        ...doctorReview.sinbadBreakdown,
        totalScore:
          typeof doctorReview.finalScore === 'number'
            ? doctorReview.finalScore
            : (doctorReview.sinbadBreakdown.totalScore ?? rawSinbadBreakdown?.totalScore ?? 0),
      }
    : rawSinbadBreakdown;
  const sinbadScore = latest
    ? (reviewMatchesLatest && typeof doctorReview?.finalScore === 'number'
        ? doctorReview.finalScore
        : (sinbadBreakdown?.totalScore ?? 0))
    : null;
  const category = reviewMatchesLatest
    ? ((doctorReview?.triageCategory ||
        ((sinbadScore ?? 0) >= 4
          ? 'URGENT_ATTENTION'
          : (sinbadScore ?? 0) >= 2
          ? 'ATTENTION_RECOMMENDED'
          : 'LOW_CONCERN')) as any)
    : (latest?.triageStatus || 'LOW_CONCERN');
  const isModerateCat = category === 'ATTENTION_RECOMMENDED' || (category as string) === 'MODERATE_CONCERN';
  const riskLabel = latest
    ? (category === 'LOW_CONCERN' ? t.lowRisk : isModerateCat ? t.moderateRisk : t.highRisk)
    : 'Awaiting Initial Scan';
  const riskColor = !latest
    ? '#64748B'
    : category === 'LOW_CONCERN' ? '#0D9488' : isModerateCat ? '#D97706' : '#DC2626';
  const riskBg = !latest
    ? '#F8FAFC'
    : category === 'LOW_CONCERN' ? '#F0FDFA' : isModerateCat ? '#FFFBEB' : '#FEF2F2';
  const riskBorder = !latest
    ? '#E2E8F0'
    : category === 'LOW_CONCERN' ? '#CCFBF1' : isModerateCat ? '#FDE68A' : '#FECACA';
  const riskMessage = !latest
    ? 'Capture your first calibrated foot scan to compute SINBAD triage assessment.'
    : category === 'LOW_CONCERN' ? t.keepRoutine : isModerateCat ? t.moderateRiskDesc : t.urgentRiskDesc;

  const diag = latest?.screeningResult?.aiDiagnostics;
  const doctorCleared = Boolean(
    (reviewMatchesLatest && doctorReview?.doctorClearedUlcer) ||
    (diag as any)?.doctorClearedUlcer
  );
  const doctorConfirmedOverride = Boolean(
    (reviewMatchesLatest && doctorReview?.doctorConfirmedUlcerOverride) ||
    (diag as any)?.doctorConfirmedUlcerOverride
  );
  const isWoundDetected = doctorCleared
    ? false
    : doctorConfirmedOverride
      ? true
      : Boolean(diag?.woundDetected && (diag?.calculatedAreaCm2 ?? 0) > 0);
  const calculatedArea = !doctorCleared && (diag?.calculatedAreaCm2 ?? 0) > 0 ? (diag?.calculatedAreaCm2 ?? 0) : 0;
  const infectionRisk = doctorCleared ? 0 : (diag?.infectionRiskPercent ?? 0);

  // If intact skin (no ulcer detected), show 100% on the first bar ("Intact Skin"); if doctor confirmed with 0 area, avoid claiming Intact 100%
  const tissueBreakdown = latest
    ? {
      granulation: isWoundDetected
        ? (diag?.tissueBreakdown?.granulation ?? (doctorConfirmedOverride ? 0 : 65))
        : 100,
      slough: isWoundDetected ? (diag?.tissueBreakdown?.slough ?? (doctorConfirmedOverride ? 0 : 25)) : 0,
      necrotic: isWoundDetected ? (diag?.tissueBreakdown?.necrotic ?? (doctorConfirmedOverride ? 0 : 10)) : 0,
    }
    : { granulation: 0, slough: 0, necrotic: 0 };

  const dnaScore = latest
    ? Math.max(0, 100 - Math.round(((sinbadScore ?? 0) / 6) * 60 + (infectionRisk / 100) * 40))
    : null;
  const dnaColor = dnaScore === null ? '#64748B' : dnaScore >= 75 ? '#059669' : dnaScore >= 45 ? '#D97706' : '#DC2626';
  const dnaLabel = dnaScore === null ? 'Pending' : dnaScore >= 75 ? 'Excellent' : dnaScore >= 45 ? 'At Risk' : 'Critical';

  const scanTimeFormatted = latest
    ? (() => {
        const dt = new Date(latest.timestamp);
        return Number.isNaN(dt.getTime())
          ? 'Recent'
          : dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      })()
    : null;

  return (
    <AmbientCanvas>
      <View style={styles.container}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.content,
            {
              paddingTop: Math.max(insets.top + 8, 18),
              paddingBottom: FLUID_TAB_BAR_CLEARANCE + insets.bottom,
            },
          ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={Colors.primaryTeal}
            colors={[Colors.primaryTeal]}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }
      >
        {/* Top Bar Header */}
        <View style={styles.topRow}>
          <View style={{ flex: 1, minWidth: 0, paddingRight: 10 }}>
            <Heal6Logo compact />
            <Text style={styles.greeting} numberOfLines={2}>
              {t.hi}, {profile?.name || 'there'}
            </Text>
            <Text style={styles.subtitle} numberOfLines={2}>{t.keepFeet}</Text>
          </View>
          <View style={styles.topIcons}>
            <FluidPressable haptic style={styles.iconCircle} onPress={() => setShowNotifications(true)}>
              <Ionicons name="notifications-outline" size={22} color={Colors.primaryTeal} />
              {!alertsRead && (referrals.length > 0 || pendingSync.total > 0 || Boolean(doctorReview?.hasReview)) && (
                <View style={styles.redDot} />
              )}
            </FluidPressable>
            <FluidPressable haptic containerStyle={{ marginLeft: 8 }} onPress={() => navigation.navigate(ROUTES.PROFILE)} style={styles.iconCircle}>
              <Ionicons name="person-outline" size={22} color={Colors.primaryTeal} />
            </FluidPressable>
          </View>
        </View>

        {/* PENDING OFFLINE UPLOAD QUEUE BANNER */}
        {pendingSync.total > 0 && (
          <View style={styles.pendingSyncCard}>
            <View style={styles.pendingSyncIcon}>
              <Ionicons name="cloud-upload-outline" size={20} color="#B45309" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.pendingSyncTitle}>
                {pendingSync.total} Item{pendingSync.total > 1 ? 's' : ''} Waiting to Sync
              </Text>
              <Text style={styles.pendingSyncSub}>
                {[
                  pendingSync.scans > 0 ? `${pendingSync.scans} scan${pendingSync.scans > 1 ? 's' : ''}` : null,
                  pendingSync.appointments > 0 ? `${pendingSync.appointments} appointment${pendingSync.appointments > 1 ? 's' : ''}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}{' '}
                queued securely on this device.
              </Text>
            </View>
            <FluidPressable
              haptic
              style={styles.pendingSyncBtn}
              onPress={handleManualSyncPending}
              disabled={syncingPending}
            >
              {syncingPending ? (
                <ActivityIndicator size="small" color={Colors.white} />
              ) : (
                <Text style={styles.pendingSyncBtnText} numberOfLines={1}>{t.syncNow || 'Sync Now'}</Text>
              )}
            </FluidPressable>
          </View>
        )}

        {/* ACTIVE VASCULAR / SPECIALIST DIRECTIVE ALERT CARD */}
        {referrals.length > 0 && (() => {
          const ref = referrals[0];
          const isStat = String(ref.priority || '').toLowerCase() === 'stat';
          return (
            <View style={[styles.referralCard, isStat && styles.referralCardStat]}>
              <View style={styles.referralHeader}>
                <View style={[styles.referralBadge, isStat && styles.referralBadgeStat]}>
                  <Ionicons name="medkit" size={13} color={isStat ? '#DC2626' : '#B45309'} />
                  <Text style={[styles.referralBadgeText, isStat && { color: '#DC2626' }]} numberOfLines={1}>
                    VASCULAR · {String(ref.priority || 'EXPEDITED').toUpperCase()}
                  </Text>
                </View>
                <Text style={styles.referralCode} numberOfLines={1}>{ref.referralCode}</Text>
              </View>

              <Text style={styles.referralDept}>{ref.departmentLabel}</Text>
              <Text style={styles.referralMeta}>
                Ordered by {ref.physicianName} · {(() => {
                  const dt = new Date(ref.createdAt);
                  return Number.isNaN(dt.getTime())
                    ? 'Recent'
                    : dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                })()}
              </Text>
              {!!ref.clinicalNotes && (
                <Text style={styles.referralNotes} numberOfLines={4}>{ref.clinicalNotes}</Text>
              )}

              <FluidPressable
                haptic
                style={[styles.referralActionBtn, isStat && { backgroundColor: '#DC2626' }]}
                onPress={() =>
                  rootNavigation?.navigate(ROUTES.APPOINTMENT, {
                    isPriority: true,
                    patientIdentifier: latest?.patientIdentifier || ref.patientId,
                    referralCode: ref.referralCode,
                  })
                }
              >
                <Ionicons name="calendar-outline" size={16} color={Colors.white} />
                <Text style={styles.referralActionText} numberOfLines={1}>
                  {t.priorityConsultation || 'Request Priority Consultation'}
                </Text>
                <Ionicons name="chevron-forward" size={15} color={Colors.white} />
              </FluidPressable>

              <FluidPressable
                haptic
                style={styles.referralDismissBtn}
                disabled={acknowledgingRef === ref.referralCode}
                onPress={() => handleAcknowledgeReferral(ref.referralCode)}
              >
                <Ionicons
                  name="checkmark-done-outline"
                  size={15}
                  color={isStat ? '#B91C1C' : '#92400E'}
                />
                <Text style={[styles.referralDismissText, isStat && { color: '#B91C1C' }]}>
                  {acknowledgingRef === ref.referralCode ? 'Clearing...' : 'Mark as Handled'}
                </Text>
              </FluidPressable>
            </View>
          );
        })()}

        {/* PILLAR 1 — FOOT HEALTH DNA ENGINE */}
        <FluidPressable
          haptic
          onPress={() => navigation.navigate(ROUTES.HISTORY)}
          style={styles.dnaCardShadow}
        >
          <LinearGradient
            colors={['#FFFFFF', '#F3FAF8', '#EBF7F4']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.dnaCard}
          >
            <View style={styles.dnaCardHeader}>
              <View style={styles.dnaHeaderLeft}>
                <View style={styles.dnaIconBadge}>
                  <Ionicons name="pulse" size={15} color={Colors.primaryTeal} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.dnaCategory} numberOfLines={1}>
                    {t.footHealthSummary || 'FOOT HEALTH SUMMARY'}
                  </Text>
                  <Text style={styles.dnaScanDate} numberOfLines={1}>
                    {latest ? `${t.lastScanLabel || 'Last scan'} ${scanTimeFormatted}` : (t.awaitingFirstScan || 'Awaiting first scan')}
                  </Text>
                </View>
              </View>
              <View style={[styles.dnaStatusPill, { borderColor: dnaColor + '44', backgroundColor: dnaColor + '14' }]}>
                <View style={[styles.dnaStatusDot, { backgroundColor: dnaColor }]} />
                <Text style={[styles.dnaStatusText, { color: dnaColor }]} numberOfLines={1}>{dnaLabel}</Text>
              </View>
            </View>

            <View style={styles.dnaMainRow}>
              <View style={styles.dnaRingWrap}>
                <Animated.View style={[styles.dnaRingOuter, { borderColor: dnaColor, transform: [{ scale: healthPulseAnim }] }]}>
                  <View style={styles.dnaRingInner}>
                    <Text style={[styles.dnaScoreVal, { color: dnaColor }]}>
                      {dnaScore !== null ? dnaScore : '—'}
                    </Text>
                    <Text style={styles.dnaScoreUnit}>/100</Text>
                  </View>
                </Animated.View>
                <Text style={styles.dnaRingLabel}>{t.healthScoreLabel || 'Health Score'}</Text>
              </View>

              <View style={styles.dnaTissueWrap}>
                <Text style={styles.dnaTissueTitle} numberOfLines={1}>
                  {t.woundTissueComposition || 'TISSUE COMPOSITION'}
                </Text>
                {doctorConfirmedOverride && calculatedArea === 0 ? (
                  <Text style={{ fontSize: 12, lineHeight: 17, color: '#B91C1C', fontWeight: '600' }}>
                    Ulcer confirmed by physician. Bedside measurement advised.
                  </Text>
                ) : (
                  [
                    { label: latest && !isWoundDetected ? (t.intactSkinLabel || 'Intact Skin') : (t.granulation || 'Granulation'), value: tissueBreakdown.granulation, color: '#10B981', textColor: '#047857' },
                    { label: t.slough || 'Slough', value: tissueBreakdown.slough, color: '#F59E0B', textColor: '#B45309' },
                    { label: t.necrotic || 'Necrotic', value: tissueBreakdown.necrotic, color: '#EF4444', textColor: '#B91C1C' },
                  ].map((row) => (
                    <View key={row.label} style={styles.tissueRow}>
                      <Text style={styles.tissueRowLabel} numberOfLines={1}>{row.label}</Text>
                      <View style={styles.tissueTrack}>
                        <View style={[styles.tissueFill, { width: `${Math.max(0, Math.min(100, Number(row.value) || 0))}%` as any, backgroundColor: row.color }]} />
                      </View>
                      <Text style={[styles.tissueRowVal, { color: row.textColor }]} numberOfLines={1}>{row.value}%</Text>
                    </View>
                  ))
                )}
              </View>
            </View>

            <View style={styles.dnaBottomRow}>
              <View style={styles.dnaMetric}>
                <Text style={styles.dnaMetricLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                  {t.woundAreaLabel || 'Wound Area'}
                </Text>
                <Text style={[styles.dnaMetricVal, { color: isWoundDetected ? '#DC2626' : '#047857' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                  {latest ? (doctorConfirmedOverride && calculatedArea === 0 ? 'Exam Req.' : isWoundDetected ? `${calculatedArea.toFixed(1)} cm²` : '0.0 cm²') : '—'}
                </Text>
              </View>
              <View style={styles.dnaMetricDivider} />
              <View style={styles.dnaMetric}>
                <Text style={styles.dnaMetricLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                  {t.infectionSignalLabel || 'Infection'}
                </Text>
                <Text style={[styles.dnaMetricVal, { color: infectionRisk > 40 ? '#DC2626' : infectionRisk > 20 ? '#B45309' : '#047857' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                  {latest ? `${infectionRisk}%` : '—'}
                </Text>
              </View>
              <View style={styles.dnaMetricDivider} />
              <View style={styles.dnaMetric}>
                <Text style={styles.dnaMetricLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                  {t.skinStatusLabel || 'Skin Status'}
                </Text>
                <Text style={[styles.dnaMetricVal, { color: isWoundDetected ? '#DC2626' : '#047857' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                  {latest ? (isWoundDetected ? (t.ulcerFlaggedLabel || 'Ulcer Flag') : (t.intactSkinLabel || 'Intact')) : 'Pending'}
                </Text>
              </View>
            </View>
          </LinearGradient>
        </FluidPressable>

        {/* PILLAR 2 — CLINICAL RISK ENGINE */}
        <View style={[styles.riskEngineCard, { borderColor: riskBorder }]}>
          <View style={styles.riskEngineHeader}>
            <View style={[styles.riskEngineTitleBadge, { backgroundColor: riskBg, borderColor: riskBorder }]}>
              <Ionicons
                name={category === 'LOW_CONCERN' ? 'checkmark-circle' : category === 'ATTENTION_RECOMMENDED' ? 'alert-circle' : 'warning'}
                size={13}
                color={riskColor}
              />
              <Text style={[styles.riskEngineTitleText, { color: riskColor }]}>{(t.riskLevelTitle || 'RISK LEVEL').toUpperCase()}</Text>
            </View>
            <Text style={styles.riskEngineProtocol}>SINBAD (0–6)</Text>
          </View>

          <View style={styles.riskScoreRow}>
            <View>
              <Text style={[styles.riskBigScore, { color: riskColor }]}>{sinbadScore !== null ? sinbadScore : '—'}</Text>
              <Text style={styles.riskBigScoreSub}>{sinbadScore !== null ? (t.outOfSixPoints || 'out of 6 points') : (t.noScanRecorded || 'No scan recorded')}</Text>
            </View>
            <View style={{ flex: 1, paddingLeft: 16 }}>
              <Text style={[styles.riskUrgencyLabel, { color: riskColor }]}>
                {riskLabel}
              </Text>
              <Text style={styles.riskUrgencyDesc}>
                {!latest
                  ? 'No screening on file yet. Take a quick foot photo to check your foot health.'
                  : (sinbadScore ?? 0) <= 1
                    ? (t.keepRoutine || 'Routine surveillance. Continue daily foot care protocol.')
                    : (sinbadScore ?? 0) <= 3
                      ? (t.moderateRiskDesc || 'Elevated markers detected. Physician monitoring advised.')
                      : (t.urgentRiskDesc || 'Urgent clinical review required. Escalate immediately.')}
              </Text>
            </View>
          </View>

          {/* SINBAD Pillar Breakdown — Mapped to Actual Clinical Factor Sub-Scores */}
          <View style={styles.sinbadPillarBlock}>
            {(() => {
              const hasBreakdown = sinbadBreakdown && typeof sinbadBreakdown.siteScore === 'number';
              const pillarDefs = [
                {
                  letter: 'S',
                  label: 'Site',
                  active: hasBreakdown ? Boolean(sinbadBreakdown?.siteScore) : (sinbadScore !== null && 0 < sinbadScore),
                  color: '#10B981',
                },
                {
                  letter: 'I',
                  label: 'Isch.',
                  active: hasBreakdown ? Boolean(sinbadBreakdown?.ischemiaScore) : (sinbadScore !== null && 1 < sinbadScore),
                  color: '#EF4444',
                },
                {
                  letter: 'N',
                  label: 'Neuro.',
                  active: hasBreakdown ? Boolean(sinbadBreakdown?.neuropathyScore) : (sinbadScore !== null && 2 < sinbadScore),
                  color: '#10B981',
                },
                {
                  letter: 'B',
                  label: 'Infect.',
                  active: hasBreakdown ? Boolean(sinbadBreakdown?.infectionScore) : (sinbadScore !== null && 3 < sinbadScore),
                  color: '#EF4444',
                },
                {
                  letter: 'A',
                  label: 'Area',
                  active: hasBreakdown ? Boolean(sinbadBreakdown?.areaScore) : (sinbadScore !== null && 4 < sinbadScore),
                  color: '#F59E0B',
                },
                {
                  letter: 'D',
                  label: 'Depth',
                  active: hasBreakdown ? Boolean(sinbadBreakdown?.depthScore) : (sinbadScore !== null && 5 < sinbadScore),
                  color: '#EF4444',
                },
              ];

              return pillarDefs.map((p) => (
                <View key={p.letter} style={styles.sinbadPillar}>
                  <View
                    style={[
                      styles.sinbadPillarBar,
                      {
                        backgroundColor: p.active ? p.color : '#EEF4F5',
                      },
                    ]}
                  >
                    <Text style={[styles.sinbadPillarLetter, { color: p.active ? Colors.white : '#64748B' }]}>
                      {p.letter}
                    </Text>
                  </View>
                  <Text
                    style={[styles.sinbadPillarSubLabel, { color: p.active ? p.color : '#64748B' }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    {p.label}
                  </Text>
                </View>
              ));
            })()}
          </View>

          <View style={styles.riskProgressTrack}>
            <View style={[styles.riskProgressFill, { width: `${sinbadScore !== null ? (Math.max(0, Math.min(6, sinbadScore)) / 6) * 100 : 0}%` as any, backgroundColor: riskColor }]} />
          </View>
          <View style={styles.riskProgressLabels}>
            <Text style={styles.riskProgressLabelText}>{t.lowRisk || 'Low Risk'}</Text>
            <Text style={styles.riskProgressLabelText}>{t.highRisk || 'High Risk'}</Text>
          </View>
        </View>

        {/* Doctor Clinical Assessment & Prescriptions (when verified review exists) */}
        {doctorReview?.hasReview && (
          <LinearGradient
            colors={['#FFFFFF', '#F0FDFA']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.doctorReviewCard}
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

            {doctorReview.prescriptions && doctorReview.prescriptions.length > 0 && (
              <View style={styles.doctorSection}>
                <View style={styles.doctorSectionLabelRow}>
                  <Ionicons name="medkit-outline" size={13} color={Colors.primaryTeal} />
                  <Text style={styles.doctorSectionLabel}>
                    {t.prescribedMedications || 'Prescribed Regimen & Dressings'}
                  </Text>
                </View>
                <View style={styles.medsChipsRow}>
                  {doctorReview.prescriptions.map((med, idx) => (
                    <View key={idx} style={styles.medChip}>
                      <Ionicons name="bandage-outline" size={12} color={Colors.primaryTeal} />
                      <Text style={styles.medChipText}>{med}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {doctorReview.precautions && doctorReview.precautions.length > 0 && (
              <View style={styles.doctorSection}>
                <View style={styles.doctorSectionLabelRow}>
                  <Ionicons name="checkmark-done-circle-outline" size={13} color={Colors.primaryTeal} />
                  <Text style={styles.doctorSectionLabel}>
                    {t.carePrecautions || 'Clinical Precautions & Care Plan'}
                  </Text>
                </View>
                {doctorReview.precautions.map((prec, idx) => (
                  <View key={idx} style={styles.precRow}>
                    <Ionicons name="checkmark-circle" size={13} color={Colors.primaryTeal} style={{ marginTop: 2 }} />
                    <Text style={styles.precText}>{prec}</Text>
                  </View>
                ))}
              </View>
            )}

            {!!doctorReview.followUpDate && (
              <View style={styles.doctorFollowUpBox}>
                <Ionicons name="calendar-outline" size={15} color={Colors.primaryTeal} />
                <Text style={styles.doctorFollowUpText}>
                  {t.nextConsultation || 'Next Follow-up Consultation'}: <Text style={{ fontWeight: '800' }}>{doctorReview.followUpDate}</Text>
                </Text>
              </View>
            )}
          </LinearGradient>
        )}

        {/* Clinical Triage & Specialist Queue Status (When awaiting physician review) */}
        {!doctorReview?.hasReview && latest && (
          <LinearGradient
            colors={['#FFFFFF', '#F8FAFC']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.triageQueueCard}
          >
            <View style={styles.triageQueueHeader}>
              <View style={styles.triageQueuePulseWrap}>
                <View style={styles.triageQueuePulseDot} />
                <Text style={styles.triageQueueBadgeText}>{t.inClinicQueue || 'IN CLINIC REVIEW QUEUE'}</Text>
              </View>
              <Text style={styles.triageQueueReportId}>
                #{latest.reportNumber || (latest.id ? String(latest.id).slice(0, 8).toUpperCase() : 'SCAN')}
              </Text>
            </View>

            <Text style={styles.triageQueueTitle}>{t.awaitingDoctorTitle || 'Awaiting Doctor Review'}</Text>
            <Text style={styles.triageQueueDesc}>
              {t.awaitingDoctorDesc || 'Your foot photo and symptom check have been sent to your clinic. A doctor will review your report and share your care plan.'}
            </Text>

            <View style={styles.queueTimelineRow}>
              <View style={styles.queueStep}>
                <View style={[styles.queueStepCircle, styles.queueStepComplete]}>
                  <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                </View>
                <Text style={styles.queueStepLabel}>AI Triage</Text>
              </View>
              <View style={[styles.queueStepLine, styles.queueStepLineActive]} />
              <View style={styles.queueStep}>
                <View style={[styles.queueStepCircle, styles.queueStepActive]}>
                  <Ionicons name="hourglass-outline" size={12} color={Colors.primaryTeal} />
                </View>
                <Text style={[styles.queueStepLabel, { color: Colors.primaryTeal, fontWeight: '800' }]}>Doctor Review</Text>
              </View>
              <View style={styles.queueStepLine} />
              <View style={styles.queueStep}>
                <View style={[styles.queueStepCircle, styles.queueStepPending]}>
                  <Ionicons name="document-text-outline" size={12} color="#94A3B8" />
                </View>
                <Text style={styles.queueStepLabel}>Prescription</Text>
              </View>
            </View>

            <FluidPressable
              haptic
              style={styles.queueConsultBtn}
              onPress={() =>
                rootNavigation?.navigate(ROUTES.APPOINTMENT, {
                  isPriority: true,
                  patientIdentifier: latest?.patientIdentifier || '',
                })
              }
            >
              <Ionicons name="calendar-outline" size={15} color={Colors.primaryTeal} />
              <Text style={styles.queueConsultBtnText}>{t.priorityConsultation || 'Request Priority Consultation'}</Text>
              <Ionicons name="chevron-forward" size={14} color={Colors.primaryTeal} />
            </FluidPressable>
          </LinearGradient>
        )}

        {/* Main Screening Banner */}
        <FluidPressable
          haptic
          style={styles.scanBanner}
          onPress={() => navigation.navigate(ROUTES.SCAN, { screen: ROUTES.SCANNER_INSTRUCTIONS })}
        >
          <View style={styles.scanBannerTop}>
            <View style={styles.scanIcon}>
              <Ionicons name="camera" size={24} color={Colors.primaryTeal} />
            </View>
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={styles.scanTitle}>{t.checkFeet}</Text>
              <Text style={styles.scanSub}>{t.scanSubtitle}</Text>
            </View>
          </View>
          <View style={styles.startButton}>
            <Ionicons name="camera" size={17} color={Colors.accentMint} />
            <Text style={styles.startText} numberOfLines={1}>{t.startFootScan}</Text>
            <Ionicons name="chevron-forward" size={16} color={Colors.accentMint} />
          </View>
        </FluidPressable>

        {/* Horizontal Quick Actions Carousel */}
        <View style={styles.quickSectionHeader}>
          <Text style={[styles.sectionTitle, { marginTop: 0, marginBottom: 0 }]}>{t.quickActions}</Text>
          <Text style={styles.quickSwipeHint}>{t.swipeForShortcuts || 'Swipe →'}</Text>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          contentContainerStyle={styles.quickScrollContainer}
          style={styles.quickScrollView}
        >
          {[
            { id: '1', icon: 'calendar-outline', title: 'Book Clinic Visit', desc: 'Schedule a checkup', target: 'doctor', bg: '#EDF7F6', iconColor: Colors.primaryTeal },
            { id: '2', icon: 'document-text-outline', title: 'My Reports & Trends', desc: 'Past scans & PDFs', target: 'reports', bg: '#FFFFFF', iconColor: Colors.primaryTeal },
            { id: '3', icon: 'book-outline', title: 'Daily Foot Care', desc: 'Simple daily habits', target: 'guide', bg: '#FFFBEB', iconColor: '#B45309' },
            { id: '4', icon: 'warning-outline', title: 'Emergency Red Flags', desc: 'When to get urgent care', target: 'emergency', bg: '#FFF1F2', iconColor: '#DC2626' },
            { id: '5', icon: 'compass-outline', title: 'Where to Find Things', desc: 'Quick app guide', target: 'finder', bg: '#F0F9FF', iconColor: '#0369A1' },
          ].map((item) => (
            <FluidPressable
              key={item.id}
              haptic
              style={[
                styles.quickCardHorizontal,
                { width: Math.min(220, winWidth * 0.58), backgroundColor: item.bg },
              ]}
              onPress={() => {
                if (item.target === 'reports') navigation.navigate(ROUTES.HISTORY);
                else if (item.target === 'guide') navigation.navigate(ROUTES.GUIDE);
                else if (item.target === 'doctor') rootNavigation?.navigate(ROUTES.APPOINTMENT);
                else if (item.target === 'emergency') setShowEmergencyModal(true);
                else if (item.target === 'finder') setShowAppFinder(true);
              }}
            >
              <View style={styles.quickIconCircle}>
                <Ionicons name={item.icon as any} size={19} color={item.iconColor} />
              </View>
              <View style={styles.quickCardBody}>
                <Text style={styles.quickCardTitle} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={styles.quickCardDesc} numberOfLines={1}>
                  {item.desc}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={14} color={Colors.textMuted} />
            </FluidPressable>
          ))}
        </ScrollView>

        {/* Interactive Symptoms Ingress Section */}
        <View style={styles.sectionHeadRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.sectionTitle}>{t.symptoms}</Text>
            <Text style={styles.symptomsQuestion}>{t.selectSymptomsSubtitle || t.symptomsQuestion}</Text>
          </View>
          <FluidPressable
            haptic
            style={styles.infoBubble}
            onPress={() => setShowSymptomInfo(true)}
            accessibilityRole="button"
            accessibilityLabel="How symptom checklist works"
          >
            <Ionicons name="information-circle-outline" size={22} color={Colors.primaryTeal} />
          </FluidPressable>
        </View>

        {selectedCount > 0 && (
          <View style={styles.activeSymptomBanner}>
            <Ionicons name="pulse" size={16} color={Colors.primaryTeal} />
            <View style={{ flex: 1 }}>
              <Text style={styles.activeSymptomText}>
                {selectedCount} {t.symptoms} selected • Pre-fills intake checklist (+{
                  ([symptomFlags.redness, symptomFlags.warmth, symptomFlags.swelling].filter(Boolean).length >= 2 ? 1 : 0) +
                  (symptomFlags.numbness || symptomFlags.tingling ? 1 : 0)
                } SINBAD pt{( ([symptomFlags.redness, symptomFlags.warmth, symptomFlags.swelling].filter(Boolean).length >= 2 ? 1 : 0) + (symptomFlags.numbness || symptomFlags.tingling ? 1 : 0) ) === 1 ? '' : 's'})
              </Text>
            </View>
          </View>
        )}

        <View style={styles.symptomsBox}>
          {symptomItems.map((item, i) => {
            const isSelected = !!symptomFlags[item.key];
            return (
              <FluidPressable
                key={item.key}
                haptic
                scaleTo={0.985}
                style={[
                  styles.symptomRow,
                  isSelected && styles.symptomRowSelected,
                  i === symptomItems.length - 1 && { borderBottomWidth: 0 }
                ]}
                onPress={() => toggleSymptomFlag(item.key)}
              >
                <View style={[styles.activeCheckbox, isSelected && styles.activeCheckboxSelected]}>
                  {isSelected ? (
                    <Ionicons name="checkmark" size={14} color={Colors.accentMint} />
                  ) : (
                    <View style={styles.checkboxInnerEmpty} />
                  )}
                </View>

                <View style={[styles.symptomIcon, isSelected && styles.symptomIconSelected]}>
                  <Ionicons
                    name={item.icon}
                    size={19}
                    color={isSelected ? Colors.primaryTeal : Colors.textSecondary}
                  />
                </View>

                <View style={styles.symptomContent}>
                  <View style={styles.symptomTitleRow}>
                    <Text
                      style={[styles.symptomTitle, isSelected && styles.symptomTitleSelected]}
                      numberOfLines={2}
                    >
                      {t[item.key]}
                    </Text>
                    <View style={[styles.symptomSinbadTag, isSelected && styles.symptomSinbadTagSelected]}>
                      <Text style={[styles.symptomSinbadTagText, isSelected && styles.symptomSinbadTagTextSelected]}>
                        {item.sinbadImpact}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.symptomDesc}>
                    {SYMPTOM_DESC[item.key] || ''}
                  </Text>
                </View>
              </FluidPressable>
            );
          })}
        </View>

        {selectedCount > 0 && (
          <FluidPressable
            haptic
            style={styles.triageActionBtn}
            onPress={() => navigation.navigate(ROUTES.SCAN, { screen: ROUTES.SCANNER_INSTRUCTIONS })}
          >
            <Ionicons name="camera" size={20} color={Colors.accentMint} />
            <Text style={styles.triageActionBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
              Start AI Triage with {selectedCount} Symptom{selectedCount > 1 ? 's' : ''}
            </Text>
            <Ionicons name="arrow-forward" size={18} color={Colors.accentMint} />
          </FluidPressable>
        )}
      </ScrollView>

      <TutorialOverlay visible={showTutorial} onClose={() => setShowTutorial(false)} />

      {/* Dynamic Notification Sheet Modal */}
      <FluidModal
        visible={showNotifications}
        onClose={() => setShowNotifications(false)}
        variant="sheet"
      >
        <FluidModalHeader
          title={t.notificationsAlerts || 'Notifications & Alerts'}
          subtitle="Live clinic directives & screening updates"
          icon="notifications"
          onClose={() => setShowNotifications(false)}
        />
        <View style={[styles.modalBodyWrap, { paddingBottom: Math.max(insets.bottom + 14, 22) }]}>
          {alertsRead ? (
            <View style={{ alignItems: 'center', paddingVertical: 28 }}>
              <Ionicons name="checkmark-circle-outline" size={48} color={Colors.success} />
              <Text style={{ fontSize: 16, fontWeight: '800', color: Colors.primaryDark, marginTop: 12, textAlign: 'center' }}>
                {t.allCaughtUp || 'You are all caught up! No unread alerts.'}
              </Text>
              <Text style={{ fontSize: 12, color: Colors.textSecondary, marginTop: 4, textAlign: 'center' }}>
                All screening notices and care reminders have been reviewed.
              </Text>
              <FluidPressable
                haptic
                containerStyle={{ width: '100%', marginTop: 20 }}
                style={styles.dismissBtn}
                onPress={() => setAlertsRead(false)}
              >
                <Text style={styles.dismissBtnText}>View Past Alerts</Text>
              </FluidPressable>
            </View>
          ) : (
            <>
              <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: winHeight * 0.55 }} contentContainerStyle={styles.notificationsList}>
                {doctorReview?.hasReview && (
                  <FluidPressable
                    haptic
                    style={[
                      styles.notificationCard,
                      {
                        borderColor: 'rgba(18, 70, 78, 0.22)',
                        backgroundColor: '#EDF7F6',
                      },
                    ]}
                    onPress={() => {
                      setShowNotifications(false);
                      navigation.navigate(ROUTES.HISTORY);
                    }}
                  >
                    <View style={[styles.notifIcon, { backgroundColor: '#FFFFFF' }]}>
                      <Ionicons name="shield-checkmark" size={20} color={Colors.primaryTeal} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.notifTitle}>
                        Doctor Review Ready · {doctorReview.physicianName || 'Attending Physician'}
                      </Text>
                      <Text style={styles.notifBody}>
                        {doctorReview.doctorNotes || 'Your physician reviewed your screening report and added care directives.'}
                      </Text>
                      <Text style={styles.notifTime}>
                        {(() => {
                          const dt = doctorReview.verifiedAt ? new Date(doctorReview.verifiedAt) : null;
                          return dt && !Number.isNaN(dt.getTime()) ? `${dt.toLocaleDateString()} · Tap to view report` : 'Verified · Tap to view report';
                        })()}
                      </Text>
                    </View>
                  </FluidPressable>
                )}
                {referrals.map((ref) => {
                  const isStat = String(ref.priority || '').toLowerCase() === 'stat';
                  return (
                    <FluidPressable
                      key={ref.referralCode}
                      haptic
                      style={[
                        styles.notificationCard,
                        {
                          borderColor: isStat ? '#FECACA' : '#FDE68A',
                          backgroundColor: isStat ? '#FEF2F2' : '#FFFBEB',
                        },
                      ]}
                      onPress={() => {
                        setShowNotifications(false);
                        rootNavigation?.navigate(ROUTES.APPOINTMENT, {
                          isPriority: true,
                          patientIdentifier: latest?.patientIdentifier || ref.patientId,
                          referralCode: ref.referralCode,
                        });
                      }}
                    >
                      <View style={[styles.notifIcon, { backgroundColor: isStat ? '#FEE2E2' : '#FEF3C7' }]}>
                        <Ionicons name="medkit-outline" size={20} color={isStat ? '#DC2626' : '#D97706'} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.notifTitle}>
                          Vascular Directive ({String(ref.priority || 'EXPEDITED').toUpperCase()}) · {ref.referralCode}
                        </Text>
                        <Text style={styles.notifBody}>
                          {ref.physicianName} referred you to {ref.departmentLabel}. {ref.clinicalNotes}
                        </Text>
                        <Text style={styles.notifTime}>
                          {(() => {
                            const dt = new Date(ref.createdAt);
                            return Number.isNaN(dt.getTime()) ? 'Recent' : dt.toLocaleString();
                          })()} · Tap to request priority consult
                        </Text>
                      </View>
                    </FluidPressable>
                  );
                })}

                <FluidPressable
                  haptic
                  style={styles.notificationCard}
                  onPress={() => {
                    setShowNotifications(false);
                    if (latest) {
                      navigation.navigate(ROUTES.HISTORY);
                    } else {
                      navigation.navigate(ROUTES.SCAN, { screen: ROUTES.SCANNER_INSTRUCTIONS });
                    }
                  }}
                >
                  <View
                    style={[
                      styles.notifIcon,
                      {
                        backgroundColor:
                          category === 'LOW_CONCERN'
                            ? '#ECFDF5'
                            : category === 'ATTENTION_RECOMMENDED'
                              ? '#FFFBEB'
                              : '#FFF1F2',
                      },
                    ]}
                  >
                    <Ionicons
                      name={
                        category === 'LOW_CONCERN'
                          ? 'shield-checkmark-outline'
                          : category === 'ATTENTION_RECOMMENDED'
                            ? 'alert-circle-outline'
                            : 'warning-outline'
                      }
                      size={20}
                      color={riskColor}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.notifTitle}>
                      {latest
                        ? `${riskLabel} · SINBAD ${sinbadScore}/6`
                        : (t.checkFeet || 'Weekly Foot Screening Due')}
                    </Text>
                    <Text style={styles.notifBody}>
                      {latest
                        ? `${riskMessage} Assessment ID: ${latest.reportNumber || String(latest.id || 'SCAN').slice(0, 8)}. Tap to view report.`
                        : (t.scanSubtitle || 'Take a quick calibrated photo to screen for early micro-vascular changes.')}
                    </Text>
                    <Text style={styles.notifTime}>
                      {latest
                        ? (() => {
                            const dt = new Date(latest.timestamp);
                            return Number.isNaN(dt.getTime()) ? 'Recent' : dt.toLocaleDateString();
                          })()
                        : 'Today · Routine screening'}
                    </Text>
                  </View>
                </FluidPressable>

                <FluidPressable
                  haptic
                  style={styles.notificationCard}
                  onPress={() => {
                    setShowNotifications(false);
                    navigation.navigate(ROUTES.GUIDE);
                  }}
                >
                  <View style={[styles.notifIcon, { backgroundColor: '#FFFBEB' }]}>
                    <Ionicons name="bulb-outline" size={20} color="#D97706" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.notifTitle}>{t.footCareReminder || 'Daily Foot Care Habit'}</Text>
                    <Text style={styles.notifBody}>
                      Always inspect between toes with a mirror. Apply moisturizing cream to dry soles, avoiding between toes.
                    </Text>
                    <Text style={styles.notifTime}>Daily protocol · Tap to read guide</Text>
                  </View>
                </FluidPressable>

                <FluidPressable
                  haptic
                  style={styles.notificationCard}
                  onPress={() => {
                    setShowNotifications(false);
                    rootNavigation?.navigate(ROUTES.APPOINTMENT);
                  }}
                >
                  <View style={[styles.notifIcon, { backgroundColor: lastAppointment ? '#ECFDF5' : '#EDF7F6' }]}>
                    <Ionicons
                      name={lastAppointment ? 'checkmark-circle-outline' : 'calendar-outline'}
                      size={20}
                      color={lastAppointment ? Colors.success : Colors.primaryTeal}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.notifTitle}>
                      {lastAppointment
                        ? `Scheduled: ${lastAppointment.reason}`
                        : (t.bookAppointment || 'Book Clinic Review')}
                    </Text>
                    <Text style={styles.notifBody}>
                      {lastAppointment
                        ? `Visit date: ${lastAppointment.date}. Notes: "${lastAppointment.notes || 'Screening follow-up'}". Tap to review or reschedule.`
                        : 'Need clinical follow-up? Directly schedule an in-person or triage consultation with your physician.'}
                    </Text>
                    <Text style={styles.notifTime}>
                      {lastAppointment
                        ? `${lastAppointment.status || 'Active'}${lastAppointment.preferredTime ? ` · ${lastAppointment.preferredTime}` : ''} · ${(() => {
                            const dt = new Date(lastAppointment.timestamp);
                            return Number.isNaN(dt.getTime()) ? 'Recent' : dt.toLocaleDateString();
                          })()}`
                        : 'Clinic hand-off queue'}
                    </Text>
                  </View>
                </FluidPressable>

                <FluidPressable
                  haptic
                  style={[styles.notificationCard, { backgroundColor: '#F0F9FF', borderColor: '#BAE6FD' }]}
                  onPress={() => {
                    setShowNotifications(false);
                    setShowAppFinder(true);
                  }}
                >
                  <View style={[styles.notifIcon, { backgroundColor: '#E0F2FE' }]}>
                    <Ionicons name="compass-outline" size={20} color="#0369A1" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.notifTitle}>Where to Find Things</Text>
                    <Text style={styles.notifBody}>
                      Not sure where your PDFs, doctor notes, appointments, or profile live? Open the quick app map.
                    </Text>
                    <Text style={styles.notifTime}>App guide · Tap to open</Text>
                  </View>
                </FluidPressable>

                {pendingSync.total > 0 && (
                  <FluidPressable
                    haptic
                    style={styles.notificationCard}
                    onPress={() => {
                      setShowNotifications(false);
                      handleManualSyncPending();
                    }}
                  >
                    <View style={[styles.notifIcon, { backgroundColor: '#FEF3C7' }]}>
                      <Ionicons name="cloud-upload-outline" size={20} color="#D97706" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.notifTitle}>
                        {pendingSync.total} Queued Item{pendingSync.total === 1 ? '' : 's'} Pending Sync
                      </Text>
                      <Text style={styles.notifBody}>
                        Stored safely on this device and waiting to upload to your clinic when online. Tap to sync now.
                      </Text>
                      <Text style={styles.notifTime}>Waiting for connection</Text>
                    </View>
                  </FluidPressable>
                )}
              </ScrollView>

              <FluidPressable
                haptic
                style={styles.dismissBtn}
                onPress={() => setAlertsRead(true)}
              >
                <Text style={styles.dismissBtnText}>{t.markAllRead || 'Mark All as Read'}</Text>
              </FluidPressable>
            </>
          )}
        </View>
      </FluidModal>

      {/* Emergency Red Flags Modal */}
      <FluidModal
        visible={showEmergencyModal}
        onClose={() => setShowEmergencyModal(false)}
        variant="sheet"
      >
        <FluidModalHeader
          title="Emergency Red Flags"
          subtitle="Know when to seek urgent medical care"
          icon="warning"
          onClose={() => setShowEmergencyModal(false)}
        />
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.modalBodyWrap, { paddingBottom: Math.max(insets.bottom + 18, 26) }]}
        >
          <View style={styles.emergencyBannerBox}>
            <Ionicons name="alert-circle" size={20} color="#DC2626" />
            <Text style={styles.emergencyBannerText}>
              If you notice any of these warning signs, do not wait for a routine checkup. Contact your doctor or go to the nearest emergency room right away.
            </Text>
          </View>

          {[
            { icon: 'flame-outline', title: 'Spreading Redness, Heat or Swelling', desc: 'Red or dark discoloration expanding around a sore, or a foot that feels hot to touch.' },
            { icon: 'water-outline', title: 'Pus, Foul Odor or Fluid Drainage', desc: 'Cloudy, yellow, or foul-smelling discharge soaking your socks or bandage.' },
            { icon: 'thermometer-outline', title: 'Fever, Chills or Feeling Unwell', desc: 'Body temperature changes, shivering, or sudden weakness alongside a foot sore.' },
            { icon: 'moon-outline', title: 'Dark Purple, Blue or Black Skin', desc: 'Sudden color changes on toes or heel can signal reduced blood flow — seek emergency care immediately.' },
          ].map((flag, idx) => (
            <View key={idx} style={styles.emergencyItem}>
              <View style={styles.emergencyItemIcon}>
                <Ionicons name={flag.icon as any} size={18} color="#DC2626" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.emergencyItemTitle}>{flag.title}</Text>
                <Text style={styles.emergencyItemDesc}>{flag.desc}</Text>
              </View>
            </View>
          ))}

          <FluidPressable
            haptic
            style={[styles.dismissBtn, { backgroundColor: '#DC2626', marginTop: 12 }]}
            onPress={() => {
              setShowEmergencyModal(false);
              rootNavigation?.navigate(ROUTES.APPOINTMENT, {
                isPriority: true,
                patientIdentifier: latest?.patientIdentifier || '',
              });
            }}
          >
            <Text style={styles.dismissBtnText}>Request Priority Consultation</Text>
          </FluidPressable>

          <FluidPressable
            haptic
            style={styles.modalSecondaryBtn}
            onPress={() => {
              setShowEmergencyModal(false);
              navigation.navigate(ROUTES.GUIDE);
            }}
          >
            <Text style={styles.modalSecondaryBtnText}>Open Full Care Guide</Text>
          </FluidPressable>
        </ScrollView>
      </FluidModal>

      {/* Where to Find Things — App Map & Quick Finder Modal */}
      <FluidModal
        visible={showAppFinder}
        onClose={() => setShowAppFinder(false)}
        variant="sheet"
      >
        <FluidModalHeader
          title="Where to Find Things"
          subtitle="Jump straight to any feature in Heal6"
          icon="compass"
          onClose={() => setShowAppFinder(false)}
        />
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.modalBodyWrap, { paddingBottom: Math.max(insets.bottom + 18, 26) }]}
        >
          {[
            { icon: 'camera-outline', bg: '#EDF7F6', color: Colors.primaryTeal, title: 'Take a Foot Scan', desc: 'Tap the Scan tab at the bottom or "Check Your Feet" on Home.', action: () => navigation.navigate(ROUTES.SCAN, { screen: ROUTES.SCANNER_INSTRUCTIONS }) },
            { icon: 'document-text-outline', bg: '#ECFDF5', color: '#059669', title: 'Reports, PDFs & Healing Trends', desc: 'Find every past scan, doctor review, official PDF, and progress chart in Reports.', action: () => navigation.navigate(ROUTES.HISTORY) },
            { icon: 'calendar-outline', bg: '#FFFBEB', color: '#B45309', title: 'Clinic Appointments & Directives', desc: 'Request routine or priority visits and check active referral alerts here.', action: () => rootNavigation?.navigate(ROUTES.APPOINTMENT) },
            { icon: 'book-outline', bg: '#F3E8FF', color: '#7C3AED', title: 'Daily Care Guide', desc: 'Step-by-step washing, daily checks, safe socks, and photo tips in Guide.', action: () => navigation.navigate(ROUTES.GUIDE) },
            { icon: 'person-outline', bg: '#F0F9FF', color: '#0369A1', title: 'Profile, Language & Account', desc: 'Update name, date of birth, diabetes info, language, or delete account in Profile.', action: () => navigation.navigate(ROUTES.PROFILE) },
          ].map((entry, idx) => (
            <FluidPressable
              key={idx}
              haptic
              style={styles.finderRow}
              onPress={() => {
                setShowAppFinder(false);
                entry.action();
              }}
            >
              <View style={[styles.finderIcon, { backgroundColor: entry.bg }]}>
                <Ionicons name={entry.icon as any} size={19} color={entry.color} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.finderTitle}>{entry.title}</Text>
                <Text style={styles.finderDesc}>{entry.desc}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
            </FluidPressable>
          ))}

          <FluidPressable
            haptic
            style={styles.modalSecondaryBtn}
            onPress={() => {
              setShowAppFinder(false);
              setShowTutorial(true);
            }}
          >
            <Ionicons name="play-circle-outline" size={17} color={Colors.primaryDark} />
            <Text style={styles.modalSecondaryBtnText}>Replay Quick Tour</Text>
          </FluidPressable>
        </ScrollView>
      </FluidModal>

      {/* Symptom Triage Info Modal */}
      <FluidModal
        visible={showSymptomInfo}
        onClose={() => setShowSymptomInfo(false)}
        variant="center"
      >
        <FluidModalHeader
          title="How Symptoms Help Triage"
          subtitle="Shared with your reviewing doctor"
          icon="information-circle"
          onClose={() => setShowSymptomInfo(false)}
        />
        <View style={styles.modalBodyWrap}>
          <Text style={styles.infoModalBody}>
            Checking 2 or more infection signs (redness, swelling, warmth) flags possible bacterial infection (+1 SINBAD point). Numbness or tingling flags nerve loss (+1 point). Ulcer and pain notes are sent straight to your clinician as helpful visit context.
          </Text>
          <FluidPressable
            haptic
            style={[styles.dismissBtn, { marginTop: 16 }]}
            onPress={() => setShowSymptomInfo(false)}
          >
            <Text style={styles.dismissBtnText}>Got It</Text>
          </FluidPressable>
        </View>
      </FluidModal>
      </View>
    </AmbientCanvas>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16, paddingBottom: 112 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 16 },
  brand: { color: Colors.primaryTeal, fontWeight: '800', fontSize: 17 },
  greeting: { color: Colors.primaryDark, fontWeight: '800', fontSize: 23, lineHeight: 28, marginTop: 8, letterSpacing: -0.4, ...FluidTypography.base },
  subtitle: { color: Colors.textSecondary, fontSize: 13, lineHeight: 18, marginTop: 2 },
  topIcons: { flexDirection: 'row', flexShrink: 0, paddingTop: 2 },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: FluidColors.cardSurfaceStrong,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    ...FluidShadows.card,
  },
  redDot: {
    position: 'absolute',
    right: 10,
    top: 7,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.accentCoral,
  },
  dnaCardShadow: {
    marginBottom: 14,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    ...FluidShadows.card,
  },
  dnaCard: {
    borderRadius: 24,
    padding: 18,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.12)',
    overflow: 'hidden',
  },
  dnaCardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 16 },
  dnaHeaderLeft: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dnaIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 11,
    backgroundColor: '#EDF7F6',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    flexShrink: 0,
  },
  dnaCategory: { fontSize: 11, fontWeight: '800', color: '#0F3D44', letterSpacing: 0.6, ...FluidTypography.base },
  dnaScanDate: { fontSize: 11.5, fontWeight: '600', color: '#475569', marginTop: 2 },
  dnaStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  dnaStatusDot: { width: 6, height: 6, borderRadius: 3 },
  dnaStatusText: { fontSize: 11, fontWeight: '800', ...FluidTypography.base },
  dnaMainRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  dnaRingWrap: { alignItems: 'center', gap: 6, flexShrink: 0 },
  dnaRingOuter: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    elevation: 0,
  },
  dnaRingInner: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1.5,
    borderColor: '#E2EFED',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  dnaScoreVal: { fontSize: 26, fontWeight: '800', lineHeight: 32, ...FluidTypography.tabularNums },
  dnaScoreUnit: { fontSize: 10.5, color: '#475569', fontWeight: '700', ...FluidTypography.base },
  dnaRingLabel: { fontSize: 11, fontWeight: '700', color: '#475569', letterSpacing: 0.2, ...FluidTypography.base },
  dnaTissueWrap: { flex: 1, minWidth: 0, gap: 7 },
  dnaTissueTitle: { fontSize: 10.5, fontWeight: '800', color: '#475569', letterSpacing: 0.6, marginBottom: 2, ...FluidTypography.base },
  tissueRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tissueRowLabel: { width: 72, fontSize: 11.5, fontWeight: '700', color: '#0F3D44', ...FluidTypography.base },
  tissueTrack: { flex: 1, minWidth: 28, height: 6, backgroundColor: '#E5F0EF', borderRadius: 3, overflow: 'hidden' },
  tissueFill: { height: 6, borderRadius: 3 },
  tissueRowVal: { minWidth: 36, fontSize: 11.5, fontWeight: '800', textAlign: 'right', ...FluidTypography.tabularNums },
  dnaBottomRow: {
    flexDirection: 'row',
    backgroundColor: '#F4FAF9',
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 4,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
  },
  dnaMetric: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 4 },
  dnaMetricDivider: { width: 1, backgroundColor: 'rgba(18, 70, 78, 0.10)' },
  dnaMetricLabel: { fontSize: 10.5, fontWeight: '700', color: '#475569', letterSpacing: 0.2, marginBottom: 3, textAlign: 'center', ...FluidTypography.base },
  dnaMetricVal: { fontSize: 13, fontWeight: '800', textAlign: 'center', ...FluidTypography.tabularNums },
  riskEngineCard: {
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: 24,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1.5,
    ...FluidShadows.card,
  },
  riskEngineHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  riskEngineTitleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  riskEngineTitleText: { fontSize: 11.5, fontWeight: '900', letterSpacing: 0.6 },
  riskEngineProtocol: { fontSize: 11.5, fontWeight: '700', color: Colors.textSecondary },
  riskScoreRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  riskBigScore: { fontSize: 52, fontWeight: '800', lineHeight: 58, ...FluidTypography.tabularNums },
  riskBigScoreSub: { fontSize: 11.5, color: Colors.textSecondary, fontWeight: '700', marginTop: 2 },
  riskUrgencyLabel: { fontSize: 16, fontWeight: '800', marginBottom: 4, ...FluidTypography.base },
  riskUrgencyDesc: { fontSize: 13, color: Colors.textSecondary, lineHeight: 19, fontWeight: '500' },
  sinbadPillarBlock: { flexDirection: 'row', gap: 6, marginBottom: 14 },
  sinbadPillar: { flex: 1, minWidth: 0, alignItems: 'center', gap: 5 },
  sinbadPillarBar: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sinbadPillarLetter: { fontSize: 15, fontWeight: '800', ...FluidTypography.base },
  sinbadPillarSubLabel: { fontSize: 10, fontWeight: '700', textAlign: 'center', letterSpacing: -0.1, ...FluidTypography.base },
  riskProgressTrack: {
    height: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 5,
  },
  riskProgressFill: { height: 6, borderRadius: 3 },
  riskProgressLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  riskProgressLabelText: { fontSize: 11.5, fontWeight: '700', color: Colors.textSecondary },
  scanBanner: {
    flexDirection: 'column',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 18,
    marginTop: 14,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    ...FluidShadows.card,
  },
  scanBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  scanIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanTitle: { color: '#0F3D44', fontSize: 18.5, fontWeight: '800', letterSpacing: -0.3 },
  scanSub: { color: '#475569', fontSize: 12.5, marginTop: 2, lineHeight: 17 },
  startButton: {
    marginTop: 14,
    minHeight: 48,
    width: '100%',
    backgroundColor: Colors.primaryTeal,
    borderRadius: FluidRadii.buttonMd,
    paddingVertical: 12,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...FluidShadows.buttonPrimary,
  },
  startText: { color: Colors.white, fontSize: 14.5, fontWeight: '800' },
  sectionTitle: { color: Colors.textPrimary, fontSize: 17, fontWeight: '900', marginTop: 14, marginBottom: 8 },
  quickSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: 14,
    marginBottom: 8,
  },
  quickSwipeHint: {
    fontSize: 11,
    color: Colors.primaryTeal,
    fontWeight: '700',
  },
  quickScrollView: {
    marginHorizontal: -16,
  },
  quickScrollContainer: {
    paddingHorizontal: 16,
    paddingBottom: 6,
    gap: 10,
  },
  quickCardHorizontal: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 66,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.08)',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    gap: 10,
    ...FluidShadows.card,
  },
  quickIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  quickCardBody: {
    flex: 1,
  },
  quickCardTitle: {
    color: Colors.textPrimary,
    fontWeight: '800',
    fontSize: 13.5,
  },
  quickCardDesc: {
    color: Colors.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  activeCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    backgroundColor: Colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeCheckboxSelected: {
    backgroundColor: Colors.primaryTeal,
    borderColor: Colors.primaryTeal,
  },
  checkboxInnerEmpty: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'transparent',
  },
  symptomContent: {
    flex: 1,
    minWidth: 0,
    paddingRight: 2,
  },
  symptomTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  symptomTitle: {
    color: Colors.primaryDark,
    fontWeight: '800',
    fontSize: 13.5,
    flexShrink: 1,
    ...FluidTypography.base,
  },
  symptomTitleSelected: {
    color: Colors.primaryTeal,
  },
  symptomSinbadTag: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    flexShrink: 0,
    alignSelf: 'center',
  },
  symptomSinbadTagSelected: {
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.18)',
  },
  symptomSinbadTagText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: Colors.textMuted,
    letterSpacing: 0.2,
  },
  symptomSinbadTagTextSelected: {
    color: Colors.primaryDark,
  },
  sectionHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  symptomsQuestion: { color: Colors.textSecondary, fontSize: 12 },
  infoBubble: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeSymptomBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 14,
    marginTop: 8,
  },
  activeSymptomText: {
    color: Colors.primaryDark,
    fontSize: 12,
    fontWeight: '700',
    ...FluidTypography.tabularNums,
  },
  symptomsBox: {
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: 22,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    marginTop: 10,
    overflow: 'hidden',
    ...FluidShadows.card,
  },
  symptomRow: {
    minHeight: 64,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(18, 70, 78, 0.08)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  symptomRowSelected: {
    backgroundColor: '#EDF7F6',
  },
  symptomIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  symptomIconSelected: {
    backgroundColor: 'rgba(172, 235, 167, 0.32)',
  },
  symptomDesc: { color: Colors.textSecondary, fontSize: 12.5, lineHeight: 18, marginTop: 2 },
  triageActionBtn: {
    marginTop: 14,
    backgroundColor: Colors.primaryTeal,
    borderRadius: FluidRadii.buttonLg,
    minHeight: 52,
    paddingVertical: 14,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...FluidShadows.buttonPrimary,
  },
  triageActionBtnText: {
    color: Colors.white,
    fontSize: 14.5,
    fontWeight: '800',
    flexShrink: 1,
    textAlign: 'center',
    ...FluidTypography.base,
  },
  modalBodyWrap: {
    backgroundColor: '#FFFFFF',
    padding: 18,
  },
  notificationsList: { paddingBottom: 12 },
  notificationCard: {
    flexDirection: 'row',
    backgroundColor: '#F8FCFB',
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
  },
  notifIcon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  notifTitle: { fontSize: 13.5, fontWeight: '800', color: Colors.primaryDark },
  notifBody: { fontSize: 12.5, color: Colors.textSecondary, lineHeight: 18, marginTop: 3 },
  notifTime: { fontSize: 11.5, color: Colors.textMuted, marginTop: 6, fontWeight: '600', ...FluidTypography.tabularNums },
  dismissBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: FluidRadii.buttonMd,
    backgroundColor: Colors.primaryTeal,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    ...FluidShadows.buttonPrimary,
  },
  dismissBtnText: { color: Colors.white, fontWeight: '800', fontSize: 14 },
  doctorReviewCard: {
    borderRadius: 22,
    padding: 16,
    marginBottom: 14,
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
    fontSize: 15,
    fontWeight: '800',
    color: Colors.primaryDark,
    marginBottom: 4,
    ...FluidTypography.base,
  },
  doctorCardNotes: {
    fontSize: 13.5,
    color: Colors.textSecondary,
    lineHeight: 20,
    marginBottom: 10,
  },
  doctorSection: {
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(18, 70, 78, 0.08)',
    paddingTop: 8,
  },
  doctorSectionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 6,
  },
  doctorSectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryTeal,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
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
    gap: 5,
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
    fontSize: 12,
    color: Colors.textSecondary,
    flex: 1,
    lineHeight: 17,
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
  triageQueueCard: {
    borderRadius: 22,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.12)',
    ...FluidShadows.card,
  },
  triageQueueHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  triageQueuePulseWrap: {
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
  triageQueuePulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.primaryTeal,
  },
  triageQueueBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryDark,
    letterSpacing: 0.4,
  },
  triageQueueReportId: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.textMuted,
    letterSpacing: 0.5,
  },
  triageQueueTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: Colors.textPrimary,
    marginBottom: 4,
  },
  triageQueueDesc: {
    fontSize: 13,
    color: Colors.textSecondary,
    lineHeight: 19,
    marginBottom: 12,
  },
  queueTimelineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 12,
  },
  queueStep: {
    alignItems: 'center',
    gap: 4,
  },
  queueStepCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueStepComplete: {
    backgroundColor: '#10B981',
  },
  queueStepActive: {
    backgroundColor: '#EDF7F6',
    borderWidth: 1.5,
    borderColor: Colors.primaryTeal,
  },
  queueStepPending: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  queueStepLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  queueStepLine: {
    flex: 1,
    height: 1.5,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 6,
    marginBottom: 14,
  },
  queueStepLineActive: {
    backgroundColor: 'rgba(18, 70, 78, 0.30)',
  },
  queueConsultBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.18)',
    borderRadius: FluidRadii.buttonSm,
    paddingVertical: 12,
    paddingHorizontal: 16,
    minHeight: 44,
  },
  queueConsultBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.primaryTeal,
    flex: 1,
    marginLeft: 6,
  },
  referralCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
  },
  referralCardStat: {
    backgroundColor: '#FEF2F2',
    borderColor: '#EF4444',
  },
  referralHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  referralBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
    maxWidth: '100%',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  referralBadgeStat: {
    backgroundColor: '#FEE2E2',
  },
  referralBadgeText: {
    fontSize: 11.5,
    fontWeight: '900',
    color: '#B45309',
    letterSpacing: 0.4,
  },
  referralCode: {
    fontSize: 11.5,
    fontWeight: '800',
    color: Colors.textSecondary,
  },
  referralDept: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0F172A',
    marginBottom: 2,
  },
  referralMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
    marginBottom: 6,
  },
  referralNotes: {
    fontSize: 13.5,
    lineHeight: 19,
    color: '#334155',
    marginBottom: 10,
  },
  referralActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#D97706',
    borderRadius: FluidRadii.buttonMd,
    minHeight: 46,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  referralActionText: {
    color: Colors.white,
    fontSize: 12.5,
    fontWeight: '800',
    flex: 1,
    textAlign: 'center',
  },
  referralDismissBtn: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: FluidRadii.buttonMd,
    backgroundColor: 'rgba(255, 255, 255, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(180, 83, 9, 0.28)',
  },
  referralDismissText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#92400E',
  },
  emergencyBannerBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 16,
    padding: 13,
    marginBottom: 14,
  },
  emergencyBannerText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: '#991B1B',
    fontWeight: '600',
  },
  emergencyItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 13,
    marginBottom: 10,
  },
  emergencyItemIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emergencyItemTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 2,
  },
  emergencyItemDesc: {
    fontSize: 12.5,
    lineHeight: 18,
    color: '#475569',
  },
  modalSecondaryBtn: {
    marginTop: 10,
    minHeight: 46,
    borderRadius: FluidRadii.buttonMd,
    backgroundColor: '#EDF7F6',
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.20)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    paddingHorizontal: 18,
  },
  modalSecondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  finderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#F8FCFB',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
    borderRadius: 16,
    padding: 13,
    marginBottom: 10,
  },
  finderIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  finderTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F3D44',
  },
  finderDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: '#475569',
    marginTop: 2,
  },
  infoModalBody: {
    fontSize: 13.5,
    lineHeight: 21,
    color: '#334155',
  },
  pendingSyncCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  pendingSyncIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingSyncTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
  },
  pendingSyncSub: {
    fontSize: 11,
    color: '#B45309',
    marginTop: 2,
  },
  pendingSyncBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18,
    minHeight: 38,
    minWidth: 82,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingSyncBtnText: {
    color: Colors.white,
    fontSize: 11.5,
    fontWeight: '800',
  },
});

export default HomeScreen;