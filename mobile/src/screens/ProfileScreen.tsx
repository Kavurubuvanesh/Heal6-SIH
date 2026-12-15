import React, { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { MainTabParamList, RootStackParamList, ROUTES } from '../navigation/routes';
import { useApp } from '../context/AppContext';
import { AppStorage, Language } from '../services/appStorage';
import { getDictionary } from '../constants/i18n';
import { UserProfile } from '../types/profile.types';
import { AuthService } from '../api/authService';
import { OfflineStorage } from '../services/offlineStorage';
import { OfflineSyncQueue } from '../services/offlineSyncQueue';

import { IsoDatePickerField } from '../components/common/IsoDatePickerField';
import { extractApiErrorMessage } from '../utils/errorFormat';

type Props = BottomTabScreenProps<MainTabParamList, 'Profile'>;

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const GENDER_OPTIONS = ['Male', 'Female', 'Other', 'Prefer not to say'];

function computeExactAgeFromIso(iso: string): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const today = new Date();
  let age = today.getFullYear() - y;
  const mDiff = today.getMonth() - (m - 1);
  if (mDiff < 0 || (mDiff === 0 && today.getDate() < d)) {
    age -= 1;
  }
  return age >= 0 && age <= 120 ? age : null;
}

const defaults: UserProfile = {
  name: '',
  age: '',
  gender: '',
  dateOfBirth: '',
  heightCm: '',
  weightKg: '',
  bloodGroup: '',
  diabetesType: 'type2',
  diabetesDurationYears: '',
  hba1c: '',
  previousUlcer: false,
  symptoms: '',
  allergies: '',
  phone: '',
  emergencyContact: '',
};

