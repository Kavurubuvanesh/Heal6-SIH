import React, { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidModal, FluidModalHeader, FluidPressable, FluidTabs } from '../components/fluid';
import { FLUID_TAB_BAR_CLEARANCE, FluidColors, FluidRadii, FluidShadows, FluidTypography } from '../theme/fluidTokens';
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
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [noticeModal, setNoticeModal] = useState<{ title: string; body: string; isError?: boolean } | null>(null);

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
      setNoticeModal({ title: 'Profile Saved', body: 'Your clinical profile details have been updated and synced securely.' });
    } catch (e: any) {
      setNoticeModal({ title: 'Save Failed', body: extractApiErrorMessage(e, 'Could not update profile.'), isError: true });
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
    setDeleteStep(1);
    setDeleteConfirmText('');
    setDeleteModalOpen(true);
  };

  const executeAccountDeletion = async () => {
    if (deleting || deleteConfirmText.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    try {
      const deletedEmail = profile?.email || draft.email || null;
      await AuthService.deleteAccount();
      await Promise.all([
        OfflineStorage.clearUserAssessments(deletedEmail).catch(() => {}),
        OfflineSyncQueue.clearAllForUser(deletedEmail).catch(() => {}),
      ]);
      setDeleteModalOpen(false);
      await signOut();
      const root = navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();
      root?.replace(ROUTES.AUTH);
    } catch (e: any) {
      setDeleteModalOpen(false);
      setNoticeModal({
        title: 'Deletion Failed',
        body: extractApiErrorMessage(e, 'Could not delete account right now. Please try again.'),
        isError: true,
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AmbientCanvas>
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        style={styles.container}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 8, 18),
            paddingBottom: FLUID_TAB_BAR_CLEARANCE + insets.bottom,
          },
        ]}
      >
      {/* Profile Avatar Header */}
      <View style={styles.avatarSection}>
        <View style={styles.avatarCircle}>
          <Text style={styles.avatarInitials}>
            {(draft.name || 'U')
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .map((w: string) => w[0])
              .slice(0, 2)
              .join('')
              .toUpperCase() || 'U'}
          </Text>
        </View>
        <Text style={styles.avatarName}>{draft.name || 'Your Name'}</Text>
        <Text style={styles.avatarSub}>{t.settingsSubtitle || 'Manage your clinical profile and account.'}</Text>
      </View>

      {/* Language Selector */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t.language}</Text>
        <FluidTabs
          tone="teal"
          activeId={language}
          onChange={(id) => setLanguage(id as Language)}
          tabs={[
            { id: 'english', label: 'English' },
            { id: 'hindi', label: 'हिन्दी' },
            { id: 'odia', label: 'ଓଡ଼ିଆ' },
          ]}
        />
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
              <FluidPressable
                key={g}
                haptic
                onPress={() => update('gender', isSelected ? '' : g)}
                style={[styles.chip, isSelected && styles.chipActive]}
              >
                <Text style={[styles.chipText, isSelected && styles.chipTextActive]}>{g}</Text>
              </FluidPressable>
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
              <FluidPressable
                key={bg}
                haptic
                onPress={() => update('bloodGroup', isSelected ? '' : bg)}
                style={[styles.chip, isSelected && styles.chipActive]}
              >
                <Text style={[styles.chipText, isSelected && styles.chipTextActive]}>{bg}</Text>
              </FluidPressable>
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
            <FluidPressable
              key={v}
              haptic
              onPress={() => update('diabetesType', v)}
              style={[styles.chip, draft.diabetesType === v && styles.chipActive]}
            >
              <Text style={[styles.chipText, draft.diabetesType === v && styles.chipTextActive]}>
                {l}
              </Text>
            </FluidPressable>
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
            <Text style={[styles.label, { marginTop: 0 }]}>{t.previousUlcer}</Text>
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

        <FluidPressable
          haptic
          style={[styles.saveBtn, saving && { opacity: 0.7 }]}
          onPress={save}
          disabled={saving}
        >
          <Ionicons name="save-outline" size={18} color={Colors.accentMint} />
          <Text style={styles.saveText}>{saving ? 'Saving...' : t.saveChanges}</Text>
        </FluidPressable>
      </View>

      {/* Privacy & Data Rights */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Privacy & Data Rights</Text>
        <FluidPressable
          haptic
          style={styles.policyBtn}
          onPress={() => setPrivacyOpen(true)}
        >
          <Ionicons name="shield-checkmark-outline" size={19} color={Colors.primaryDark} />
          <Text style={styles.policyText}>Privacy Policy & Screening Notice</Text>
        </FluidPressable>

        <FluidPressable
          haptic
          style={styles.deleteBtn}
          disabled={deleting}
          onPress={confirmDeleteAccount}
        >
          <Ionicons name="trash-outline" size={19} color="#B91C1C" />
          <Text style={styles.deleteText}>
            {deleting ? 'Deleting Account...' : 'Delete My Account & All Data'}
          </Text>
        </FluidPressable>
      </View>

      {/* Account / Logout */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Account</Text>
        <FluidPressable
          haptic
          style={styles.logoutBtn}
          onPress={() => setLogoutModalOpen(true)}
        >
          <Ionicons name="log-out-outline" size={20} color={Colors.danger} />
          <Text style={styles.logoutText}>{t.logout}</Text>
        </FluidPressable>
      </View>

      <FluidModal
        visible={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
      >
        <FluidModalHeader
          title="Privacy Policy & Clinical Notice"
          subtitle="Your health data rights & security"
          icon="shield-checkmark"
          onClose={() => setPrivacyOpen(false)}
        />
        <View style={styles.modalBodyWrap}>
          <ScrollView style={{ maxHeight: 300, marginBottom: 14 }}>
            <Text style={styles.modalBody}>
              • Screening Aid Only: Heal6 is a visual triage and clinical communication tool — never a replacement for an in-person medical diagnosis or emergency care.{'\n\n'}
              • Secure Storage: Your login credentials are protected in device secure storage, and report images/PDFs require signed access tokens.{'\n\n'}
              • Clinician Access & Audit Trail: Only authenticated clinic staff can review your submitted screenings, and all chart reviews and exports are logged.{'\n\n'}
              • Full Data Deletion: Use "Delete My Account & All Data" at any time to permanently erase your account, profile, screening history, appointments, and stored scan files.
            </Text>
          </ScrollView>
          <FluidPressable haptic style={[styles.saveBtn, { marginTop: 4 }]} onPress={() => setPrivacyOpen(false)}>
            <Text style={styles.saveText}>Close</Text>
          </FluidPressable>
        </View>
      </FluidModal>

      {/* 2-Step Double-Verification Delete Account Modal */}
      <FluidModal
        visible={deleteModalOpen}
        onClose={() => {
          if (!deleting) setDeleteModalOpen(false);
        }}
        avoidKeyboard
      >
        <FluidModalHeader
          title={deleteStep === 1 ? 'Delete Account & Data?' : 'Double Verification Required'}
          subtitle={deleteStep === 1 ? 'Step 1 of 2 · Permanent action' : 'Step 2 of 2 · Confirm deletion'}
          icon="trash-outline"
          iconAccentColor="#FCA5A5"
          closeDisabled={deleting}
          onClose={() => {
            if (!deleting) setDeleteModalOpen(false);
          }}
        />
        <View style={styles.modalBodyWrap}>
          {deleteStep === 1 ? (
            <>
              <View style={{ backgroundColor: '#FEF2F2', borderColor: '#FECACA', borderWidth: 1, borderRadius: 14, padding: 13, marginBottom: 14 }}>
                <Text style={{ fontSize: 12.5, lineHeight: 19, color: '#991B1B', fontWeight: '700' }}>
                  This action permanently erases all of your Heal6 data and cannot be undone:
                </Text>
                <Text style={{ fontSize: 12.5, lineHeight: 20, color: '#7F1D1D', marginTop: 6 }}>
                  • Your account & clinical profile{'\n'}
                  • Every foot screening report, AI analysis & photo{'\n'}
                  • Official PDFs & clinic appointment history
                </Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <FluidPressable
                  haptic
                  containerStyle={{ flex: 1 }}
                  style={styles.policyBtn}
                  onPress={() => setDeleteModalOpen(false)}
                >
                  <Text style={styles.policyText} numberOfLines={1}>Keep Account</Text>
                </FluidPressable>
                <FluidPressable
                  haptic
                  containerStyle={{ flex: 1 }}
                  style={[styles.deleteBtn, { backgroundColor: '#DC2626', borderColor: '#DC2626' }]}
                  onPress={() => setDeleteStep(2)}
                >
                  <Text style={[styles.deleteText, { color: '#FFFFFF' }]} numberOfLines={1}>Continue</Text>
                </FluidPressable>
              </View>
            </>
          ) : (
            <>
              <Text style={{ fontSize: 13, lineHeight: 19, color: Colors.textSecondary, marginBottom: 10 }}>
                To prevent accidental loss of medical records, type <Text style={{ fontWeight: '800', color: '#B91C1C' }}>DELETE</Text> below to confirm permanent account erasure.
              </Text>
              <TextInput
                style={[styles.input, { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2', textAlign: 'center', fontWeight: '800', letterSpacing: 2, marginBottom: 14 }]}
                value={deleteConfirmText}
                onChangeText={setDeleteConfirmText}
                autoCapitalize="characters"
                placeholder="Type DELETE"
                placeholderTextColor="#94A3B8"
                editable={!deleting}
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <FluidPressable
                  haptic
                  containerStyle={{ flex: 0.75 }}
                  style={[styles.policyBtn, { marginBottom: 0 }]}
                  disabled={deleting}
                  onPress={() => setDeleteStep(1)}
                >
                  <Text style={styles.policyText} numberOfLines={1}>Back</Text>
                </FluidPressable>
                <FluidPressable
                  haptic
                  containerStyle={{ flex: 1.25 }}
                  style={[
                    styles.deleteBtn,
                    {
                      backgroundColor: '#DC2626',
                      borderColor: '#DC2626',
                      opacity: deleteConfirmText.trim().toUpperCase() === 'DELETE' && !deleting ? 1 : 0.45,
                    },
                  ]}
                  disabled={deleting || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                  onPress={executeAccountDeletion}
                >
                  <Text style={[styles.deleteText, { color: '#FFFFFF' }]} numberOfLines={1}>
                    {deleting ? 'Deleting...' : 'Delete Permanently'}
                  </Text>
                </FluidPressable>
              </View>
            </>
          )}
        </View>
      </FluidModal>

      {/* Apple Fluid Sign-Out Confirmation Modal */}
      <FluidModal visible={logoutModalOpen} onClose={() => setLogoutModalOpen(false)}>
        <FluidModalHeader
          title={t.logout || 'Sign Out'}
          subtitle="You can sign back in anytime"
          icon="log-out-outline"
          onClose={() => setLogoutModalOpen(false)}
        />
        <View style={styles.modalBodyWrap}>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: Colors.textSecondary, marginBottom: 18 }}>
            Are you sure you want to sign out of your Heal6 account on this device?
          </Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <FluidPressable
              haptic
              containerStyle={{ flex: 1 }}
              style={[styles.policyBtn, { marginBottom: 0 }]}
              onPress={() => setLogoutModalOpen(false)}
            >
              <Text style={styles.policyText}>{t.cancel || 'Cancel'}</Text>
            </FluidPressable>
            <FluidPressable
              haptic
              containerStyle={{ flex: 1 }}
              style={[styles.logoutBtn, { backgroundColor: '#DC2626', borderColor: '#DC2626' }]}
              onPress={() => {
                setLogoutModalOpen(false);
                logout();
              }}
            >
              <Text style={[styles.logoutText, { color: '#FFFFFF' }]}>{t.logout || 'Sign Out'}</Text>
            </FluidPressable>
          </View>
        </View>
      </FluidModal>

      {/* Apple Fluid Save / Error Feedback Modal */}
      <FluidModal visible={Boolean(noticeModal)} onClose={() => setNoticeModal(null)}>
        <FluidModalHeader
          title={noticeModal?.title || 'Notice'}
          icon={noticeModal?.isError ? 'alert-circle-outline' : 'checkmark-circle'}
          iconAccentColor={noticeModal?.isError ? '#FCA5A5' : Colors.accentMint}
          onClose={() => setNoticeModal(null)}
        />
        <View style={styles.modalBodyWrap}>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: Colors.textSecondary, marginBottom: 16 }}>
            {noticeModal?.body}
          </Text>
          <FluidPressable haptic style={[styles.saveBtn, { marginTop: 0 }]} onPress={() => setNoticeModal(null)}>
            <Text style={styles.saveText}>{t.done || 'Done'}</Text>
          </FluidPressable>
        </View>
      </FluidModal>
    </ScrollView>
      </KeyboardAvoidingView>
    </AmbientCanvas>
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
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16, paddingBottom: 112 },
  title: { fontSize: 24, fontWeight: '900', color: Colors.textPrimary },
  subtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 4, marginBottom: 12 },
  avatarSection: {
    alignItems: 'center',
    paddingVertical: 20,
    marginBottom: 8,
  },
  avatarCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: Colors.primaryTeal,
    borderWidth: 2.5,
    borderColor: 'rgba(172, 235, 167, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    shadowColor: '#0F3D44',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 14,
    elevation: 6,
  },
  avatarInitials: {
    fontSize: 26,
    fontWeight: '900',
    color: Colors.accentMint,
    letterSpacing: 1,
  },
  avatarName: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.primaryDark,
    marginBottom: 4,
    letterSpacing: -0.3,
    textAlign: 'center',
    ...FluidTypography.base,
  },
  avatarSub: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
    maxWidth: 260,
  },
  card: {
    backgroundColor: FluidColors.cardSurface,
    borderRadius: 24,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    padding: 18,
    marginBottom: 12,
    ...FluidShadows.card,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: Colors.primaryDark, marginBottom: 10, letterSpacing: -0.2, ...FluidTypography.base },
  label: { fontSize: 11.5, fontWeight: '800', color: Colors.textSecondary, marginTop: 11, marginBottom: 5 },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    paddingHorizontal: 13,
    fontSize: 14,
    color: Colors.primaryDark,
  },
  multiline: { minHeight: 80, paddingTop: 12, paddingBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: 20,
    backgroundColor: FluidColors.buttonSurface,
    maxWidth: '100%',
    minHeight: 40,
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: '#EDF7F6', borderColor: Colors.primaryTeal, borderWidth: 1.5 },
  chipText: { fontSize: 12, color: Colors.textSecondary, fontWeight: '700', flexShrink: 1 },
  chipTextActive: { color: Colors.primaryDark, fontWeight: '800' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 },
  helper: { fontSize: 11.5, color: Colors.textMuted, marginTop: 3 },
  saveBtn: {
    minHeight: 50,
    paddingVertical: 13,
    paddingHorizontal: 20,
    borderRadius: FluidRadii.buttonLg,
    backgroundColor: Colors.primaryTeal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 20,
    ...FluidShadows.buttonPrimary,
  },
  saveText: { color: Colors.white, fontWeight: '800', fontSize: 15 },
  logoutBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: FluidRadii.buttonMd,
    backgroundColor: '#FFF4F4',
    borderWidth: 1,
    borderColor: '#FECACA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    elevation: 0,
  },
  logoutText: { color: Colors.danger, fontWeight: '800', flexShrink: 1, textAlign: 'center', ...FluidTypography.base },
  policyBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: FluidRadii.buttonMd,
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 10,
    elevation: 0,
  },
  policyText: { color: Colors.primaryDark, fontWeight: '800', fontSize: 13.5, flexShrink: 1, textAlign: 'center', ...FluidTypography.base },
  deleteBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: FluidRadii.buttonMd,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    elevation: 0,
  },
  deleteText: { color: '#B91C1C', fontWeight: '800', fontSize: 13.5, flexShrink: 1, textAlign: 'center', ...FluidTypography.base },
  modalBodyWrap: {
    backgroundColor: '#FFFFFF',
    padding: 20,
  },
  modalBody: { fontSize: 13, lineHeight: 20, color: Colors.textSecondary },
});

export default ProfileScreen;
