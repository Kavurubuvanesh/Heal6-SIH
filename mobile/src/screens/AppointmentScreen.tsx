import React, { useState, useEffect, useCallback } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../constants/colors';
import { apiClient } from '../api/client';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';
import { AppStorage } from '../services/appStorage';
import { OfflineStorage } from '../services/offlineStorage';
import { OfflineSyncQueue } from '../services/offlineSyncQueue';
import { IsoDatePickerField } from '../components/common/IsoDatePickerField';
import { extractApiErrorMessage } from '../utils/errorFormat';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/routes';

type Props = NativeStackScreenProps<RootStackParamList, 'Appointment'>;

export const AppointmentScreen = ({ route, navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { language, profile } = useApp();
  const t = getDictionary(language);
  const isPriorityFlow = Boolean(route.params?.isPriority);
  const passedPatientId = route.params?.patientIdentifier || '';

  const getPresetDate = (daysFromNow: number) => {
    const d = new Date();
    d.setDate(d.getDate() + daysFromNow);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  const [reason, setReason] = useState(isPriorityFlow ? 'Priority Consultation' : 'Screening follow-up');
  const [date, setDate] = useState(isPriorityFlow ? getPresetDate(0) : '');
  const [preferredTime, setPreferredTime] = useState('10:00 AM');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [myAppointments, setMyAppointments] = useState<Array<{
    id: number | string;
    reason: string;
    preferredDate: string;
    preferredTime?: string;
    notes?: string;
    status: string;
    isQueued?: boolean;
  }>>([]);
  const [cancellingId, setCancellingId] = useState<number | string | null>(null);
  const [reschedTarget, setReschedTarget] = useState<{
    id: number;
    reason: string;
    preferredDate: string;
    preferredTime?: string;
    notes?: string;
  } | null>(null);
  const [reschedDate, setReschedDate] = useState(getPresetDate(1));
  const [reschedTime, setReschedTime] = useState('10:00 AM');
  const [reschedNotes, setReschedNotes] = useState('');
  const [reschedBusy, setReschedBusy] = useState(false);

  const TIME_SLOTS = ['09:00 AM', '10:00 AM', '11:30 AM', '02:00 PM', '04:00 PM'];

  const loadAppointments = useCallback(async () => {
    const queuedRaw = await OfflineSyncQueue.getPendingAppointments(profile?.email || null).catch(() => []);
    const queuedItems = queuedRaw.map((q) => ({
      id: q.id,
      reason: q.reason,
      preferredDate: q.preferredDate,
      preferredTime: q.preferredTime,
      notes: q.notes,
      status: 'QUEUED OFFLINE',
      isQueued: true,
    }));
    try {
      const { data } = await apiClient.get('/api/v1/appointments');
      const liveItems = Array.isArray(data) ? data : [];
      setMyAppointments([...queuedItems, ...liveItems]);
    } catch {
      setMyAppointments(queuedItems);
    }
  }, [profile?.email]);

  useEffect(() => {
    loadAppointments();
  }, [loadAppointments]);

  const handleCancelBooking = (aptId: number | string, isQueued = false) => {
    Alert.alert(
      isQueued ? 'Remove Queued Request' : 'Cancel Appointment Request',
      isQueued
        ? 'Remove this offline appointment request from your sync queue?'
        : 'Are you sure you want to cancel this clinic appointment request?',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: isQueued ? 'Remove' : 'Cancel Request',
          style: 'destructive',
          onPress: async () => {
            setCancellingId(aptId);
            try {
              if (isQueued) {
                await OfflineSyncQueue.removePendingAppointment(String(aptId), profile?.email || null);
                const updatedList = myAppointments.filter((a) => a.id !== aptId);
                setMyAppointments(updatedList);
                if (!updatedList.some((a) => String(a.status || '').toUpperCase() !== 'CANCELLED')) {
                  await AppStorage.clearLastAppointment().catch(() => {});
                }
              } else {
                await apiClient.delete(`/api/v1/appointments/${aptId}`);
                const updatedList = myAppointments.map((a) =>
                  a.id === aptId ? { ...a, status: 'CANCELLED' } : a
                );
                setMyAppointments(updatedList);
                if (!updatedList.some((a) => String(a.status || '').toUpperCase() !== 'CANCELLED')) {
                  await AppStorage.clearLastAppointment().catch(() => {});
                }
              }
            } catch (err: any) {
              Alert.alert('Cancel Failed', extractApiErrorMessage(err, 'Could not reach the clinic server. Please try again.'));
            } finally {
              setCancellingId(null);
            }
          },
        },
      ]
    );
  };

  const openReschedule = (apt: { id: number | string; reason: string; preferredDate: string; preferredTime?: string; notes?: string }) => {
    if (typeof apt.id !== 'number') return;
    setReschedTarget({
      id: apt.id,
      reason: apt.reason,
      preferredDate: apt.preferredDate,
      preferredTime: apt.preferredTime,
      notes: apt.notes,
    });
    setReschedDate((apt.preferredDate || getPresetDate(1)).slice(0, 10));
    setReschedTime(apt.preferredTime || '10:00 AM');
    setReschedNotes(apt.notes || '');
  };

  const submitReschedule = async () => {
    if (!reschedTarget) return;
    const cleanDate = reschedDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || cleanDate < getPresetDate(0)) {
      return Alert.alert('Invalid Date', 'Please choose today or a future date (YYYY-MM-DD).');
    }
    setReschedBusy(true);
    try {
      await apiClient.patch(`/api/v1/appointments/${reschedTarget.id}`, {
        preferred_date: cleanDate,
        preferred_time: reschedTime,
        notes: reschedNotes.trim(),
        status: 'RESCHEDULED',
      });
      setReschedTarget(null);
      await loadAppointments();
      Alert.alert('Rescheduled', 'Your clinic visit request has been updated.');
    } catch (err: any) {
      Alert.alert('Reschedule Failed', extractApiErrorMessage(err, 'Could not update appointment right now.'));
    } finally {
      setReschedBusy(false);
    }
  };

  const presetDates = [
    ...(isPriorityFlow ? [{ label: 'Today (Urgent)', value: getPresetDate(0) }] : []),
    { label: t.presetTomorrow || 'Tomorrow', value: getPresetDate(1) },
    { label: t.presetIn3Days || 'In 3 Days', value: getPresetDate(3) },
    { label: t.presetNextWeek || 'Next Week', value: getPresetDate(7) },
  ];

  const reasons = [
    { key: 'Priority Consultation', label: 'Priority Consultation' },
    { key: 'Screening follow-up', label: t.reasonFollowUp || 'Screening follow-up' },
    { key: 'New concern / Ulcer', label: t.reasonNewConcern || 'New concern / Ulcer' },
    { key: 'Routine foot care', label: t.reasonRoutineCare || 'Routine foot care' },
  ];

  const submit = async () => {
    if (!date.trim()) {
      return Alert.alert('Missing Date', 'Please choose or enter a preferred date (YYYY-MM-DD).');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim()) || date.trim() < getPresetDate(0)) {
      return Alert.alert('Invalid Date', 'Please choose today or a future date for your clinic visit.');
    }
    setBusy(true);
    let resolvedPatientId = passedPatientId;
    if (!resolvedPatientId) {
      try {
        const local = await OfflineStorage.getAllAssessments(profile?.email || null);
        resolvedPatientId = local[0]?.patientIdentifier || '';
      } catch {
        // backend also auto-resolves patient_identifier from user_id
      }
    }

    const appointmentData = {
      reason,
      date,
      notes,
      timestamp: new Date().toISOString(),
    };
    try {
      await apiClient.post('/api/v1/appointments', {
        reason,
        preferred_date: date,
        preferred_time: preferredTime,
        notes,
        patient_identifier: resolvedPatientId || undefined,
        patient_name: profile?.name || undefined,
      });
      await AppStorage.setLastAppointment(appointmentData);
      Alert.alert(
        isPriorityFlow || reason === 'Priority Consultation' ? 'Priority Request Sent Live' : (t.requestSaved || 'Request Saved'),
        isPriorityFlow || reason === 'Priority Consultation'
          ? 'Your priority consultation request has been dispatched live to your attending physician in the clinic portal.'
          : (t.appointmentBookedAlert || 'Your appointment request has been scheduled in the clinic triage queue.'),
        [{ text: t.done || 'Done', onPress: () => navigation.goBack() }]
      );
    } catch (err: any) {
      const status = err?.response?.status;
      if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        Alert.alert('Request Rejected', extractApiErrorMessage(err, 'Please review your appointment details and try again.'));
        return;
      }
      await OfflineSyncQueue.enqueueAppointment({
        userEmail: profile?.email || null,
        patientIdentifier: resolvedPatientId || undefined,
        patientName: profile?.name || undefined,
        reason,
        preferredDate: date,
        preferredTime,
        notes,
      });
      await AppStorage.setLastAppointment(appointmentData);
      Alert.alert(
        'Queued for Auto-Sync',
        'Could not reach the clinic server right now. Your appointment request is queued on your phone and will transmit automatically when connection returns (or tap "Sync Now" on Home). If urgent, contact your clinic directly.',
        [{ text: t.done || 'Done', onPress: () => navigation.goBack() }]
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: Math.max(insets.top + 8, 20),
          paddingBottom: Math.max(insets.bottom + 24, 36),
        },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <TouchableOpacity
        style={styles.back}
        onPress={() => navigation.goBack()}
        activeOpacity={0.75}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      >
        <View style={styles.backIconBox}>
          <Ionicons name="chevron-back" size={20} color={Colors.primaryTeal} />
        </View>
        <Text style={styles.backText}>{t.cancel || 'Back'}</Text>
      </TouchableOpacity>

      <Text style={styles.title}>{t.bookAppointment || 'Book Appointment'}</Text>
      <Text style={styles.subtitle}>
        Create a request for clinical review. Scheduling is automatically coordinated with your primary clinic.
      </Text>

      <Text style={styles.label}>{t.reasonForVisit || 'Reason for Visit'}</Text>
      <View style={styles.chips}>
        {reasons.map((item) => (
          <TouchableOpacity
            key={item.key}
            style={[styles.chip, reason === item.key && styles.active]}
            onPress={() => setReason(item.key)}
            activeOpacity={0.75}
          >
            <Text style={[styles.chipText, reason === item.key && styles.activeText]}>{item.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={styles.label}>Preferred Visit Date</Text>
      <View style={styles.chips}>
        {presetDates.map((item) => (
          <TouchableOpacity
            key={item.label}
            style={[styles.chip, date === item.value && styles.active]}
            onPress={() => setDate(item.value)}
            activeOpacity={0.75}
          >
            <Ionicons
              name="calendar-outline"
              size={14}
              color={date === item.value ? Colors.primaryDark : Colors.textSecondary}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.chipText, date === item.value && styles.activeText]}>
              {item.label} ({item.value.slice(5)})
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <IsoDatePickerField
        label={t.customPreferredDate || 'Custom Preferred Date'}
        value={date}
        onChange={setDate}
        placeholder="YYYY-MM-DD"
        allowFuture={true}
        minimumDate={new Date()}
      />

      <Text style={styles.label}>{t.preferredTimeWindow || 'Preferred Time Window'}</Text>
      <View style={styles.chips}>
        {TIME_SLOTS.map((slot) => (
          <TouchableOpacity
            key={slot}
            style={[styles.chip, preferredTime === slot && styles.active]}
            onPress={() => setPreferredTime(slot)}
            activeOpacity={0.75}
          >
            <Ionicons
              name="time-outline"
              size={14}
              color={preferredTime === slot ? Colors.primaryDark : Colors.textSecondary}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.chipText, preferredTime === slot && styles.activeText]}>{slot}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={styles.label}>{t.clinicalNotesLabel || 'Clinical Notes / Symptoms'}</Text>
      <TextInput
        style={[styles.input, { height: 100, paddingTop: 12 }]}
        value={notes}
        onChangeText={setNotes}
        multiline
        textAlignVertical="top"
        placeholder={t.clinicalNotesPlaceholder || t.symptomsField || 'Anything the clinic should know about your symptoms'}
        placeholderTextColor={Colors.textMuted}
      />

      <TouchableOpacity style={styles.button} disabled={busy} onPress={submit} activeOpacity={0.85}>
        <Text style={styles.buttonText}>
          {busy ? (t.savingAppointment || 'Saving...') : (t.confirmAppointmentBtn || 'Submit Appointment Request')}
        </Text>
      </TouchableOpacity>

      {myAppointments.length > 0 && (
        <View style={styles.myApptsSection}>
          <Text style={styles.label}>Your Recent Clinic Requests</Text>
          {myAppointments.map((apt) => {
            const st = String(apt.status || 'REQUESTED').toUpperCase();
            const badgeBg =
              st === 'QUEUED OFFLINE'
                ? '#E0F2FE'
                : st === 'RESCHEDULED'
                ? '#E0F2FE'
                : st === 'CONFIRMED'
                ? '#DCFCE7'
                : st === 'COMPLETED'
                ? '#CCFBF1'
                : st === 'CANCELLED'
                ? '#FEE2E2'
                : '#FEF3C7';
            const badgeFg =
              st === 'QUEUED OFFLINE'
                ? '#0369A1'
                : st === 'RESCHEDULED'
                ? '#0369A1'
                : st === 'CONFIRMED'
                ? '#15803D'
                : st === 'COMPLETED'
                ? '#0F766E'
                : st === 'CANCELLED'
                ? '#B91C1C'
                : '#B45309';
            return (
              <View key={String(apt.id)} style={styles.apptCard}>
                <View style={styles.apptCardTop}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.apptReason}>{apt.reason}</Text>
                    <Text style={styles.apptDate}>
                      {apt.preferredDate}{apt.preferredTime ? ` · ${apt.preferredTime}` : ''}
                    </Text>
                  </View>
                  <View style={[styles.statusBadge, { backgroundColor: badgeBg }]}>
                    <Text style={[styles.statusBadgeText, { color: badgeFg }]}>{st}</Text>
                  </View>
                </View>
                {apt.isQueued ? (
                  <View>
                    <Text style={styles.queuedHint}>
                      Saved on device — will transmit automatically once connected.
                    </Text>
                    <TouchableOpacity
                      style={styles.cancelApptBtn}
                      disabled={cancellingId === apt.id}
                      onPress={() => handleCancelBooking(apt.id, true)}
                    >
                      <Text style={styles.cancelApptText}>
                        {cancellingId === apt.id ? 'Removing...' : 'Cancel Queued Request'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : st !== 'CANCELLED' && st !== 'COMPLETED' && typeof apt.id === 'number' ? (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                    <TouchableOpacity
                      style={[styles.reschedApptBtn, { flex: 1 }]}
                      onPress={() => openReschedule(apt)}
                    >
                      <Text style={styles.reschedApptText}>{t.rescheduleBtn || 'Reschedule'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.cancelApptBtn, { flex: 1, marginTop: 0 }]}
                      disabled={cancellingId === apt.id}
                      onPress={() => handleCancelBooking(apt.id, false)}
                    >
                      <Text style={styles.cancelApptText}>
                        {cancellingId === apt.id ? 'Cancelling...' : 'Cancel Request'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      <Modal
        visible={Boolean(reschedTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!reschedBusy) setReschedTarget(null);
        }}
      >
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.modalCard}>
            <Text style={[styles.title, { fontSize: 18, marginBottom: 6 }]}>Reschedule Appointment</Text>
            <Text style={[styles.subtitle, { marginBottom: 8 }]}>{reschedTarget?.reason}</Text>
            <IsoDatePickerField
              label="New Preferred Date"
              value={reschedDate}
              onChange={setReschedDate}
              placeholder="YYYY-MM-DD"
              allowFuture={true}
              minimumDate={new Date()}
            />
            <Text style={styles.label}>{t.preferredTimeWindow || 'Preferred Time Window'}</Text>
            <View style={styles.chips}>
              {TIME_SLOTS.map((slot) => (
                <TouchableOpacity
                  key={slot}
                  style={[styles.chip, reschedTime === slot && styles.active]}
                  onPress={() => setReschedTime(slot)}
                >
                  <Text style={[styles.chipText, reschedTime === slot && styles.activeText]}>{slot}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.label}>Notes</Text>
            <TextInput
              style={styles.input}
              value={reschedNotes}
              onChangeText={setReschedNotes}
              placeholder="Reason or instructions"
              placeholderTextColor={Colors.textMuted}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
              <TouchableOpacity
                style={[styles.cancelApptBtn, { flex: 1, marginTop: 0, paddingVertical: 12, backgroundColor: '#F8FAFC', borderColor: Colors.border }]}
                disabled={reschedBusy}
                onPress={() => setReschedTarget(null)}
              >
                <Text style={[styles.cancelApptText, { color: Colors.textSecondary }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, { flex: 1.3, marginTop: 0, height: 44 }]}
                disabled={reschedBusy}
                onPress={submitReschedule}
              >
                <Text style={styles.buttonText}>{reschedBusy ? 'Saving...' : 'Save Reschedule'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { paddingHorizontal: 18 },
  back: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  backIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  backText: { color: Colors.primaryTeal, fontWeight: '800', fontSize: 14 },
  title: { fontSize: 24, fontWeight: '900', color: Colors.textPrimary },
  subtitle: { fontSize: 13, color: Colors.textSecondary, lineHeight: 18, marginTop: 4, marginBottom: 16 },
  label: { fontSize: 12, fontWeight: '800', color: Colors.textSecondary, marginTop: 14, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    backgroundColor: Colors.white,
  },
  active: { backgroundColor: Colors.primaryLight, borderColor: Colors.primaryTeal },
  chipText: { color: Colors.textSecondary, fontSize: 12, fontWeight: '700' },
  activeText: { color: Colors.primaryDark },
  input: {
    height: 48,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 11,
    backgroundColor: Colors.white,
    paddingHorizontal: 14,
    fontSize: 14,
    color: Colors.textPrimary,
  },
  button: {
    height: 52,
    borderRadius: 13,
    backgroundColor: Colors.primaryTeal,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
    shadowColor: Colors.primaryTeal,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 3,
  },
  buttonText: { color: Colors.white, fontWeight: '900', fontSize: 15 },
  myApptsSection: { marginTop: 22 },
  apptCard: {
    backgroundColor: Colors.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 12,
    marginBottom: 10,
  },
  apptCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  apptReason: { fontSize: 13.5, fontWeight: '800', color: Colors.textPrimary },
  apptDate: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary, marginTop: 3 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  statusBadgeText: { fontSize: 11, fontWeight: '900' },
  cancelApptBtn: {
    marginTop: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
  },
  cancelApptText: { fontSize: 12, fontWeight: '800', color: '#B91C1C' },
  reschedApptBtn: {
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BAE6FD',
    backgroundColor: '#F0F9FF',
    alignItems: 'center',
  },
  reschedApptText: { fontSize: 12, fontWeight: '800', color: '#0369A1' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    backgroundColor: Colors.white,
    borderRadius: 18,
    padding: 18,
  },
  queuedHint: { fontSize: 11, fontWeight: '600', color: '#0369A1', marginTop: 8 },
});

export default AppointmentScreen;
