import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/colors';
import { TriageCategory } from '../../types/sinbad.types';
import { MetricBadge } from '../fluid';
import { FluidRadii, FluidShadows, FluidTypography } from '../../theme/fluidTokens';

export const TriageCard = ({
  category,
  reportNumber,
  patientId,
  date,
  score,
}: {
  category: TriageCategory;
  reportNumber?: string;
  patientId: string;
  date: string;
  score?: number;
}) => {
  const meta =
    category === 'LOW_CONCERN'
      ? { label: 'Low Risk', tone: 'low' as const, icon: 'checkmark-circle' as const, palette: Colors.triageLow }
      : category === 'ATTENTION_RECOMMENDED'
      ? { label: 'Moderate Risk', tone: 'moderate' as const, icon: 'alert-circle' as const, palette: Colors.triageModerate }
      : { label: 'High Risk', tone: 'critical' as const, icon: 'warning' as const, palette: Colors.triageUrgent };
  const dateObj = new Date(date);
  const formattedDate = Number.isNaN(dateObj.getTime())
    ? 'Date pending'
    : dateObj.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return (
    <View style={[styles.container, { backgroundColor: meta.palette.background, borderColor: meta.palette.border }]}>
      <Ionicons name={meta.icon} size={28} color={meta.palette.text} />
      <View style={styles.textBlock}>
        <View style={styles.headerRow}>
          <Text style={[styles.status, { color: meta.palette.text }]}>{meta.label}</Text>
          {typeof score === 'number' && <MetricBadge label={`SINBAD ${score}/6`} tone={meta.tone} dot />}
        </View>
        <Text style={styles.meta}>
          {[reportNumber, patientId, formattedDate].filter((part) => Boolean(part && String(part).trim())).join(' • ')}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: FluidRadii.card,
    borderWidth: 1.25,
    marginVertical: 6,
    ...FluidShadows.card,
  },
  textBlock: { marginLeft: 12, flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  status: { fontSize: 15.5, fontWeight: '800', letterSpacing: -0.2 },
  meta: { fontSize: 12, color: Colors.textSecondary, marginTop: 4, fontWeight: '600', ...FluidTypography.tabularNums },
});
