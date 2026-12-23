import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidPressable } from '../components/fluid';
import { FluidColors, FluidRadii, FluidShadows, MIN_TOUCH_TARGET } from '../theme/fluidTokens';
import { Heal6Logo } from '../components/common/Heal6Logo';
import { AuthService } from '../api/authService';
import { AppStorage } from '../services/appStorage';
import { UserProfile } from '../types/profile.types';
import { RootStackParamList, ROUTES } from '../navigation/routes';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';
import { IsoDatePickerField } from '../components/common/IsoDatePickerField';
import { extractApiErrorMessage } from '../utils/errorFormat';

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

const blank: UserProfile = {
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

type Props = NativeStackScreenProps<RootStackParamList, 'ProfileSetup'>;

export const ProfileSetupScreen = ({ navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { language, profile: ctxProfile, setProfile: setCtxProfile, signOut } = useApp();
  const t = getDictionary(language);
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState<UserProfile>(() => ({
    ...blank,
    ...(ctxProfile || {}),
  }));

  useEffect(() => {
    let mounted = true;
    AppStorage.getProfile().then((stored) => {
      if (mounted && stored) {
        setProfile((prev) => {
          const merged: UserProfile = { ...blank, ...stored };
          (Object.keys(prev) as Array<keyof UserProfile>).forEach((k) => {
            const val = prev[k];
            if (typeof val === 'string' ? val.trim().length > 0 : val !== undefined && val !== null) {
              if (k === 'diabetesType' && val === 'type2' && stored.diabetesType && stored.diabetesType !== 'type2') {
                return;
              }
              if (k === 'previousUlcer' && val === false && stored.previousUlcer === true) {
                return;
              }
              (merged as any)[k] = val;
            }
          });
          return merged;
        });
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const update = (key: keyof UserProfile, value: any) =>
    setProfile((p) => ({ ...p, [key]: value }));

  const save = async () => {
    if (saving) return;
    if (!profile.name.trim() || !profile.age.trim()) {
      return Alert.alert('Missing details', 'Please enter your full name and age to personalize your screening reports.');
    }
    const parsedAge = Number(profile.age.trim());
    if (!Number.isFinite(parsedAge) || parsedAge < 1 || parsedAge > 120) {
      return Alert.alert('Invalid Age', 'Please enter a valid age between 1 and 120.');
    }
    if (profile.heightCm?.trim()) {
      const h = Number(profile.heightCm.trim());
      if (!Number.isFinite(h) || h < 50 || h > 250) {
        return Alert.alert('Invalid Height', 'Please enter height in cm between 50 and 250.');
      }
    }
    if (profile.weightKg?.trim()) {
      const w = Number(profile.weightKg.trim());
      if (!Number.isFinite(w) || w < 15 || w > 300) {
        return Alert.alert('Invalid Weight', 'Please enter weight in kg between 15 and 300.');
      }
    }
    if (profile.diabetesDurationYears?.trim()) {
      const dur = Number(profile.diabetesDurationYears.trim());
      if (!Number.isFinite(dur) || dur < 0 || dur > Math.min(100, parsedAge)) {
        return Alert.alert('Invalid Duration', 'Diabetes duration cannot exceed your age or 100 years.');
      }
    }
    if (profile.hba1c?.trim() && profile.hba1c.trim().toLowerCase() !== 'not recorded') {
      const numVal = Number(profile.hba1c.replace('%', '').trim());
      if (!Number.isFinite(numVal) || numVal < 3.0 || numVal > 20.0) {
        return Alert.alert('Invalid HbA1c', 'Please enter HbA1c percentage between 3.0 and 20.0 (e.g. 7.4%).');
      }
    }
    if (profile.phone?.trim()) {
      const digits = profile.phone.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) {
        return Alert.alert('Invalid Phone', 'Please enter a valid phone number (7–15 digits).');
      }
    }
    setSaving(true);
    try {
      const saved = await AuthService.saveProfile(profile);
      await AppStorage.setProfile(saved);
      setCtxProfile(saved);
      navigation.replace(ROUTES.MAIN_APP);
    } catch (error: any) {
      Alert.alert('Save failed', extractApiErrorMessage(error, 'Could not save your profile.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSwitchAccount = async () => {
    if (saving) return;
    try {
      await AuthService.logout();
    } catch {
      // ignore logout network error
    }
    await signOut();
    navigation.replace(ROUTES.AUTH);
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
          paddingTop: Math.max(insets.top + 8, 22),
          paddingBottom: Math.max(insets.bottom + 24, 40),
        },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.topHeaderRow}>
        <Heal6Logo compact />
        <FluidPressable haptic style={styles.switchAcctBtn} onPress={handleSwitchAccount} disabled={saving}>
          <Ionicons name="log-out-outline" size={16} color={Colors.primaryDark} />
          <Text style={styles.switchAcctText} numberOfLines={1}>Sign Out</Text>
        </FluidPressable>
      </View>

      <View style={styles.formCard}>
        <Text style={styles.title}>{t.setupProfileTitle || 'Set up your details'}</Text>
        <Text style={styles.subtitle}>
          {t.setupProfileSubtitle || 'These details are attached to future screening reports and can be modified later in Settings.'}
        </Text>

        <Field label={`${t.name} *`} value={profile.name} onChange={(v: string) => update('name', v)} />
        <Field
          label={`${t.age} *`}
          value={profile.age}
          onChange={(v: string) => update('age', v)}
          keyboardType="numeric"
        />
        <Text style={styles.label}>{t.gender}</Text>
        <View style={styles.chips}>
          {GENDER_OPTIONS.map((g) => {
            const isSelected = profile.gender === g;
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
          value={profile.dateOfBirth}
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
            value={profile.heightCm}
            onChange={(v: string) => update('heightCm', v)}
            keyboardType="numeric"
            style={{ flex: 1, marginRight: 6 }}
          />
          <Field
            label={t.weight}
            value={profile.weightKg}
            onChange={(v: string) => update('weightKg', v)}
            keyboardType="numeric"
            style={{ flex: 1, marginLeft: 6 }}
          />
        </View>

        {/* Blood Group Chips */}
        <Text style={styles.label}>{t.bloodGroup}</Text>
        <View style={styles.chips}>
          {BLOOD_GROUPS.map((bg) => {
            const isSelected = profile.bloodGroup === bg;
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
              style={[styles.chip, profile.diabetesType === v && styles.chipActive]}
            >
              <Text style={[styles.chipText, profile.diabetesType === v && styles.chipTextActive]}>
                {l}
              </Text>
            </FluidPressable>
          ))}
        </View>

        <Field
          label={t.diabetesDuration}
          value={profile.diabetesDurationYears}
          onChange={(v: string) => update('diabetesDurationYears', v)}
          keyboardType="numeric"
        />

        <Field
          label={t.latestHba1cLabel || 'Latest HbA1c (%)'}
          value={profile.hba1c || ''}
          onChange={(v: string) => update('hba1c', v)}
          placeholder="e.g. 7.4%"
        />

        <Text style={styles.label}>{t.previousUlcer}</Text>
        <View style={styles.chips}>
          <FluidPressable
            haptic
            onPress={() => update('previousUlcer', true)}
            style={[styles.chip, profile.previousUlcer && styles.chipActive]}
          >
            <Text style={[styles.chipText, profile.previousUlcer && styles.chipTextActive]}>Yes</Text>
          </FluidPressable>
          <FluidPressable
            haptic
            onPress={() => update('previousUlcer', false)}
            style={[styles.chip, !profile.previousUlcer && styles.chipActive]}
          >
            <Text style={[styles.chipText, !profile.previousUlcer && styles.chipTextActive]}>No</Text>
          </FluidPressable>
        </View>

        <Field
          label={t.symptomsField}
          value={profile.symptoms}
          onChange={(v: string) => update('symptoms', v)}
          multiline
          placeholder="Anything the clinic should know about your symptoms"
        />
        <Field
          label={t.allergies}
          value={profile.allergies}
          onChange={(v: string) => update('allergies', v)}
          placeholder="None / list"
        />
        <Field
          label={t.phone}
          value={profile.phone}
          onChange={(v: string) => update('phone', v)}
          keyboardType="phone-pad"
        />
        <Field
          label={t.emergencyContact}
          value={profile.emergencyContact}
          onChange={(v: string) => update('emergencyContact', v)}
        />

        <FluidPressable
          haptic
          style={[styles.save, saving && { opacity: 0.7 }]}
          onPress={save}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator color={Colors.white} />
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="checkmark-circle" size={18} color={Colors.accentMint} />
              <Text style={styles.saveText}>{t.continue || 'Save Profile & Continue'}</Text>
            </View>
          )}
        </FluidPressable>
      </View>
    </ScrollView>
      </KeyboardAvoidingView>
    </AmbientCanvas>
  );
};

const Field = ({ label, value, onChange, placeholder, keyboardType, multiline, style }: any) => (
  <View style={style}>
    <Text style={styles.label}>{label}</Text>
    <TextInput
      style={[styles.input, multiline && styles.multiline]}
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={Colors.textMuted}
      keyboardType={keyboardType}
      multiline={multiline}
      textAlignVertical={multiline ? 'top' : 'center'}
    />
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 18, paddingBottom: 40 },
  topHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 16 },
  formCard: {
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: 24,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    padding: 20,
    ...FluidShadows.card,
  },
  switchAcctBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    backgroundColor: FluidColors.buttonSurface,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
    minHeight: 40,
  },
  switchAcctText: { fontSize: 12.5, fontWeight: '800', color: Colors.primaryDark },
  title: { color: Colors.primaryDark, fontSize: 24, fontWeight: '800', letterSpacing: -0.4 },
  subtitle: { color: Colors.textSecondary, lineHeight: 20, fontSize: 13, marginTop: 4, marginBottom: 14 },
  label: { fontSize: 11.5, fontWeight: '800', color: Colors.textSecondary, marginBottom: 6, marginTop: 12, letterSpacing: 0.2 },
  input: {
    minHeight: Math.max(48, MIN_TOUCH_TARGET),
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 14,
    paddingHorizontal: 14,
    color: Colors.primaryDark,
    fontSize: 14,
  },
  multiline: { minHeight: 84, paddingTop: 12, paddingBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    backgroundColor: FluidColors.buttonSurface,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 20,
    maxWidth: '100%',
    minHeight: 40,
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: '#EDF7F6', borderColor: Colors.primaryTeal, borderWidth: 1.5 },
  chipText: { color: Colors.textSecondary, fontSize: 12.5, fontWeight: '700', flexShrink: 1 },
  chipTextActive: { color: Colors.primaryDark, fontWeight: '800' },
  save: {
    marginTop: 24,
    minHeight: 52,
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: FluidRadii.buttonLg,
    backgroundColor: Colors.primaryTeal,
    alignItems: 'center',
    justifyContent: 'center',
    ...FluidShadows.buttonPrimary,
  },
  saveText: { color: Colors.white, fontWeight: '800', fontSize: 15 },
});

export default ProfileSetupScreen;
