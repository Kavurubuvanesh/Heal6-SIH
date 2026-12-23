import React, { useState, useEffect, useCallback } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidModal, FluidModalHeader, FluidPressable, MetricBadge } from '../components/fluid';
import { FluidColors, FluidRadii, FluidShadows, FluidTypography, MIN_TOUCH_TARGET } from '../theme/fluidTokens';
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
  const passedReferralCode = route.params?.referralCode || '';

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
  const [cancelTarget, setCancelTarget] = useState<{ id: number | string; isQueued: boolean } | null>(null);
  const [bookingSuccessInfo, setBookingSuccessInfo] = useState<{ title: string; body: string } | null>(null);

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
    setCancelTarget({ id: aptId, isQueued });
  };

  const confirmCancelBooking = async () => {
    if (!cancelTarget) return;
    const { id: aptId, isQueued } = cancelTarget;
    setCancelTarget(null);
    setCancellingId(aptId);
    try {
      if (isQueued) {
        await OfflineSyncQueue.removePendingAppointment(String(aptId), profile?.email || null);
        const updatedList = myAppointments.filter((a) => a.id !== aptId);
        setMyAppointments(updatedList);
        const nextActive = updatedList.find((a) => {
          const st = String(a.status || '').toUpperCase();
          return st !== 'CANCELLED' && st !== 'COMPLETED';
        });
        if (nextActive) {
          await AppStorage.setLastAppointment({
            reason: nextActive.reason,
            date: nextActive.preferredDate,
            preferredTime: nextActive.preferredTime,
            status: String(nextActive.status || 'REQUESTED').toUpperCase(),
            notes: nextActive.notes,
            timestamp: (nextActive as any).createdAt || new Date().toISOString(),
          }).catch(() => {});
        } else {
          await AppStorage.clearLastAppointment().catch(() => {});
        }
      } else {
        await apiClient.delete(`/api/v1/appointments/${aptId}`);
        const updatedList = myAppointments.map((a) =>
          a.id === aptId ? { ...a, status: 'CANCELLED' } : a
        );
        setMyAppointments(updatedList);
        const nextActive = updatedList.find((a) => {
          const st = String(a.status || '').toUpperCase();
          return st !== 'CANCELLED' && st !== 'COMPLETED';
        });
        if (nextActive) {
          await AppStorage.setLastAppointment({
            reason: nextActive.reason,
            date: nextActive.preferredDate,
            preferredTime: nextActive.preferredTime,
            status: String(nextActive.status || 'REQUESTED').toUpperCase(),
            notes: nextActive.notes,
            timestamp: (nextActive as any).createdAt || new Date().toISOString(),
          }).catch(() => {});
        } else {
          await AppStorage.clearLastAppointment().catch(() => {});
        }
      }
    } catch (err: any) {
      Alert.alert('Cancel Failed', extractApiErrorMessage(err, 'Could not reach the clinic server. Please try again.'));
    } finally {
      setCancellingId(null);
    }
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
      await AppStorage.setLastAppointment({
        reason: reschedTarget.reason,
        date: cleanDate,
        preferredTime: reschedTime,
        status: 'RESCHEDULED',
        notes: reschedNotes.trim(),
        timestamp: new Date().toISOString(),
      }).catch(() => {});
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
        referral_code: passedReferralCode || undefined,
      });
      await AppStorage.setLastAppointment({
        ...appointmentData,
        preferredTime,
        status: 'REQUESTED',
      });
      setBookingSuccessInfo({
        title: isPriorityFlow || reason === 'Priority Consultation' ? 'Priority Request Sent Live' : (t.requestSaved || 'Request Saved'),
        body: isPriorityFlow || reason === 'Priority Consultation'
          ? 'Your priority consultation request has been dispatched live to your attending physician in the clinic portal. Any active referral alert has been cleared.'
          : (t.appointmentBookedAlert || 'Your appointment request has been scheduled in the clinic triage queue.'),
      });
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
    <AmbientCanvas>
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        showsVerticalScrollIndicator={false}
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
      <FluidPressable
        haptic
        style={styles.back}
        onPress={() => navigation.goBack()}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      >
        <View style={styles.backIconBox}>
          <Ionicons name="chevron-back" size={20} color={Colors.primaryDark} />
        </View>
        <Text style={styles.backText}>{t.cancel || 'Back'}</Text>
      </FluidPressable>

      <View style={styles.formCard}>
        <Text style={styles.title}>{t.bookAppointment || 'Book Appointment'}</Text>
        <Text style={styles.subtitle}>
          Create a request for clinical review. Scheduling is automatically coordinated with your primary clinic.
        </Text>

        <Text style={styles.label}>{t.reasonForVisit || 'Reason for Visit'}</Text>
        <View style={styles.chips}>
          {reasons.map((item) => (
            <FluidPressable
              key={item.key}
              haptic
              style={[styles.chip, reason === item.key && styles.active]}
              onPress={() => setReason(item.key)}
            >
              <Text style={[styles.chipText, reason === item.key && styles.activeText]}>{item.label}</Text>
            </FluidPressable>
          ))}
        </View>

        <Text style={styles.label}>Preferred Visit Date</Text>
        <View style={styles.chips}>
          {presetDates.map((item) => (
            <FluidPressable
              key={item.label}
              haptic
              style={[styles.chip, date === item.value && styles.active]}
              onPress={() => setDate(item.value)}
            >
              <Ionicons
                name="calendar-outline"
                size={14}
                color={date === item.value ? Colors.primaryDark : Colors.textSecondary}
                style={{ marginRight: 5 }}
              />
              <Text style={[styles.chipText, date === item.value && styles.activeText]}>
                {item.label} ({item.value.slice(5)})
              </Text>
            </FluidPressable>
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
            <FluidPressable
              key={slot}
              haptic
              style={[styles.chip, preferredTime === slot && styles.active]}
              onPress={() => setPreferredTime(slot)}
            >
              <Ionicons
                name="time-outline"
                size={14}
                color={preferredTime === slot ? Colors.primaryDark : Colors.textSecondary}
                style={{ marginRight: 5 }}
              />
              <Text style={[styles.chipText, preferredTime === slot && styles.activeText]}>{slot}</Text>
            </FluidPressable>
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

        <FluidPressable haptic style={styles.button} disabled={busy} onPress={submit}>
          <Ionicons name="calendar-outline" size={18} color={Colors.accentMint} />
          <Text style={styles.buttonText}>
            {busy ? (t.savingAppointment || 'Saving...') : (t.confirmAppointmentBtn || 'Submit Appointment Request')}
          </Text>
        </FluidPressable>
      </View>

      {myAppointments.length > 0 && (
        <View style={styles.myApptsSection}>
          <Text style={styles.sectionHeading}>Your Recent Clinic Requests</Text>
          {myAppointments.map((apt) => {
            const st = String(apt.status || 'REQUESTED').toUpperCase();
            const badgeTone =
              st === 'CONFIRMED'
                ? 'low'
                : st === 'RESCHEDULED' || st === 'QUEUED OFFLINE'
                ? 'info'
                : st === 'COMPLETED'
                ? 'accent'
                : st === 'CANCELLED'
                ? 'critical'
                : 'moderate';
            return (
              <View key={String(apt.id)} style={styles.apptCard}>
                <View style={styles.apptCardTop}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.apptReason}>{apt.reason}</Text>
                    <Text style={styles.apptDate}>
                      {apt.preferredDate}{apt.preferredTime ? ` · ${apt.preferredTime}` : ''}
                    </Text>
                  </View>
                  <MetricBadge label={st} tone={badgeTone} dot />
                </View>
                {apt.isQueued ? (
                  <View>
                    <Text style={styles.queuedHint}>
                      Saved on device — will transmit automatically once connected.
                    </Text>
                    <FluidPressable
                      haptic
                      style={styles.cancelApptBtn}
                      disabled={cancellingId === apt.id}
                      onPress={() => handleCancelBooking(apt.id, true)}
                    >
                      <Text style={styles.cancelApptText}>
                        {cancellingId === apt.id ? 'Removing...' : 'Cancel Queued Request'}
                      </Text>
                    </FluidPressable>
                  </View>
                ) : st !== 'CANCELLED' && st !== 'COMPLETED' && typeof apt.id === 'number' ? (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                    <FluidPressable
                      haptic
                      containerStyle={{ flex: 1 }}
                      style={styles.reschedApptBtn}
                      onPress={() => openReschedule(apt)}
                    >
                      <Text style={styles.reschedApptText}>{t.rescheduleBtn || 'Reschedule'}</Text>
                    </FluidPressable>
                    <FluidPressable
                      haptic
                      containerStyle={{ flex: 1 }}
                      style={[styles.cancelApptBtn, { marginTop: 0 }]}
                      disabled={cancellingId === apt.id}
                      onPress={() => handleCancelBooking(apt.id, false)}
                    >
                      <Text style={styles.cancelApptText}>
                        {cancellingId === apt.id ? 'Cancelling...' : 'Cancel Request'}
                      </Text>
                    </FluidPressable>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      <FluidModal
        visible={Boolean(reschedTarget)}
        onClose={() => {
          if (!reschedBusy) setReschedTarget(null);
        }}
        avoidKeyboard
      >
        <FluidModalHeader
          title="Reschedule Appointment"
          subtitle={reschedTarget?.reason}
          icon="calendar"
          onClose={() => {
            if (!reschedBusy) setReschedTarget(null);
          }}
          closeDisabled={reschedBusy}
        />
        <ScrollView contentContainerStyle={styles.modalBody} keyboardShouldPersistTaps="handled">
          <IsoDatePickerField
            label="New Preferred Date"
            value={reschedDate}
            onChange={setReschedDate}
            placeholder="YYYY-MM-DD"
            allowFuture={true}
            minimumDate={new Date()}
            inlineModal
          />
          <Text style={styles.label}>{t.preferredTimeWindow || 'Preferred Time Window'}</Text>
          <View style={styles.chips}>
            {TIME_SLOTS.map((slot) => (
              <FluidPressable
                key={slot}
                haptic
                style={[styles.chip, reschedTime === slot && styles.active]}
                onPress={() => setReschedTime(slot)}
              >
                <Text style={[styles.chipText, reschedTime === slot && styles.activeText]}>{slot}</Text>
              </FluidPressable>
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
            <FluidPressable
              haptic
              containerStyle={{ flex: 1 }}
              style={[styles.cancelApptBtn, { marginTop: 0, minHeight: 48, backgroundColor: '#F8FCFB', borderColor: 'rgba(18, 70, 78, 0.20)' }]}
              disabled={reschedBusy}
              onPress={() => setReschedTarget(null)}
            >
              <Text style={[styles.cancelApptText, { color: Colors.textSecondary }]}>Cancel</Text>
            </FluidPressable>
            <FluidPressable
              haptic
              containerStyle={{ flex: 1.3 }}
              style={[styles.button, { marginTop: 0, minHeight: 48, paddingHorizontal: 14 }]}
              disabled={reschedBusy}
              onPress={submitReschedule}
            >
              <Text style={[styles.buttonText, { fontSize: 13.5 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                {reschedBusy ? 'Saving...' : 'Save Reschedule'}
              </Text>
            </FluidPressable>
          </View>
        </ScrollView>
      </FluidModal>

      {/* Apple Fluid Cancel Confirmation Modal */}
      <FluidModal visible={Boolean(cancelTarget)} onClose={() => setCancelTarget(null)}>
        <FluidModalHeader
          title={cancelTarget?.isQueued ? 'Remove Queued Request' : 'Cancel Appointment'}
          subtitle={cancelTarget?.isQueued ? 'Offline sync queue' : 'Clinic appointment request'}
          icon="calendar-clear-outline"
          onClose={() => setCancelTarget(null)}
        />
        <View style={styles.modalBody}>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: Colors.textSecondary, marginBottom: 18 }}>
            {cancelTarget?.isQueued
              ? 'Remove this offline appointment request from your device sync queue?'
              : 'Are you sure you want to cancel this clinic appointment request?'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <FluidPressable
              haptic
              containerStyle={{ flex: 1 }}
              style={[styles.reschedApptBtn, { minHeight: 48 }]}
              onPress={() => setCancelTarget(null)}
            >
              <Text style={styles.reschedApptText}>Keep Visit</Text>
            </FluidPressable>
            <FluidPressable
              haptic
              containerStyle={{ flex: 1 }}
              style={[styles.cancelApptBtn, { marginTop: 0, minHeight: 48, backgroundColor: '#DC2626', borderColor: '#DC2626' }]}
              onPress={confirmCancelBooking}
            >
              <Text style={[styles.cancelApptText, { color: '#FFFFFF' }]}>
                {cancelTarget?.isQueued ? 'Remove' : 'Cancel Visit'}
              </Text>
            </FluidPressable>
          </View>
        </View>
      </FluidModal>

      {/* Apple Fluid Booking Success Modal */}
      <FluidModal
        visible={Boolean(bookingSuccessInfo)}
        onClose={() => {
          setBookingSuccessInfo(null);
          navigation.goBack();
        }}
      >
        <FluidModalHeader
          title={bookingSuccessInfo?.title || 'Request Saved'}
          subtitle="Live clinic triage handoff complete"
          icon="checkmark-circle"
          onClose={() => {
            setBookingSuccessInfo(null);
            navigation.goBack();
          }}
        />
        <View style={styles.modalBody}>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: Colors.textSecondary, marginBottom: 18 }}>
            {bookingSuccessInfo?.body}
          </Text>
          <FluidPressable
            haptic
            style={[styles.button, { marginTop: 0, minHeight: 48 }]}
            onPress={() => {
              setBookingSuccessInfo(null);
              navigation.goBack();
            }}
          >
            <Ionicons name="checkmark-circle" size={18} color={Colors.accentMint} />
            <Text style={styles.buttonText}>{t.done || 'Done'}</Text>
          </FluidPressable>
        </View>
      </FluidModal>
    </ScrollView>
      </KeyboardAvoidingView>
    </AmbientCanvas>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { paddingHorizontal: 18 },
  back: { flexDirection: 'row', alignItems: 'center', marginBottom: 14, alignSelf: 'flex-start' },
  backIconBox: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  backText: { color: Colors.primaryDark, fontWeight: '800', fontSize: 14 },
  formCard: {
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: 24,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    padding: 20,
    ...FluidShadows.card,
  },
  title: { fontSize: 24, fontWeight: '900', color: Colors.primaryDark, letterSpacing: -0.4 },
  sectionHeading: { fontSize: 14, fontWeight: '800', color: Colors.primaryDark, marginBottom: 10, letterSpacing: -0.2 },
  subtitle: { fontSize: 13, color: Colors.textSecondary, lineHeight: 19, marginTop: 4, marginBottom: 12 },
  label: { fontSize: 11.5, fontWeight: '800', color: Colors.textSecondary, marginTop: 14, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: 20,
    backgroundColor: FluidColors.buttonSurface,
    maxWidth: '100%',
    minHeight: 40,
  },
  active: { backgroundColor: '#EDF7F6', borderColor: Colors.primaryTeal, borderWidth: 1.5 },
  chipText: { color: Colors.textSecondary, fontSize: 12, fontWeight: '700', flexShrink: 1, ...FluidTypography.tabularNums },
  activeText: { color: Colors.primaryDark, fontWeight: '800' },
  input: {
    minHeight: Math.max(48, MIN_TOUCH_TARGET),
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    paddingHorizontal: 14,
    fontSize: 14,
    color: Colors.primaryDark,
  },
  button: {
    minHeight: 52,
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: FluidRadii.buttonLg,
    backgroundColor: Colors.primaryTeal,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
    ...FluidShadows.buttonPrimary,
  },
  buttonText: { color: Colors.white, fontWeight: '800', fontSize: 15, flexShrink: 1, textAlign: 'center', ...FluidTypography.base },
  myApptsSection: { marginTop: 22 },
  apptCard: {
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: 22,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    padding: 16,
    marginBottom: 10,
    ...FluidShadows.card,
  },
  apptCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  apptReason: { fontSize: 13.5, fontWeight: '800', color: Colors.primaryDark },
  apptDate: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary, marginTop: 3, ...FluidTypography.tabularNums },
  cancelApptBtn: {
    marginTop: 10,
    minHeight: 44,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 0,
  },
  cancelApptText: { fontSize: 12.5, fontWeight: '800', color: '#B91C1C', textAlign: 'center', ...FluidTypography.base },
  reschedApptBtn: {
    minHeight: 44,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.22)',
    backgroundColor: '#EDF7F6',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 0,
  },
  reschedApptText: { fontSize: 12.5, fontWeight: '800', color: Colors.primaryDark, textAlign: 'center', ...FluidTypography.base },
  modalBody: {
    backgroundColor: '#FFFFFF',
    padding: 20,
  },
  queuedHint: { fontSize: 11.5, fontWeight: '600', color: Colors.primaryTeal, marginTop: 8 },
});

export default AppointmentScreen;
