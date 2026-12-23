import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  AppState,
  AppStateStatus,
  FlatList,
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
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidPressable, FluidTabs } from '../components/fluid';
import { FLUID_TAB_BAR_CLEARANCE, FluidColors, FluidRadii, FluidShadows, FluidTypography, useReducedMotion } from '../theme/fluidTokens';
import { MainTabParamList, RootStackParamList, ROUTES } from '../navigation/routes';
import { ScreeningService } from '../api/screeningService';
import { OfflineStorage } from '../services/offlineStorage';
import { SinbadResponse } from '../types/sinbad.types';
import { PatientRecord } from '../types/assessment.types';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';
import { downloadAndShareClinicalPdf } from '../utils/pdfDownload';
import { extractApiErrorMessage } from '../utils/errorFormat';

type Props = BottomTabScreenProps<MainTabParamList, 'History'>;

// ── Healing Velocity Calculation ──────────────────────────────
function computeHealingVelocity(reports: SinbadResponse[]): {
  areaDeltas: number[];
  sinbadDeltas: number[];
  velocityLabel: string;
  velocityColor: string;
  trendIcon: keyof typeof Ionicons.glyphMap;
  overallDeltaArea: number;
  overallDeltaSinbad: number;
} {
  if (reports.length < 2) {
    return {
      areaDeltas: [],
      sinbadDeltas: [],
      velocityLabel: 'Baseline – Insufficient history',
      velocityColor: '#64748B',
      trendIcon: 'remove-outline',
      overallDeltaArea: 0,
      overallDeltaSinbad: 0,
    };
  }
  // Compute pairwise deltas in chronological order (oldest → newest) so sparklines read left-to-right
  const chronological = [...reports].reverse();
  const areaDeltas: number[] = [];
  const sinbadDeltas: number[] = [];
  for (let i = 1; i < chronological.length; i++) {
    const older = chronological[i - 1];
    const newer = chronological[i];
    const newArea = newer.aiDiagnostics?.calculatedAreaCm2 ?? 0;
    const oldArea = older.aiDiagnostics?.calculatedAreaCm2 ?? 0;
    areaDeltas.push(newArea - oldArea);
    sinbadDeltas.push((newer.sinbadBreakdown?.totalScore ?? 0) - (older.sinbadBreakdown?.totalScore ?? 0));
  }
  const overallDeltaArea = areaDeltas.reduce((a, b) => a + b, 0);
  const overallDeltaSinbad = sinbadDeltas.reduce((a, b) => a + b, 0);

  let velocityLabel: string;
  let velocityColor: string;
  let trendIcon: keyof typeof Ionicons.glyphMap;

  if (overallDeltaSinbad < -1 || overallDeltaArea < -0.5) {
    velocityLabel = 'Healing · Wound Regressing';
    velocityColor = '#059669';
    trendIcon = 'trending-down-outline';
  } else if (overallDeltaSinbad > 1 || overallDeltaArea > 0.5) {
    velocityLabel = 'Progressing · Needs Attention';
    velocityColor = '#DC2626';
    trendIcon = 'trending-up-outline';
  } else {
    velocityLabel = 'Stable · Monitoring Active';
    velocityColor = '#D97706';
    trendIcon = 'analytics-outline';
  }

  return { areaDeltas, sinbadDeltas, velocityLabel, velocityColor, trendIcon, overallDeltaArea, overallDeltaSinbad };
}