export const ProfileScreen = ({ navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { language, setLanguage, profile, setProfile, refreshProfile, signOut } = useApp();
  const t = getDictionary(language);
  const [draft, setDraft] = useState<UserProfile>(profile || defaults);
  const [saving, setSaving] = useState(false);
  const isDirtyRef = useRef(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    refreshProfile();
  }, []);

  useEffect(() => {
    if (profile && !isDirtyRef.current) {
      setDraft({ ...defaults, ...profile });
    }
  }, [profile]);

  const update = (key: keyof UserProfile, value: any) => {
    isDirtyRef.current = true;
    setDraft((p) => ({ ...p, [key]: value }));
  };

  const save = async () => {
    if (saving) return;
    if (!draft.name || !draft.name.trim()) {
      Alert.alert('Missing Name', 'Please enter your full name before saving.');
      return;
    }
    if (!draft.age || !draft.age.trim()) {
      Alert.alert('Missing Age', 'Please enter your age (1–120) before saving.');
      return;
    }
    const parsedAge = Number(draft.age.trim());
    if (!Number.isFinite(parsedAge) || parsedAge < 1 || parsedAge > 120) {
      Alert.alert('Invalid Age', 'Please enter a valid age between 1 and 120.');
      return;
    }
    if (draft.heightCm && draft.heightCm.trim()) {
      const h = Number(draft.heightCm.trim());
      if (!Number.isFinite(h) || h < 50 || h > 250) {
        Alert.alert('Invalid Height', 'Please enter height in cm between 50 and 250.');
        return;
      }
    }
    if (draft.weightKg && draft.weightKg.trim()) {
      const w = Number(draft.weightKg.trim());
      if (!Number.isFinite(w) || w < 15 || w > 300) {
        Alert.alert('Invalid Weight', 'Please enter weight in kg between 15 and 300.');
        return;
      }
    }
    if (draft.diabetesDurationYears && draft.diabetesDurationYears.trim()) {
      const dur = Number(draft.diabetesDurationYears.trim());
      const maxDur = Math.min(100, parsedAge);
      if (!Number.isFinite(dur) || dur < 0 || dur > maxDur) {
        Alert.alert('Invalid Duration', `Diabetes duration must be between 0 and ${maxDur} years.`);
        return;
      }
    }
    if (draft.hba1c && draft.hba1c.trim() && draft.hba1c.trim().toLowerCase() !== 'not recorded') {
      const numVal = Number(draft.hba1c.replace('%', '').trim());
      if (!Number.isFinite(numVal) || numVal < 3.0 || numVal > 20.0) {
        Alert.alert('Invalid HbA1c', 'Please enter HbA1c percentage between 3.0 and 20.0 (e.g. 7.4%).');
        return;
      }
    }
    if (draft.phone && draft.phone.trim()) {
      const digits = draft.phone.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) {
        Alert.alert('Invalid Phone', 'Please enter a valid phone number (7–15 digits).');
        return;
      }
    }
    setSaving(true);
    try {
      const saved = await AuthService.saveProfile(draft);
      isDirtyRef.current = false;
      setProfile(saved);
      await AppStorage.setProfile(saved);
      Alert.alert('Saved', 'Profile details updated.');
    } catch (e: any) {
      Alert.alert('Save failed', extractApiErrorMessage(e, 'Could not update profile.'));
    } finally {
      setSaving(false);
    }
  };

  const logout = async () => {
    await AuthService.logout();
    await signOut();
    const root = navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();
    root?.replace(ROUTES.AUTH);
  };

  const confirmDeleteAccount = () => {
    Alert.alert(
      'Delete Account & Clinical Data?',
      'This will permanently erase your account, profile, screening reports, photos, and appointments from the Heal6 server. This action cannot be undone.',
      [
        { text: t.cancel || 'Cancel', style: 'cancel' },
        {
          text: 'Delete Permanently',
          style: 'destructive',
          onPress: async () => {
            setDeleting(true);
            try {
              const deletedEmail = profile?.email || draft.email || null;
              await AuthService.deleteAccount();
              await Promise.all([
                OfflineStorage.clearUserAssessments(deletedEmail).catch(() => {}),
                OfflineSyncQueue.clearAllForUser(deletedEmail).catch(() => {}),
              ]);
              await signOut();
              const root = navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();
              root?.replace(ROUTES.AUTH);
            } catch (e: any) {
              Alert.alert('Deletion Failed', extractApiErrorMessage(e, 'Could not delete account right now. Please try again.'));
            } finally {
              setDeleting(false);
            }
          },
        },
      ]
    );
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <ScrollView
      style={styles.container}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: Math.max(insets.top + 6, 18),
          paddingBottom: 110 + insets.bottom,
        },
      ]}
    >
      {/* Profile Avatar Header */}
      <View style={styles.avatarSection}>
        <View style={styles.avatarCircle}>
          <Text style={styles.avatarInitials}>
            {(draft.name || 'U').split(' ').map((w: string) => w[0]).slice(0, 2).join('').toUpperCase()}
          </Text>
        </View>
        <Text style={styles.avatarName}>{draft.name || 'Your Name'}</Text>
        <Text style={styles.avatarSub}>{t.settingsSubtitle || 'Manage your clinical profile and account.'}</Text>
      </View>

      {/* Language Selector */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t.language}</Text>
        <View style={styles.langRow}>
          {(['english', 'hindi', 'odia'] as Language[]).map((lang) => (
            <TouchableOpacity
              key={lang}
              onPress={() => setLanguage(lang)}
              style={[styles.langBtn, language === lang && styles.langActive]}
              activeOpacity={0.8}
            >
              <Text style={[styles.langText, language === lang && styles.langActiveText]}>
                {lang === 'english' ? 'English' : lang === 'hindi' ? 'हिन्दी' : 'ଓଡ଼ିଆ'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Clinical Profile Details */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t.profileDetails}</Text>

        <Field label={t.name} value={draft.name} onChange={(v: string) => update('name', v)} />
        <Field
          label={t.age}
          value={draft.age}
          onChange={(v: string) => update('age', v)}
          keyboardType="numeric"
        />
        <Text style={styles.label}>{t.gender}</Text>
        <View style={styles.chips}>
          {GENDER_OPTIONS.map((g) => {
            const isSelected = draft.gender === g;
            return (
              <TouchableOpacity
                key={g}
                onPress={() => update('gender', isSelected ? '' : g)}
                style={[styles.chip, isSelected && styles.chipActive]}
                activeOpacity={0.75}
              >
                <Text style={[styles.chipText, isSelected && styles.chipTextActive]}>{g}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <IsoDatePickerField
          label={t.dob}
          value={draft.dateOfBirth}
          onChange={(v: string) => {
            update('dateOfBirth', v);
            const exactAge = computeExactAgeFromIso(v);
            if (exactAge !== null) {
              update('age', String(exactAge));
            }
          }}
        />

        <View style={styles.row}>
          <Field
            label={t.height}
            value={draft.heightCm}
            onChange={(v: string) => update('heightCm', v)}
            keyboardType="numeric"
            style={{ flex: 1, marginRight: 5 }}
          />
          <Field
            label={t.weight}
            value={draft.weightKg}
            onChange={(v: string) => update('weightKg', v)}
            keyboardType="numeric"
            style={{ flex: 1, marginLeft: 5 }}
          />
        </View>

        {/* Blood Group Chips Selector */}
        <Text style={styles.label}>{t.bloodGroup}</Text>
        <View style={styles.chips}>
          {BLOOD_GROUPS.map((bg) => {
            const isSelected = draft.bloodGroup === bg;
            return (
              <TouchableOpacity
                key={bg}
                onPress={() => update('bloodGroup', isSelected ? '' : bg)}
                style={[styles.chip, isSelected && styles.chipActive]}
                activeOpacity={0.75}
              >
                <Text style={[styles.chipText, isSelected && styles.chipTextActive]}>{bg}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Diabetes Type Chips */}
        <Text style={styles.label}>{t.diabetesType}</Text>
        <View style={styles.chips}>
          {[
            ['type1', 'Type 1'],
            ['type2', 'Type 2'],
            ['gestational', 'Gestational'],
            ['other', 'Other'],
            ['not_sure', 'Not sure'],
          ].map(([v, l]) => (
            <TouchableOpacity
              key={v}
              onPress={() => update('diabetesType', v)}
              style={[styles.chip, draft.diabetesType === v && styles.chipActive]}
              activeOpacity={0.75}
            >
              <Text style={[styles.chipText, draft.diabetesType === v && styles.chipTextActive]}>
                {l}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <Field
          label={t.diabetesDuration}
          value={draft.diabetesDurationYears}
          onChange={(v: string) => update('diabetesDurationYears', v)}
          keyboardType="numeric"
        />

        <Field
          label={t.latestHba1cLabel || 'Latest HbA1c (%)'}
          value={draft.hba1c || ''}
          onChange={(v: string) => update('hba1c', v)}
          placeholder="e.g. 7.4%"
        />

        {/* Previous Ulcer Switch */}
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{t.previousUlcer}</Text>
            <Text style={styles.helper}>Use this to add context to future reports.</Text>
          </View>
          <Switch
            value={draft.previousUlcer}
            onValueChange={(v: boolean) => update('previousUlcer', v)}
            trackColor={{ false: Colors.disabled, true: Colors.primaryLight }}
            thumbColor={draft.previousUlcer ? Colors.primaryTeal : Colors.white}
          />
        </View>

        <Field
          label={t.symptomsField}
          value={draft.symptoms}
          onChange={(v: string) => update('symptoms', v)}
          multiline
          placeholder="Anything the clinic should know"
        />
        <Field
          label={t.allergies}
          value={draft.allergies}
          onChange={(v: string) => update('allergies', v)}
        />
        <Field
          label={t.phone}
          value={draft.phone}
          onChange={(v: string) => update('phone', v)}
          keyboardType="phone-pad"
        />
        <Field
          label={t.emergencyContact}
          value={draft.emergencyContact}
          onChange={(v: string) => update('emergencyContact', v)}
        />

        <TouchableOpacity
          style={[styles.saveBtn, saving && { opacity: 0.7 }]}
          onPress={save}
          disabled={saving}
          activeOpacity={0.85}
        >
          <Ionicons name="save-outline" size={18} color={Colors.white} />
          <Text style={styles.saveText}>{saving ? 'Saving...' : t.saveChanges}</Text>
        </TouchableOpacity>
      </View>

      {/* Privacy & Data Rights */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Privacy & Data Rights</Text>
        <TouchableOpacity
          style={styles.policyBtn}
          onPress={() => setPrivacyOpen(true)}
          activeOpacity={0.85}
        >
          <Ionicons name="shield-checkmark-outline" size={19} color={Colors.primaryDark} />
          <Text style={styles.policyText}>Privacy Policy & Screening Notice</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.deleteBtn}
          disabled={deleting}
          onPress={confirmDeleteAccount}
          activeOpacity={0.85}
        >
          <Ionicons name="trash-outline" size={19} color="#B91C1C" />
          <Text style={styles.deleteText}>
            {deleting ? 'Deleting Account...' : 'Delete My Account & All Data'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Account / Logout */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Account</Text>
        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={() =>
            Alert.alert(t.logout, 'Are you sure you want to log out?', [
              { text: t.cancel, style: 'cancel' },
              { text: t.logout, style: 'destructive', onPress: logout },
            ])
          }
          activeOpacity={0.85}
        >
          <Ionicons name="log-out-outline" size={20} color={Colors.danger} />
          <Text style={styles.logoutText}>{t.logout}</Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={privacyOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setPrivacyOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.sectionTitle}>Privacy Policy & Clinical Notice</Text>
            <ScrollView style={{ maxHeight: 300, marginBottom: 14 }}>
              <Text style={styles.modalBody}>
                • Screening Aid Only: Heal6 is a visual triage and clinical communication tool — never a replacement for an in-person medical diagnosis or emergency care.{'\n\n'}
                • Secure Storage: Your login credentials are protected in device secure storage, and report images/PDFs require signed access tokens.{'\n\n'}
                • Clinician Access & Audit Trail: Only authenticated clinic staff can review your submitted screenings, and all chart reviews and exports are logged.{'\n\n'}
                • Full Data Deletion: Use "Delete My Account & All Data" at any time to permanently erase your account, profile, screening history, appointments, and stored scan files.
              </Text>
            </ScrollView>
            <TouchableOpacity style={styles.saveBtn} onPress={() => setPrivacyOpen(false)}>
              <Text style={styles.saveText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
    </KeyboardAvoidingView>
  );
};

const Field = ({ label, value, onChange, keyboardType, multiline, placeholder, style }: any) => (
  <View style={style}>
    <Text style={styles.label}>{label}</Text>
    <TextInput
      style={[styles.input, multiline && styles.multiline]}
      value={value}
      onChangeText={onChange}
      keyboardType={keyboardType}
      multiline={multiline}
      placeholder={placeholder}
      placeholderTextColor={Colors.textMuted}
      textAlignVertical={multiline ? 'top' : 'center'}
    />
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 30 },
  title: { fontSize: 24, fontWeight: '900', color: Colors.textPrimary },
  subtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 4, marginBottom: 12 },
  avatarSection: {
    alignItems: 'center',
    paddingVertical: 20,
    marginBottom: 8,
  },
  avatarCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: Colors.primaryTeal,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    shadowColor: Colors.primaryTeal,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  avatarInitials: {
    fontSize: 26,
    fontWeight: '900',
    color: Colors.white,
    letterSpacing: 1,
  },
  avatarName: {
    fontSize: 20,
    fontWeight: '900',
    color: Colors.textPrimary,
    marginBottom: 4,
  },
  avatarSub: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
    maxWidth: 260,
  },
  card: {
    backgroundColor: Colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 15,
    marginBottom: 12,
  },
  sectionTitle: { fontSize: 16, fontWeight: '900', color: Colors.textPrimary, marginBottom: 8 },
  langRow: { flexDirection: 'row', gap: 8 },
  langBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 11,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
  },
  langActive: { backgroundColor: Colors.primaryLight, borderColor: Colors.primaryTeal },
  langText: { fontSize: 13, color: Colors.textSecondary, fontWeight: '700' },
  langActiveText: { color: Colors.primaryDark, fontWeight: '800' },
  label: { fontSize: 11, fontWeight: '800', color: Colors.textSecondary, marginTop: 11, marginBottom: 5 },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    backgroundColor: '#FBFDFE',
    paddingHorizontal: 12,
    color: Colors.textPrimary,
  },
  multiline: { height: 80, paddingTop: 12 },
  row: { flexDirection: 'row' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
  },
  chipActive: { backgroundColor: Colors.primaryLight, borderColor: Colors.primaryTeal },
  chipText: { fontSize: 11, color: Colors.textSecondary, fontWeight: '700' },
  chipTextActive: { color: Colors.primaryDark, fontWeight: '900' },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  helper: { fontSize: 11.5, color: Colors.textMuted, marginTop: 3 },
  saveBtn: {
    height: 50,
    borderRadius: 12,
    backgroundColor: Colors.primaryTeal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 20,
  },
  saveText: { color: Colors.white, fontWeight: '900' },
  logoutBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#FFF4F4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  logoutText: { color: Colors.danger, fontWeight: '900' },
  policyBtn: {
    height: 46,
    borderRadius: 12,
    backgroundColor: Colors.primaryLight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 10,
  },
  policyText: { color: Colors.primaryDark, fontWeight: '800', fontSize: 13 },
  deleteBtn: {
    height: 46,
    borderRadius: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  deleteText: { color: '#B91C1C', fontWeight: '900', fontSize: 13 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: Colors.white,
    borderRadius: 20,
    padding: 20,
    maxHeight: '80%',
  },
  modalBody: { fontSize: 13, lineHeight: 20, color: Colors.textSecondary },
});

export default ProfileScreen;