// ── Mini Sparkline Bar Chart ──────────────────────────────────
const SparklineChart: React.FC<{
  values: number[];
  color: string;
  maxVal?: number;
  label: string;
}> = ({ values, color, maxVal, label }) => {
  if (values.length === 0) return null;
  const recent = values.slice(-5);
  const max = maxVal ?? Math.max(...recent.map(Math.abs), 0.01);
  const BAR_H = 36;
  return (
    <View style={sparkStyles.wrap}>
      <Text style={sparkStyles.label} numberOfLines={1}>{label}</Text>
      <View style={sparkStyles.chartRow}>
        {recent.map((v, i) => {
          const pct = Math.min(Math.abs(v) / max, 1);
          const barH = Math.max(pct * BAR_H, 3);
          const barColor = v < 0 ? '#10B981' : v > 0 ? '#EF4444' : '#94A3B8';
          return (
            <View key={i} style={sparkStyles.barWrap}>
              <View style={[sparkStyles.bar, { height: barH, backgroundColor: barColor }]} />
              <Text style={sparkStyles.barVal} numberOfLines={1}>{v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
};

const sparkStyles = StyleSheet.create({
  wrap: { flex: 1, minWidth: 0, paddingHorizontal: 4 },
  label: { fontSize: 10.5, fontWeight: '800', color: '#475569', letterSpacing: 0.4, marginBottom: 6, textTransform: 'uppercase', ...FluidTypography.base },
  chartRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 52, justifyContent: 'center' },
  barWrap: { alignItems: 'center', gap: 3, minWidth: 16 },
  bar: { width: 10, borderRadius: 4, minHeight: 3 },
  barVal: { fontSize: 10, fontWeight: '700', color: '#0F3D44', ...FluidTypography.tabularNums },
});

// ── Healing Trajectory Analytics Panel ────────────────────────
const HealingTrajectoryPanel: React.FC<{ reports: SinbadResponse[] }> = ({ reports }) => {
  const safeDateMs = (raw?: string) => {
    const ms = raw ? new Date(raw).getTime() : NaN;
    return Number.isNaN(ms) ? 0 : ms;
  };
  const sorted = [...reports].sort((a, b) => safeDateMs(b.generatedAt) - safeDateMs(a.generatedAt));
  const vel = computeHealingVelocity(sorted);
  const areaValues = sorted.map((r) => r.aiDiagnostics?.calculatedAreaCm2 ?? 0);
  const sinbadValues = sorted.map((r) => r.sinbadBreakdown?.totalScore ?? 0);

  if (sorted.length < 2) return null;

  const latest = sorted[0];
  const oldest = sorted[sorted.length - 1];
  const latestArea = latest?.aiDiagnostics?.calculatedAreaCm2 ?? 0;
  const oldestArea = oldest?.aiDiagnostics?.calculatedAreaCm2 ?? 0;
  const latestSinbad = latest?.sinbadBreakdown?.totalScore ?? 0;
  const oldestSinbad = oldest?.sinbadBreakdown?.totalScore ?? 0;

  return (
    <View style={trajStyles.panelShadow}>
    <LinearGradient
      colors={['#FFFFFF', '#F3FAF8', '#EBF7F4']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={trajStyles.panel}
    >
      {/* Header */}
      <View style={trajStyles.header}>
        <View style={[trajStyles.headerIcon, { backgroundColor: vel.velocityColor + '16' }]}>
          <Ionicons name={vel.trendIcon} size={16} color={vel.velocityColor} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={trajStyles.title}>HEALING TRAJECTORY</Text>
          <Text style={[trajStyles.velocityLabel, { color: vel.velocityColor }]}>{vel.velocityLabel}</Text>
        </View>
        <View style={[trajStyles.badge, { borderColor: vel.velocityColor + '44', backgroundColor: vel.velocityColor + '14' }]}>
          <Text style={[trajStyles.badgeText, { color: vel.velocityColor }]}>{sorted.length} scans</Text>
        </View>
      </View>

      {/* Before / After Comparison */}
      <View style={trajStyles.compareRow}>
        <View style={trajStyles.compareCard}>
          <Text style={trajStyles.compareEpoch}>BASELINE</Text>
          <Text style={trajStyles.compareSinbad}>{oldestSinbad}<Text style={trajStyles.compareUnit}>/6</Text></Text>
          <Text style={trajStyles.compareMetric}>SINBAD</Text>
          <View style={trajStyles.compareAreaRow}>
            <Text style={trajStyles.compareArea}>{oldestArea.toFixed(1)}</Text>
            <Text style={trajStyles.compareAreaUnit}>cm²</Text>
          </View>
          <Text style={trajStyles.compareDate}>
            {(() => {
              const dt = new Date(oldest.generatedAt);
              return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
            })()}
          </Text>
        </View>

        {/* Arrow Bridge */}
        <View style={trajStyles.arrowBridge}>
          <View style={[trajStyles.arrowLine, { backgroundColor: vel.velocityColor + '33' }]} />
          <View style={[trajStyles.arrowCircle, { borderColor: vel.velocityColor }]}>
            <Ionicons name={vel.trendIcon} size={14} color={vel.velocityColor} />
          </View>
          <View style={trajStyles.deltaBadges}>
            <Text style={[trajStyles.deltaVal, { color: vel.overallDeltaSinbad <= 0 ? '#047857' : '#DC2626' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
              S {vel.overallDeltaSinbad > 0 ? '+' : ''}{vel.overallDeltaSinbad}
            </Text>
            <Text style={[trajStyles.deltaVal, { color: vel.overallDeltaArea <= 0 ? '#047857' : '#DC2626' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
              A {vel.overallDeltaArea > 0 ? '+' : ''}{vel.overallDeltaArea.toFixed(1)}cm²
            </Text>
          </View>
        </View>

        <View style={[trajStyles.compareCard, { borderColor: vel.velocityColor + '44', backgroundColor: vel.velocityColor + '0D' }]}>
          <Text style={[trajStyles.compareEpoch, { color: vel.velocityColor }]}>LATEST</Text>
          <Text style={[trajStyles.compareSinbad, { color: vel.velocityColor }]}>{latestSinbad}<Text style={[trajStyles.compareUnit, { color: vel.velocityColor + 'BB' }]}>/6</Text></Text>
          <Text style={[trajStyles.compareMetric, { color: vel.velocityColor }]}>SINBAD</Text>
          <View style={trajStyles.compareAreaRow}>
            <Text style={[trajStyles.compareArea, { color: vel.velocityColor }]}>{latestArea.toFixed(1)}</Text>
            <Text style={[trajStyles.compareAreaUnit, { color: vel.velocityColor }]}>cm²</Text>
          </View>
          <Text style={[trajStyles.compareDate, { color: '#475569' }]}>
            {(() => {
              const dt = new Date(latest.generatedAt);
              return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
            })()}
          </Text>
        </View>
      </View>

      {/* Sparkline Charts */}
      <View style={trajStyles.sparklinesRow}>
        <SparklineChart
          values={vel.areaDeltas}
          color={vel.velocityColor}
          label="Area Δ (cm²)"
        />
        <View style={trajStyles.sparkDivider} />
        <SparklineChart
          values={vel.sinbadDeltas}
          color={vel.velocityColor}
          maxVal={6}
          label="SINBAD Δ"
        />
      </View>
    </LinearGradient>
    </View>
  );
};

const trajStyles = StyleSheet.create({
  panelShadow: {
    borderRadius: 24,
    marginBottom: 16,
    backgroundColor: '#FFFFFF',
    ...FluidShadows.card,
  },
  panel: {
    borderRadius: 24,
    padding: 18,
    overflow: 'hidden',
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.12)',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  headerIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#EDF7F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 11.5, fontWeight: '800', color: '#475569', letterSpacing: 0.8 },
  velocityLabel: { fontSize: 13.5, fontWeight: '900', marginTop: 1 },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  badgeText: { fontSize: 11.5, fontWeight: '800' },
  compareRow: { flexDirection: 'row', alignItems: 'center', gap: 0, marginBottom: 14 },
  compareCard: {
    flex: 1,
    backgroundColor: '#F4FAF9',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
    padding: 12,
    alignItems: 'center',
  },
  compareEpoch: { fontSize: 11, fontWeight: '800', color: '#475569', letterSpacing: 0.6, marginBottom: 4 },
  compareSinbad: { fontSize: 28, fontWeight: '800', color: '#0F3D44', lineHeight: 34, ...FluidTypography.tabularNums },
  compareUnit: { fontSize: 14, color: '#64748B', fontWeight: '600' },
  compareMetric: { fontSize: 11, color: '#475569', fontWeight: '700', letterSpacing: 0.4, marginTop: 1, ...FluidTypography.base },
  compareAreaRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2, marginTop: 6 },
  compareArea: { fontSize: 18, fontWeight: '800', color: '#0F3D44', ...FluidTypography.tabularNums },
  compareAreaUnit: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  compareDate: { fontSize: 11, color: '#475569', fontWeight: '600', marginTop: 4, ...FluidTypography.tabularNums },
  arrowBridge: { width: 68, alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 2 },
  arrowLine: { position: 'absolute', left: 0, right: 0, height: 1 },
  arrowCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deltaBadges: { alignItems: 'center', gap: 2, marginTop: 4 },
  deltaVal: { fontSize: 11, fontWeight: '900', ...FluidTypography.tabularNums },
  sparklinesRow: {
    flexDirection: 'row',
    backgroundColor: '#F4FAF9',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
  },
  sparkDivider: { width: 1, backgroundColor: 'rgba(18, 70, 78, 0.10)', marginHorizontal: 8 },
});

// ── Main Screen ───────────────────────────────────────────────
export const PatientHistoryScreen = ({ navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { language, profile } = useApp();
  const t = getDictionary(language);
  const [reports, setReports] = useState<SinbadResponse[]>([]);
  const [localRecords, setLocalRecords] = useState<PatientRecord[]>([]);
  const [query, setQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<'ALL' | 'LOW' | 'MODERATE' | 'HIGH'>('ALL');
  const [loading, setLoading] = useState(false);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [activeView, setActiveView] = useState<'list' | 'trajectory'>('list');
  const reducedMotion = useReducedMotion();
  const viewFade = useRef(new Animated.Value(1)).current;
  const viewShift = useRef(new Animated.Value(0)).current;
  const reportsEtagRef = useRef<string | null>(null);

  useEffect(() => {
    reportsEtagRef.current = null;
  }, [profile?.email]);

  const load = useCallback(async (silent = false, forceFresh = false) => {
    if (!silent) setLoading(true);
    const userIdentifier = profile?.email || null;
    try {
      const local = await OfflineStorage.getAllAssessments(userIdentifier);
      setLocalRecords(local);
      try {
        const res = await ScreeningService.listReportsSummary({
          limit: 30,
          etag: forceFresh ? null : reportsEtagRef.current,
        });
        reportsEtagRef.current = res.etag;
        if (!res.notModified && Array.isArray(res.reports)) {
          const remote = res.reports;
          setReports(remote);
          const mappedRecords: PatientRecord[] = remote.map((r) => ({
            id: (r as any).assessmentId,
            reportNumber: r.reportNumber,
            patientIdentifier: (r as any).patientIdentifier || (r as any).patient_id || '',
            timestamp: r.generatedAt,
            imageUri: (r as any).imageUri || (r as any).originalImage || '',
            clinicalData: (r as any).clinicalData || {},
            screeningResult: r,
            triageStatus: r.triageCategory,
            location: (r as any).location || { latitude: (r as any).latitude ?? null, longitude: (r as any).longitude ?? null },
            syncStatus: 'synced',
          }));
          setLocalRecords(mappedRecords);
          await OfflineStorage.saveAssessmentsBatch(mappedRecords, userIdentifier);
          if (remote.length === 0 && local.every((rec) => rec.syncStatus !== 'pending_upload')) {
            await OfflineStorage.clearUserAssessments(userIdentifier).catch(() => {});
          }
        } else if (!res.notModified) {
          setReports(local.map((r) => r.screeningResult));
        }
      } catch {
        setReports(local.map((r) => r.screeningResult));
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [profile?.email]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (isFocused && isAppActive) {
      load(reports.length > 0);
    }
  }, [isFocused, isAppActive, load]);

  // Foreground-only, focused-only silent refresh every 45s (never flickers spinner or polls in background)
  useEffect(() => {
    if (!isFocused || !isAppActive) return;
    const timer = setInterval(() => {
      load(true);
    }, 45000);
    return () => clearInterval(timer);
  }, [isFocused, isAppActive, load]);

  const switchView = (view: 'list' | 'trajectory') => {
    setActiveView(view);
    if (reducedMotion) {
      viewFade.setValue(1);
      viewShift.setValue(0);
      return;
    }
    viewFade.setValue(0.35);
    viewShift.setValue(6);
    Animated.parallel([
      Animated.timing(viewFade, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.timing(viewShift, { toValue: 0, duration: 180, useNativeDriver: true }),
    ]).start();
  };

  const filterPills: { id: 'ALL' | 'LOW' | 'MODERATE' | 'HIGH'; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { id: 'ALL', label: t.allFilter || 'All', icon: 'layers-outline' },
    { id: 'LOW', label: t.lowRiskFilter || 'Low Risk', icon: 'checkmark-circle-outline' },
    { id: 'MODERATE', label: t.moderateRiskFilter || 'Moderate', icon: 'alert-circle-outline' },
    { id: 'HIGH', label: t.highRiskFilter || 'High Risk', icon: 'warning-outline' },
  ];

  const safeDateMs = (raw?: string) => {
    const ms = raw ? new Date(raw).getTime() : NaN;
    return Number.isNaN(ms) ? 0 : ms;
  };
  const sorted = [...reports].sort((a, b) => safeDateMs(b.generatedAt) - safeDateMs(a.generatedAt));

  const isHighRiskReport = (r: SinbadResponse) => {
    const risk = (r.riskLevel || '').toLowerCase();
    const score = r.sinbadBreakdown?.totalScore ?? 0;
    return (
      risk.includes('high') ||
      risk.includes('urgent') ||
      risk.includes('critical') ||
      risk.includes('emergency') ||
      risk.includes('surgical') ||
      score >= 4
    );
  };

  const filtered = sorted.filter((r) => {
    const matchesQuery = (r.reportNumber || r.assessmentId || '')
      .toLowerCase()
      .includes(query.toLowerCase());
    if (!matchesQuery) return false;
    const risk = (r.riskLevel || '').toLowerCase();
    if (selectedFilter === 'LOW') return !isHighRiskReport(r) && risk.includes('low');
    if (selectedFilter === 'MODERATE') return !isHighRiskReport(r) && risk.includes('mod');
    if (selectedFilter === 'HIGH') return isHighRiskReport(r);
    return true;
  });

  // Stats summary
  const totalScans = reports.length;
  const highRiskCount = reports.filter(isHighRiskReport).length;
  const avgSinbad = totalScans > 0 ? (reports.reduce((a, r) => a + (r.sinbadBreakdown?.totalScore ?? 0), 0) / totalScans).toFixed(1) : '—';

  return (
    <AmbientCanvas>
      <View style={[styles.container, { backgroundColor: 'transparent' }]}>
      {/* ── Header (floats cleanly on AmbientCanvas) ── */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top + 8, 18) }]}>
        <View style={styles.headerTop}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={styles.title}>{t.clinicalReportsTitle || 'Clinical Reports'}</Text>
            <Text style={styles.subtitle}>
              {totalScans > 0 ? `${totalScans} screenings · SINBAD avg ${avgSinbad}/6` : 'Every screening generates a unique clinical report'}
            </Text>
          </View>
          <FluidPressable haptic style={styles.refresh} onPress={() => load(false, true)}>
            <Ionicons name="refresh" size={19} color={Colors.primaryTeal} />
          </FluidPressable>
        </View>

        {/* View Toggle — Apple Fluid spring-morphing segmented pill */}
        {reports.length >= 2 && (
          <FluidTabs
            tone="teal"
            activeId={activeView}
            onChange={(v) => switchView(v)}
            style={{ marginBottom: 10 }}
            tabs={[
              { id: 'list', label: 'Reports', icon: 'list-outline' },
              { id: 'trajectory', label: 'Trajectory', icon: 'trending-down-outline' },
            ]}
          />
        )}

        {/* Search Input */}
        {activeView === 'list' && (
          <>
            <View style={styles.search}>
              <Ionicons name="search" size={18} color={Colors.textMuted} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t.searchReportPlaceholder || 'Search report number...'}
                placeholderTextColor={Colors.textMuted}
                style={styles.searchInput}
              />
              {query.length > 0 && (
                <FluidPressable
                  onPress={() => setQuery('')}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
                </FluidPressable>
              )}
            </View>

            {/* Filter Pills */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filterRow}
              contentContainerStyle={styles.filterRowContent}
            >
              {filterPills.map((pill) => {
                const isActive = selectedFilter === pill.id;
                return (
                  <FluidPressable
                    key={pill.id}
                    haptic
                    style={[styles.filterPill, isActive && styles.filterPillActive]}
                    onPress={() => setSelectedFilter(pill.id)}
                  >
                    <Ionicons
                      name={pill.icon}
                      size={12}
                      color={isActive ? Colors.accentMint : Colors.textSecondary}
                    />
                    <Text style={[styles.filterPillText, isActive && styles.filterPillTextActive]}>
                      {pill.label}
                    </Text>
                  </FluidPressable>
                );
              })}
            </ScrollView>
          </>
        )}
      </View>

      {/* ── Content ── */}
      <Animated.View style={{ flex: 1, opacity: viewFade, transform: [{ translateY: viewShift }] }}>
      {activeView === 'trajectory' ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.list, { paddingBottom: FLUID_TAB_BAR_CLEARANCE + insets.bottom }]}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              tintColor={Colors.primaryTeal}
              colors={[Colors.primaryTeal]}
              onRefresh={() => load(false, true)}
            />
          }
        >
          {/* Stats Summary Cards */}
          <View style={styles.statsRow}>
            <View style={styles.statCard}>
              <Text style={styles.statVal}>{totalScans}</Text>
              <Text style={styles.statLabel}>Total Scans</Text>
            </View>
            <View style={[styles.statCard, { borderColor: highRiskCount > 0 ? '#FCA5A5' : Colors.border }]}>
              <Text style={[styles.statVal, { color: highRiskCount > 0 ? '#DC2626' : Colors.textPrimary }]}>{highRiskCount}</Text>
              <Text style={styles.statLabel}>High Risk</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statVal}>{avgSinbad}</Text>
              <Text style={styles.statLabel}>Avg SINBAD</Text>
            </View>
          </View>

          <HealingTrajectoryPanel reports={reports} />

          {/* Timeline of SINBAD scores */}
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Scan Timeline</Text>
          </View>
          {sorted.map((item, index) => {
            const score = item.sinbadBreakdown?.totalScore ?? 0;
            const area = item.aiDiagnostics?.calculatedAreaCm2 ?? 0;
            const risk = item.riskLevel || 'Low Risk';
            const isLow = risk.toLowerCase().includes('low');
            const isMod = risk.toLowerCase().includes('mod');
            const color = isLow ? '#10B981' : isMod ? '#F59E0B' : '#EF4444';
            const isLatest = index === 0;
            return (
              <View key={item.reportNumber || item.assessmentId} style={styles.timelineItem}>
                <View style={styles.timelineLeft}>
                  <View style={[styles.timelineDot, { backgroundColor: color, shadowColor: color }]} />
                  {index < sorted.length - 1 && <View style={styles.timelineLine} />}
                </View>
                <FluidPressable
                  haptic
                  scaleTo={0.985}
                  containerStyle={{ flex: 1, minWidth: 0 }}
                  style={[styles.timelineCard, isLatest && { borderColor: color + '55' }]}
                  onPress={() => {
                    const fullRecord = localRecords.find((r) => (r.reportNumber || r.id) === (item.reportNumber || item.assessmentId));
                    const freshRemoteUri = (item as any)?.originalImage || (item as any)?.croppedImage || '';
                    const localUri = fullRecord?.imageUri || '';
                    const resolvedUri = freshRemoteUri || (localUri.startsWith('file://') ? localUri : '') || localUri || (item as any)?.imagePath || '';
                    const resolvedPatientId =
                      (item as any).patientIdentifier ||
                      (item as any).patient_id ||
                      fullRecord?.patientIdentifier ||
                      '';
                    const recordToPass = fullRecord
                      ? {
                          ...fullRecord,
                          imageUri: resolvedUri,
                          patientIdentifier: resolvedPatientId,
                          triageStatus: item.triageCategory || fullRecord.triageStatus,
                          screeningResult: item,
                        }
                      : { id: item.assessmentId, reportNumber: item.reportNumber, patientIdentifier: resolvedPatientId, timestamp: item.generatedAt, imageUri: resolvedUri, clinicalData: { site: (item.sinbadBreakdown?.siteScore ? 'midfoot' : 'none') as 'midfoot' | 'none', ischemia: (item.sinbadBreakdown?.ischemiaScore ? 'reduced_or_absent' : 'normal_pulse') as 'reduced_or_absent' | 'normal_pulse', neuropathy: (item.sinbadBreakdown?.neuropathyScore ? 'loss_of_sensation' : 'protective_sensation_intact') as 'loss_of_sensation' | 'protective_sensation_intact', bacterialInfection: (item.sinbadBreakdown?.infectionScore ? 'present' : 'none') as 'present' | 'none', area: (item.sinbadBreakdown?.areaScore ? 'greater_or_equal_1cm' : 'less_than_1cm') as 'greater_or_equal_1cm' | 'less_than_1cm', depth: (item.sinbadBreakdown?.depthScore ? 'deep_ulcer_or_bone' : 'superficial') as 'deep_ulcer_or_bone' | 'superficial' }, screeningResult: item, triageStatus: item.triageCategory || 'LOW_CONCERN', location: null, syncStatus: 'synced' as const };
                    const rootNav = navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();
                    if (rootNav) {
                      rootNav.navigate(ROUTES.RESULT_SUMMARY, { record: recordToPass, response: item });
                    } else {
                      navigation.navigate(ROUTES.SCAN as any, { screen: ROUTES.RESULT_SUMMARY, params: { record: recordToPass, response: item } });
                    }
                  }}
                >
                  {isLatest && (
                    <View style={[styles.latestBadge, { backgroundColor: color + '18', borderColor: color + '55' }]}>
                      <Text style={[styles.latestBadgeText, { color }]}>LATEST</Text>
                    </View>
                  )}
                  <View style={styles.timelineCardRow}>
                    <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                      <Text style={styles.timelineDate} numberOfLines={1}>
                        {(() => {
                          const dt = new Date(item.generatedAt);
                          return Number.isNaN(dt.getTime()) ? 'Recent' : dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                        })()}
                      </Text>
                      <Text style={styles.timelineReportNo} numberOfLines={1}>{item.reportNumber || item.assessmentId}</Text>
                    </View>
                    <View style={styles.timelineMetrics}>
                      <View style={[styles.scoreCircle, { borderColor: color }]}>
                        <Text style={[styles.scoreCircleVal, { color }]}>{score}</Text>
                        <Text style={styles.scoreCircleMax}>/6</Text>
                      </View>
                      <Text style={[styles.timelineArea, { color }]}>{area.toFixed(1)} cm²</Text>
                    </View>
                  </View>
                </FluidPressable>
              </View>
            );
          })}
        </ScrollView>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.reportNumber || item.assessmentId}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.list, { paddingBottom: FLUID_TAB_BAR_CLEARANCE + insets.bottom }]}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              tintColor={Colors.primaryTeal}
              colors={[Colors.primaryTeal]}
              onRefresh={() => load(false, true)}
            />
          }
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          ListEmptyComponent={
            <View style={styles.empty}>
              <LinearGradient colors={['#F0FDFA', '#ECFDF5']} style={styles.emptyIconBg}>
                <Ionicons name="document-text-outline" size={40} color={Colors.primaryTeal} />
              </LinearGradient>
              <Text style={styles.emptyTitle}>
                {t.noReportsFound || 'No screening reports found'}
              </Text>
              <Text style={styles.emptyText}>
                {t.noReportsDesc || 'Complete your first foot screening to generate clinical AI reports.'}
              </Text>
              <FluidPressable
                haptic
                style={styles.emptyCta}
                onPress={() => navigation.navigate(ROUTES.SCAN, { screen: ROUTES.SCANNER_INSTRUCTIONS })}
              >
                <Ionicons name="camera" size={18} color={Colors.accentMint} />
                <Text style={styles.emptyCtaText}>{t.startNewScan || 'Start Foot Scan'}</Text>
              </FluidPressable>
            </View>
          }
          renderItem={({ item, index }) => {
            const risk = item.riskLevel || 'Low Risk';
            const isLow = risk.toLowerCase().includes('low');
            const isMod = risk.toLowerCase().includes('mod');
            const color = isLow ? '#10B981' : isMod ? '#F59E0B' : '#EF4444';
            const bg = isLow ? '#F0FDFA' : isMod ? '#FFFBEB' : '#FFF1F2';
            const borderCol = isLow ? '#A7F3D0' : isMod ? '#FDE68A' : '#FECACA';
            const score = item.sinbadBreakdown?.totalScore ?? 0;
            const rawArea = item.aiDiagnostics?.calculatedAreaCm2 ?? 0;
            const docConfirmed = Boolean((item.aiDiagnostics as any)?.doctorConfirmedUlcerOverride);
            const docCleared = Boolean((item.aiDiagnostics as any)?.doctorClearedUlcer);
            const areaDisplay = docCleared
              ? '0.0 cm²'
              : docConfirmed && rawArea === 0
              ? 'Exam Req.'
              : `${rawArea.toFixed(1)} cm²`;
            const rawConfidence = item.aiDiagnostics?.convnextConfidence;
            const isZeroWound = docCleared ? true : docConfirmed ? false : (rawArea === 0 || !item.aiDiagnostics?.woundDetected);
            const confDisplay =
              typeof rawConfidence === 'number' && rawConfidence > 0
                ? `${rawConfidence}%`
                : 'N/A';
            const confSub =
              typeof rawConfidence === 'number' && rawConfidence > 0
                ? docConfirmed
                  ? 'MD Override'
                  : isZeroWound
                  ? 'Intact'
                  : 'Ulcer'
                : '—';
            const reportId = item.reportNumber || item.assessmentId || '';
            const isLocal = reportId.includes('LOCAL') || reportId.includes('local');
            // Always locate this report inside the FULL chronologically-sorted list so filter pills never skew Latest or Δ!
            const trueIndex = sorted.findIndex(
              (r) =>
                (r.assessmentId && r.assessmentId === item.assessmentId) ||
                (r.reportNumber && r.reportNumber === item.reportNumber)
            );
            const isLatest = trueIndex === 0;

            // Delta from true chronological predecessor (if exists)
            const prev = trueIndex >= 0 ? sorted[trueIndex + 1] : undefined;
            const prevScore = prev?.sinbadBreakdown?.totalScore ?? null;
            const scoreDelta = prevScore !== null ? score - prevScore : null;

            return (
              <View style={[styles.reportCardShadow, isLatest && { borderColor: color + '55' }]}>
              <View style={[styles.reportCard, isLatest && { borderColor: color + '55' }]}>
                {isLatest && (
                  <LinearGradient colors={[color + '14', 'transparent']} style={StyleSheet.absoluteFill} />
                )}

                {/* Top Row */}
                <View style={styles.reportTop}>
                  <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                    <View style={styles.reportNoRow}>
                      <Text style={styles.reportNo} numberOfLines={1}>{reportId}</Text>
                      {isLatest && <View style={[styles.latestPill, { backgroundColor: color + '20', borderColor: color + '55' }]}><Text style={[styles.latestPillText, { color }]}>Latest</Text></View>}
                    </View>
                    <View style={styles.reportMetaRow}>
                      <View style={[styles.syncBadge, isLocal ? styles.syncBadgeLocal : styles.syncBadgeSynced]}>
                        <Ionicons name={isLocal ? 'cloud-offline-outline' : 'cloud-done-outline'} size={10} color={isLocal ? '#D97706' : '#059669'} />
                        <Text style={[styles.syncBadgeText, isLocal ? styles.syncBadgeTextLocal : styles.syncBadgeTextSynced]}>
                          {isLocal ? 'Offline' : 'Synced'}
                        </Text>
                      </View>
                      <Text style={styles.reportDate} numberOfLines={1}>
                        {(() => {
                          const dt = new Date(item.generatedAt);
                          return Number.isNaN(dt.getTime()) ? 'Recent' : dt.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
                        })()}
                      </Text>
                    </View>
                  </View>
                  <View style={[styles.riskBadge, { backgroundColor: bg, borderColor: borderCol }]}>
                    <Ionicons name={isLow ? 'checkmark-circle' : isMod ? 'alert-circle' : 'warning'} size={12} color={color} />
                    <Text style={[styles.riskText, { color }]} numberOfLines={1}>{risk}</Text>
                  </View>
                </View>

                {/* Metrics Bar */}
                <View style={styles.metricsBar}>
                  <View style={styles.metricCell}>
                    <Text style={styles.metricLabel} numberOfLines={1}>SINBAD</Text>
                    <View style={styles.metricValRow}>
                      <Text style={[styles.metricValue, { color }]}>{score}</Text>
                      <Text style={styles.metricUnit}>/6</Text>
                      {scoreDelta !== null && (
                        <View style={[styles.deltaPill, { backgroundColor: scoreDelta <= 0 ? '#DCFCE7' : '#FEE2E2' }]}>
                          <Text style={[styles.deltaPillText, { color: scoreDelta <= 0 ? '#15803D' : '#DC2626' }]}>
                            {scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>
                  <View style={styles.metricDivider} />
                  <View style={styles.metricCell}>
                    <Text style={styles.metricLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>AREA</Text>
                    <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{areaDisplay}</Text>
                  </View>
                  <View style={styles.metricDivider} />
                  <View style={styles.metricCell}>
                    <Text style={styles.metricLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>AI CONF.</Text>
                    <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{confDisplay}</Text>
                    <Text style={styles.metricSub} numberOfLines={1}>{confSub}</Text>
                  </View>
                </View>

                {/* SINBAD Visual Segmented Bar */}
                <View style={styles.sinbadBarWrap}>
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <View
                      key={i}
                      style={[
                        styles.sinbadBarSeg,
                        i < score
                          ? { backgroundColor: color, shadowColor: color, shadowOpacity: 0.3, shadowRadius: 3 }
                          : { backgroundColor: '#E2E8F0' },
                      ]}
                    />
                  ))}
                </View>

                {/* Actions */}
                <View style={styles.actions}>
                  <FluidPressable
                    haptic
                    containerStyle={{ flex: 1 }}
                    style={styles.actionBtn}
                    onPress={() => {
                      const fullRecord = localRecords.find((r) => (r.reportNumber || r.id) === (item.reportNumber || item.assessmentId));
                      const freshRemoteUri = (item as any)?.originalImage || (item as any)?.croppedImage || '';
                      const localUri = fullRecord?.imageUri || '';
                      const resolvedUri = freshRemoteUri || (localUri.startsWith('file://') ? localUri : '') || localUri || (item as any)?.imagePath || '';
                      const resolvedPatientId =
                        (item as any).patientIdentifier ||
                        (item as any).patient_id ||
                        fullRecord?.patientIdentifier ||
                        '';
                      const recordToPass = fullRecord
                        ? {
                            ...fullRecord,
                            imageUri: resolvedUri,
                            patientIdentifier: resolvedPatientId,
                            triageStatus: item.triageCategory || fullRecord.triageStatus,
                            screeningResult: item,
                          }
                        : { id: item.assessmentId, reportNumber: item.reportNumber, patientIdentifier: resolvedPatientId, timestamp: item.generatedAt, imageUri: resolvedUri, clinicalData: { site: (item.sinbadBreakdown?.siteScore ? 'midfoot' : 'none') as 'midfoot' | 'none', ischemia: (item.sinbadBreakdown?.ischemiaScore ? 'reduced_or_absent' : 'normal_pulse') as 'reduced_or_absent' | 'normal_pulse', neuropathy: (item.sinbadBreakdown?.neuropathyScore ? 'loss_of_sensation' : 'protective_sensation_intact') as 'loss_of_sensation' | 'protective_sensation_intact', bacterialInfection: (item.sinbadBreakdown?.infectionScore ? 'present' : 'none') as 'present' | 'none', area: (item.sinbadBreakdown?.areaScore ? 'greater_or_equal_1cm' : 'less_than_1cm') as 'greater_or_equal_1cm' | 'less_than_1cm', depth: (item.sinbadBreakdown?.depthScore ? 'deep_ulcer_or_bone' : 'superficial') as 'deep_ulcer_or_bone' | 'superficial' }, screeningResult: item, triageStatus: item.triageCategory || 'LOW_CONCERN', location: null, syncStatus: 'synced' as const };
                      const rootNav = navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();
                      if (rootNav) {
                        rootNav.navigate(ROUTES.RESULT_SUMMARY, { record: recordToPass, response: item });
                      } else {
                        navigation.navigate(ROUTES.SCAN as any, { screen: ROUTES.RESULT_SUMMARY, params: { record: recordToPass, response: item } });
                      }
                    }}
                  >
                    <Ionicons name="document-text-outline" size={15} color={Colors.primaryTeal} />
                    <Text style={styles.actionText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>{t.viewSummary || 'View Summary'}</Text>
                  </FluidPressable>
                  <FluidPressable
                    haptic
                    containerStyle={{ flex: 1 }}
                    style={[styles.actionBtn, styles.pdfActionBtn, downloadingPdfId === reportId && { opacity: 0.65 }]}
                    disabled={Boolean(downloadingPdfId)}
                    onPress={async () => {
                      if (isLocal) {
                        Alert.alert('Offline Report', 'Connect to the Heal6 server to download the official PDF report.');
                        return;
                      }
                      setDownloadingPdfId(reportId);
                      try {
                        await downloadAndShareClinicalPdf(reportId);
                      } catch (err: any) {
                        Alert.alert('PDF Unavailable', extractApiErrorMessage(err, 'Could not download or open the clinical PDF report.'));
                      } finally {
                        setDownloadingPdfId(null);
                      }
                    }}
                  >
                    <Ionicons name="download-outline" size={15} color={Colors.accentMint} />
                    <Text style={[styles.actionText, { color: Colors.white }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                      {downloadingPdfId === reportId ? 'Downloading...' : (t.downloadPdf || 'Download PDF')}
                    </Text>
                  </FluidPressable>
                </View>
              </View>
              </View>
            );
          }}
        />
      )}
      </Animated.View>
      </View>
    </AmbientCanvas>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(18, 70, 78, 0.08)',
  },
  headerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { ...FluidTypography.screenTitle, color: Colors.primaryDark },
  subtitle: { fontSize: 12.5, color: Colors.textSecondary, marginTop: 2 },
  refresh: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
  },
  search: {
    height: 46,
    marginBottom: 10,
    borderRadius: FluidRadii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
  },
  searchInput: { flex: 1, marginLeft: 8, color: Colors.primaryDark, fontSize: 13.5 },
  filterRow: { marginHorizontal: -16, marginBottom: 2 },
  filterRowContent: { paddingHorizontal: 16 },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 19,
    backgroundColor: FluidColors.buttonSurface,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    marginRight: 8,
    minHeight: 38,
  },
  filterPillActive: { backgroundColor: Colors.primaryTeal, borderColor: Colors.primaryTeal },
  filterPillText: { fontSize: 11.5, fontWeight: '700', color: Colors.textSecondary },
  filterPillTextActive: { color: Colors.white, fontWeight: '800' },
  list: { padding: 16 },
  sectionHeader: { marginBottom: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '900', color: '#0F172A' },
  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  statCard: {
    flex: 1,
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: FluidRadii.card,
    padding: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
    ...FluidShadows.card,
  },
  statVal: { fontSize: 22, fontWeight: '800', color: Colors.primaryDark, ...FluidTypography.tabularNums },
  statLabel: { fontSize: 11, fontWeight: '700', color: Colors.textSecondary, marginTop: 2, textAlign: 'center', ...FluidTypography.base },
  // Timeline
  timelineItem: { flexDirection: 'row', marginBottom: 0, minHeight: 80 },
  timelineLeft: { alignItems: 'center', width: 28, paddingTop: 12 },
  timelineDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 5,
    elevation: 3,
  },
  timelineLine: { flex: 1, width: 1.5, backgroundColor: '#E2E8F0', marginTop: 4 },
  timelineCard: {
    flex: 1,
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
    marginBottom: 10,
    marginLeft: 10,
    overflow: 'hidden',
  },
  latestBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    marginBottom: 8,
  },
  latestBadgeText: { fontSize: 11, fontWeight: '900', letterSpacing: 0.4 },
  timelineCardRow: { flexDirection: 'row', alignItems: 'center' },
  timelineDate: { fontSize: 11.5, color: '#475569', fontWeight: '600' },
  timelineReportNo: { fontSize: 12, fontWeight: '900', color: '#0F172A', marginTop: 2 },
  timelineMetrics: { alignItems: 'center', gap: 4 },
  scoreCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    alignContent: 'center',
  },
  scoreCircleVal: { fontSize: 16, fontWeight: '900' },
  scoreCircleMax: { fontSize: 11, color: '#475569', fontWeight: '600' },
  timelineArea: { fontSize: 11.5, fontWeight: '800' },
  // Report Cards
  reportCardShadow: {
    borderRadius: 22,
    marginBottom: 12,
    backgroundColor: FluidColors.cardSurfaceStrong,
    ...FluidShadows.card,
  },
  reportCard: {
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
    borderRadius: 22,
    padding: 14,
    overflow: 'hidden',
  },
  reportTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 12 },
  reportNoRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  reportNo: { fontSize: 13.5, fontWeight: '800', color: Colors.primaryDark, flexShrink: 1, ...FluidTypography.tabularNums },
  reportMetaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  latestPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: FluidRadii.pill, borderWidth: 1 },
  latestPillText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4, ...FluidTypography.base },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  syncBadgeLocal: { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
  syncBadgeSynced: { backgroundColor: '#DCFCE7', borderColor: '#BBF7D0' },
  syncBadgeText: { fontSize: 10.5, fontWeight: '800', ...FluidTypography.base },
  syncBadgeTextLocal: { color: '#B45309' },
  syncBadgeTextSynced: { color: '#15803D' },
  reportDate: { fontSize: 11, color: Colors.textSecondary, fontWeight: '600', flexShrink: 1, ...FluidTypography.tabularNums },
  riskBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
    maxWidth: '46%',
  },
  riskText: { fontSize: 11, fontWeight: '800', flexShrink: 1, ...FluidTypography.base },
  metricsBar: {
    flexDirection: 'row',
    backgroundColor: '#F8FCFB',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
    marginBottom: 10,
    alignItems: 'center',
  },
  metricCell: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 4 },
  metricDivider: { width: 1, height: 24, backgroundColor: 'rgba(18, 70, 78, 0.12)' },
  metricLabel: { fontSize: 10.5, fontWeight: '800', color: Colors.textSecondary, letterSpacing: 0.3, marginBottom: 3, textAlign: 'center', ...FluidTypography.base },
  metricValRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2, justifyContent: 'center' },
  metricValue: { fontSize: 13.5, color: Colors.primaryDark, fontWeight: '800', textAlign: 'center', ...FluidTypography.tabularNums },
  metricSub: { fontSize: 10, fontWeight: '700', color: Colors.textMuted, marginTop: 1, ...FluidTypography.base },
  metricUnit: { fontSize: 11.5, color: '#475569', fontWeight: '600' },
  deltaPill: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 5 },
  deltaPillText: { fontSize: 11, fontWeight: '900' },
  sinbadBarWrap: {
    flexDirection: 'row',
    gap: 3,
    marginBottom: 12,
  },
  sinbadBarSeg: { flex: 1, height: 4, borderRadius: 2 },
  actions: { flexDirection: 'row', gap: 9 },
  actionBtn: {
    minHeight: 44,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.20)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: FluidColors.buttonSurface,
  },
  pdfActionBtn: {
    backgroundColor: Colors.primaryTeal,
    borderColor: Colors.primaryTeal,
    ...FluidShadows.buttonPrimary,
  },
  actionText: { fontSize: 12.5, fontWeight: '800', color: Colors.primaryDark, flexShrink: 1, ...FluidTypography.base },
  empty: { alignItems: 'center', paddingTop: 60, paddingHorizontal: 20 },
  emptyIconBg: {
    width: 80,
    height: 80,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  emptyTitle: { fontSize: 17, fontWeight: '900', color: '#0F172A', marginBottom: 6, textAlign: 'center' },
  emptyText: { fontSize: 12, color: '#64748B', textAlign: 'center', maxWidth: 280, lineHeight: 18 },
  emptyCta: {
    marginTop: 18,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primaryTeal,
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: FluidRadii.buttonMd,
    ...FluidShadows.buttonPrimary,
  },
  emptyCtaText: { color: Colors.white, fontWeight: '800', fontSize: 13 },
});

export default PatientHistoryScreen;
