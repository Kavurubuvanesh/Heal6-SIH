import React, { useEffect, useState } from 'react';
import {
  Alert,
  ActivityIndicator,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { Heal6Logo } from '../components/common/Heal6Logo';
import { AuthService } from '../api/authService';
import { AppStorage, Language } from '../services/appStorage';
import { UserProfile } from '../types/profile.types';
import { RootStackParamList, ROUTES } from '../navigation/routes';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';
import { extractApiErrorMessage } from '../utils/errorFormat';

WebBrowser.maybeCompleteAuthSession();

type Nav = NativeStackNavigationProp<RootStackParamList, 'Auth'>;

const isRealOAuthClientId = (val?: string): boolean => {
  if (!val) return false;
  const trimmed = val.trim();
  if (trimmed.length < 12) return false;
  if (trimmed.toUpperCase().startsWith('YOUR_')) return false;
  return true;
};

const GOOGLE_WEB_ID = isRealOAuthClientId(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID)
  ? process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim()
  : undefined;
const GOOGLE_ANDROID_ID = isRealOAuthClientId(process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID)
  ? process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID?.trim()
  : undefined;
const GOOGLE_IOS_ID = isRealOAuthClientId(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID)
  ? process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim()
  : undefined;

const HAS_GOOGLE_OAUTH_FOR_PLATFORM =
  Platform.OS === 'android'
    ? Boolean(GOOGLE_ANDROID_ID)
    : Platform.OS === 'ios'
      ? Boolean(GOOGLE_IOS_ID)
      : Boolean(GOOGLE_WEB_ID);

const isProfileComplete = (profile: UserProfile | null): boolean =>
  Boolean(profile && profile.name?.trim() && profile.age?.trim());

interface GoogleSectionProps {
  busy: boolean;
  consentAccepted: boolean;
  onRequireConsent: () => void;
  onStartBusy: () => void;
  onStopBusy: () => void;
  onAuthenticated: (profile: UserProfile | null, forceSetup: boolean) => void;
}

const GoogleSignInSection: React.FC<GoogleSectionProps> = ({
  busy,
  consentAccepted,
  onRequireConsent,
  onStartBusy,
  onStopBusy,
  onAuthenticated,
}) => {
  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    webClientId: GOOGLE_WEB_ID,
    androidClientId: GOOGLE_ANDROID_ID,
    iosClientId: GOOGLE_IOS_ID,
  });

  useEffect(() => {
    const finishGoogleLogin = async () => {
      if (response?.type !== 'success') return;
      const idToken = response.authentication?.idToken || response.params?.id_token;
      if (!idToken) {
        Alert.alert('Google Login', 'Google returned no ID token. Check your OAuth client configuration.');
        return;
      }
      onStartBusy();
      try {
        await AuthService.googleLogin(idToken, consentAccepted);
        const profile = await AuthService.getProfile();
        onAuthenticated(profile, false);
      } catch (error: any) {
        Alert.alert(
          'Google Login Failed',
          extractApiErrorMessage(error, 'The Google account could not be authenticated by the Heal6 server.')
        );
      } finally {
        onStopBusy();
      }
    };
    finishGoogleLogin();
  }, [response]);

  return (
    <>
      <View style={styles.or}>
        <View style={styles.line} />
        <Text style={styles.orText}>OR</Text>
        <View style={styles.line} />
      </View>
      <TouchableOpacity
        style={styles.googleButton}
        disabled={!request || busy}
        onPress={() => {
          if (!consentAccepted) {
            Alert.alert(
              'Consent Required',
              'Please review and accept the Privacy Policy & Clinical Screening Consent before continuing with Google.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Review Policy', onPress: onRequireConsent },
              ]
            );
            return;
          }
          promptAsync();
        }}
        activeOpacity={0.85}
      >
        <Text style={styles.googleG}>G</Text>
        <Text style={styles.googleText}>Continue with Google</Text>
      </TouchableOpacity>
    </>
  );
};

export const AuthScreen = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Nav>();
  const { language, setLanguage, setProfile } = useApp();
  const t = getDictionary(language);

  const [tab, setTab] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  // Forgot / Reset Password Modal State
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetInfoBanner, setResetInfoBanner] = useState<string | null>(null);
  const [resetWarningBanner, setResetWarningBanner] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);

  const completeNavigation = async (profile: UserProfile | null, forceProfileSetup: boolean) => {
    if (profile) {
      await AppStorage.setProfile(profile);
      setProfile(profile);
    }
    const shouldGoToSetup = forceProfileSetup || !isProfileComplete(profile);
    navigation.replace(shouldGoToSetup ? ROUTES.PROFILE_SETUP : ROUTES.MAIN_APP);
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const token = await AppStorage.getToken();
        if (!token) return;
        const valid = await AuthService.validateSession();
        if (!mounted) return;
        if (!valid) {
          await AppStorage.clearAuth();
          return;
        }
        const profileRes = await AuthService.getProfileResult();
        const cached = await AppStorage.getProfile();
        const resolved = profileRes.profile || cached;
        if (!mounted) return;
        if (!resolved && profileRes.transientError) {
          // Preserve returning session when 4G briefly drops during cold boot
          navigation.replace(ROUTES.MAIN_APP);
          return;
        }
        await completeNavigation(resolved, false);
      } finally {
        if (mounted) setCheckingSession(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [navigation]);

  const validate = () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      Alert.alert('Invalid Email', t.invalidEmail || 'Please enter a valid email address.');
      return false;
    }
    if (password.length < 6) {
      Alert.alert('Weak Password', t.passwordLength || 'Password must be at least 6 characters.');
      return false;
    }
    if (tab === 'signup') {
      if (!name.trim()) {
        Alert.alert('Name Required', t.nameRequired || 'Please enter your full name.');
        return false;
      }
      if (password !== confirmPassword) {
        Alert.alert('Mismatch', t.passwordsDoNotMatch || 'Passwords do not match.');
        return false;
      }
      if (!consentAccepted) {
        Alert.alert(
          'Consent Required',
          'Please review and accept the Privacy Policy & Clinical Screening Consent before creating an account.'
        );
        return false;
      }
    }
    return true;
  };

  const handleAuth = async () => {
    if (!validate()) return;
    setBusy(true);
    try {
      const isNewSignup = tab === 'signup';
      if (tab === 'signin') {
        await AuthService.login(email.trim(), password);
      } else {
        await AuthService.register(email.trim(), password, name.trim(), consentAccepted);
      }
      const profileRes = await AuthService.getProfileResult();
      const cleanEmail = email.trim().toLowerCase();
      if (!isNewSignup && !profileRes.ok && profileRes.transientError) {
        const cached = await AppStorage.getProfile();
        if (cached && (!cached.email || cached.email.toLowerCase() === cleanEmail)) {
          setProfile(cached);
        }
        navigation.replace(ROUTES.MAIN_APP);
        return;
      }
      const profile = profileRes.profile;
      const hydratedProfile: UserProfile | null = profile
        ? { ...profile, email: profile.email || cleanEmail }
        : {
            name: name.trim(),
            email: cleanEmail,
            age: '',
            gender: '',
            dateOfBirth: '',
            heightCm: '',
            weightKg: '',
            bloodGroup: '',
            diabetesType: 'type2',
            diabetesDurationYears: '',
            previousUlcer: false,
            symptoms: '',
            allergies: '',
            phone: '',
            emergencyContact: '',
          };
      await completeNavigation(hydratedProfile, isNewSignup);
    } catch (error: any) {
      const errorMsg = extractApiErrorMessage(error, 'Could not complete authentication.');
      if (tab === 'signin' && (errorMsg.includes('Invalid') || errorMsg.includes('check your credentials'))) {
        Alert.alert(
          'Sign In',
          'Invalid email or password. Would you like to reset your password or create a new patient account?',
          [
            { text: 'Try Again', style: 'cancel' },
            {
              text: 'Reset Password',
              onPress: () => {
                openResetModal();
              },
            },
            {
              text: 'Create Account',
              onPress: () => {
                setTab('signup');
                if (!name && email.includes('@')) {
                  setName(email.split('@')[0].replace(/[^a-zA-Z]/g, ' '));
                }
              },
            },
          ]
        );
      } else {
        Alert.alert(tab === 'signin' ? 'Sign In Failed' : 'Registration Failed', errorMsg);
      }
    } finally {
      setBusy(false);
    }
  };

  const openResetModal = () => {
    setResetEmail(email.trim());
    setResetStep('request');
    setResetCode('');
    setResetNewPassword('');
    setShowResetPassword(false);
    setResetInfoBanner(null);
    setResetWarningBanner(null);
    setResetModalOpen(true);
  };

  const handleRequestResetCode = async () => {
    const clean = resetEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      Alert.alert('Invalid Email', t.invalidEmail || 'Please enter a valid email address.');
      return;
    }
    setResetBusy(true);
    setResetWarningBanner(null);
    try {
      const res = await AuthService.requestPasswordReset(clean);
      if (res.emailDelivered === false && !res.devResetCode) {
        setResetInfoBanner(null);
        setResetWarningBanner(
          res.message ||
            'Email delivery is not configured on this server. Please contact your clinic administrator to reset your password.'
        );
        setResetStep('request');
        return;
      }
      setResetInfoBanner(res.message);
      setResetStep('confirm');
    } catch (err: any) {
      Alert.alert('Reset Error', extractApiErrorMessage(err, 'Could not request password reset code.'));
    } finally {
      setResetBusy(false);
    }
  };

  const handleConfirmReset = async () => {
    if (resetCode.trim().length !== 6) {
      Alert.alert('Invalid Code', 'Please enter the 6-digit verification code.');
      return;
    }
    if (resetNewPassword.length < 6) {
      Alert.alert('Weak Password', t.passwordLength || 'Password must be at least 6 characters.');
      return;
    }
    setResetBusy(true);
    try {
      const res = await AuthService.confirmPasswordReset(resetEmail.trim(), resetCode.trim(), resetNewPassword);
      setResetModalOpen(false);
      setEmail(resetEmail.trim().toLowerCase());
      setPassword('');
      Alert.alert('Password Updated', res.message || 'Please sign in with your new password.');
    } catch (err: any) {
      Alert.alert('Verification Failed', extractApiErrorMessage(err, 'Could not verify code or update password.'));
    } finally {
      setResetBusy(false);
    }
  };

  if (checkingSession) {
    return (
      <View style={styles.sessionSplash}>
        <Heal6Logo />
        <ActivityIndicator size="large" color={Colors.primaryTeal} style={{ marginTop: 22 }} />
        <Text style={styles.sessionSplashText}>Restoring your secure Heal6 session...</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={styles.topGlow} />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: Math.max(insets.top + 10, 24),
            paddingBottom: Math.max(insets.bottom + 20, 36),
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.card}>
          <View style={styles.langSwitcherRow}>
            {(['english', 'hindi', 'odia'] as Language[]).map((lang) => (
              <TouchableOpacity
                key={lang}
                onPress={() => setLanguage(lang)}
                style={[styles.langPill, language === lang && styles.langPillActive]}
                activeOpacity={0.8}
              >
                <Text style={[styles.langPillText, language === lang && styles.langPillTextActive]}>
                  {lang === 'english' ? 'English' : lang === 'hindi' ? 'हिन्दी' : 'ଓଡ଼ିଆ'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Heal6Logo />

          {/* Toggle Tabs */}
          <View style={styles.tabContainer}>
            <TouchableOpacity
              style={[styles.tabBtn, tab === 'signin' && styles.tabBtnActive]}
              onPress={() => setTab('signin')}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, tab === 'signin' && styles.tabTextActive]}>
                {t.signIn || 'Sign In'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, tab === 'signup' && styles.tabBtnActive]}
              onPress={() => setTab('signup')}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, tab === 'signup' && styles.tabTextActive]}>
                {t.createAccount || 'Create Account'}
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.title}>
            {tab === 'signin' ? (t.welcomeBack || 'Welcome back') : (t.welcomeNew || 'Create Patient Account')}
          </Text>
          <Text style={styles.subtitle}>
            {tab === 'signin'
              ? (t.authSubtitleSignIn || 'Your early-warning foot screening companion.')
              : (t.authSubtitleSignUp || 'Join Heal6 for intelligent preventive diabetic foot care.')}
          </Text>

          {/* Sign Up Name Field */}
          {tab === 'signup' && (
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>{t.name || 'Full Name'}</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="e.g. Ramesh Kumar"
                placeholderTextColor={Colors.textMuted}
                autoCapitalize="words"
              />
            </View>
          )}

          {/* Email Field */}
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>{t.email || 'Email'}</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="name@example.com"
              placeholderTextColor={Colors.textMuted}
            />
          </View>

          {/* Password Field */}
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>{t.password || 'Password'}</Text>
            <View style={styles.passwordContainer}>
              <TextInput
                style={styles.passwordInput}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                placeholder="••••••••"
                placeholderTextColor={Colors.textMuted}
              />
              <TouchableOpacity
                style={styles.eyeBtn}
                onPress={() => setShowPassword(!showPassword)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={Colors.textSecondary}
                />
              </TouchableOpacity>
            </View>
            {tab === 'signin' && (
              <TouchableOpacity onPress={openResetModal} style={styles.forgotLinkBtn}>
                <Text style={styles.forgotLinkText}>{t.forgotPassword || 'Forgot password?'}</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Confirm Password Field for Sign Up */}
          {tab === 'signup' && (
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>{t.confirmPassword || 'Confirm Password'}</Text>
              <View style={styles.passwordContainer}>
                <TextInput
                  style={styles.passwordInput}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  secureTextEntry={!showConfirmPassword}
                  placeholder="••••••••"
                  placeholderTextColor={Colors.textMuted}
                />
                <TouchableOpacity
                  style={styles.eyeBtn}
                  onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons
                    name={showConfirmPassword ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color={Colors.textSecondary}
                  />
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Consent Checkbox for Sign Up */}
          {tab === 'signup' && (
            <View style={styles.consentBox}>
              <TouchableOpacity
                style={styles.consentRow}
                onPress={() => setConsentAccepted((prev) => !prev)}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={consentAccepted ? 'checkbox' : 'square-outline'}
                  size={22}
                  color={consentAccepted ? Colors.primaryTeal : Colors.textSecondary}
                />
                <Text style={styles.consentText}>
                  I understand Heal6 is an AI screening aid (not a medical diagnosis) and consent to secure transmission of my foot scans to authorized clinicians.
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setPrivacyModalOpen(true)} style={styles.privacyLinkBtn}>
                <Text style={styles.privacyLinkText}>Read Privacy Policy & Data Rights</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Primary Action Button */}
          <TouchableOpacity
            style={styles.primaryButton}
            disabled={busy}
            onPress={handleAuth}
            activeOpacity={0.85}
          >
            {busy ? (
              <ActivityIndicator color={Colors.white} />
            ) : (
              <Text style={styles.primaryText}>
                {tab === 'signin' ? (t.signIn || 'Sign In') : (t.createAccount || 'Create Account')}
              </Text>
            )}
          </TouchableOpacity>

          {/* Google OAuth Button — rendered only when real OAuth Client IDs are configured */}
          {HAS_GOOGLE_OAUTH_FOR_PLATFORM && (
            <GoogleSignInSection
              busy={busy}
              consentAccepted={consentAccepted}
              onRequireConsent={() => setPrivacyModalOpen(true)}
              onStartBusy={() => setBusy(true)}
              onStopBusy={() => setBusy(false)}
              onAuthenticated={(prof, forceSetup) => {
                completeNavigation(prof, forceSetup);
              }}
            />
          )}

          <Text style={styles.disclaimer}>{t.disclaimer}</Text>
          <TouchableOpacity
            onPress={() => setPrivacyModalOpen(true)}
            style={styles.publicLegalRow}
            accessibilityRole="button"
          >
            <Text style={styles.publicLegalText}>Privacy Policy • Terms • Medical Disclaimer • Data Deletion</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* Privacy Policy & Consent Modal */}
      <Modal
        visible={privacyModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setPrivacyModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Privacy Policy & Screening Consent</Text>
            <ScrollView style={styles.modalScroll}>
              <Text style={styles.modalBody}>
                1. Screening Aid Notice: Heal6 assists with early diabetic foot risk screening and clinician handoff. It is NOT a standalone medical diagnosis and never replaces in-person medical evaluation. If you experience fever, chills, spreading redness, or severe pain, go to an Emergency Department immediately.{'\n\n'}
                2. Data Collected: Your profile details (name, age, diabetes history, phone), foot photographs, optional GPS coordinates, and appointment requests are stored on the Heal6 clinical server solely to deliver physician review and care coordination.{'\n\n'}
                3. Security & Access: Access tokens are stored in device secure storage. Only you and authenticated clinic physicians can view your reports, and clinical actions are recorded in an audit log.{'\n\n'}
                4. Your Rights: You can permanently delete your account, profile, screening history, and stored scan files at any time from Profile → Delete My Account.
              </Text>
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={styles.modalSecondaryBtn}
                onPress={() => setPrivacyModalOpen(false)}
              >
                <Text style={styles.modalSecondaryText}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryButton, { flex: 1, marginTop: 0 }]}
                onPress={() => {
                  setConsentAccepted(true);
                  setPrivacyModalOpen(false);
                }}
              >
                <Text style={styles.primaryText}>Accept & Close</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              style={{ marginTop: 10, paddingVertical: 8, alignItems: 'center' }}
              onPress={() => {
                const legalBase = (
                  process.env.EXPO_PUBLIC_LEGAL_BASE_URL ||
                  process.env.EXPO_PUBLIC_PATIENT_WEB_URL ||
                  'https://app.heal6.health'
                ).replace(/\/+$/, '');
                WebBrowser.openBrowserAsync(`${legalBase}/privacy`).catch(() => {});
              }}
              accessibilityRole="link"
            >
              <Text style={styles.publicLegalText}>Open Full Privacy & Data Deletion Page</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Forgot / Reset Password Modal */}
      <Modal
        visible={resetModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setResetModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <ScrollView
            contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>{t.resetPasswordTitle || 'Reset Your Password'}</Text>
              <Text style={styles.resetSubtitle}>
                {resetStep === 'request'
                  ? (t.resetPasswordSubtitle || 'Enter your registered email to receive a 6-digit reset verification code.')
                  : 'Enter the 6-digit verification code and choose a new password.'}
              </Text>

              {resetWarningBanner && (
                <View style={styles.resetWarnBox}>
                  <Ionicons name="warning-outline" size={18} color="#B45309" />
                  <Text style={styles.resetWarnText}>{resetWarningBanner}</Text>
                </View>
              )}

              {resetInfoBanner && (
                <View style={styles.resetInfoBox}>
                  <Ionicons name="information-circle-outline" size={18} color={Colors.primaryDark} />
                  <Text style={styles.resetInfoText}>{resetInfoBanner}</Text>
                </View>
              )}

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>{t.email || 'Email'}</Text>
                <TextInput
                  style={styles.input}
                  value={resetEmail}
                  onChangeText={setResetEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="name@example.com"
                  placeholderTextColor={Colors.textMuted}
                  editable={resetStep === 'request'}
                />
              </View>

              {resetStep === 'confirm' && (
                <>
                  <View style={styles.resetHelperRow}>
                    <TouchableOpacity
                      disabled={resetBusy}
                      onPress={() => {
                        setResetStep('request');
                        setResetCode('');
                      }}
                    >
                      <Text style={styles.resetHelperLink}>Change Email</Text>
                    </TouchableOpacity>
                    <TouchableOpacity disabled={resetBusy} onPress={handleRequestResetCode}>
                      <Text style={styles.resetHelperLink}>Resend Code</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>{t.resetCodeLabel || '6-Digit Verification Code'}</Text>
                    <TextInput
                      style={styles.input}
                      value={resetCode}
                      onChangeText={setResetCode}
                      keyboardType="number-pad"
                      maxLength={6}
                      placeholder="123456"
                      placeholderTextColor={Colors.textMuted}
                    />
                  </View>
                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>{t.newPasswordLabel || 'New Password (min 6 chars)'}</Text>
                    <View style={styles.passwordContainer}>
                      <TextInput
                        style={styles.passwordInput}
                        value={resetNewPassword}
                        onChangeText={setResetNewPassword}
                        secureTextEntry={!showResetPassword}
                        placeholder="••••••••"
                        placeholderTextColor={Colors.textMuted}
                      />
                      <TouchableOpacity
                        style={styles.eyeBtn}
                        onPress={() => setShowResetPassword((v) => !v)}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      >
                        <Ionicons
                          name={showResetPassword ? 'eye-off-outline' : 'eye-outline'}
                          size={20}
                          color={Colors.textSecondary}
                        />
                      </TouchableOpacity>
                    </View>
                  </View>
                </>
              )}

              <TouchableOpacity
                style={styles.primaryButton}
                disabled={resetBusy}
                onPress={resetStep === 'request' ? handleRequestResetCode : handleConfirmReset}
                activeOpacity={0.85}
              >
                {resetBusy ? (
                  <ActivityIndicator color={Colors.white} />
                ) : (
                  <Text style={styles.primaryText}>
                    {resetStep === 'request'
                      ? (t.sendResetCode || 'Send 6-Digit Code')
                      : (t.updatePassword || 'Update Password')}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.resetCancelBtn}
                onPress={() => setResetModalOpen(false)}
                disabled={resetBusy}
              >
                <Text style={styles.resetCancelText}>{t.cancel || 'Cancel'}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  scrollContent: { paddingHorizontal: 20, justifyContent: 'center' },
  topGlow: {
    position: 'absolute',
    top: -120,
    right: -80,
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: Colors.primaryLight,
  },
  card: {
    backgroundColor: Colors.white,
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: Colors.border,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 18,
    elevation: 5,
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 4,
    marginTop: 20,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 11,
  },
  tabBtnActive: {
    backgroundColor: Colors.white,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  tabText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  tabTextActive: {
    color: Colors.primaryDark,
    fontWeight: '900',
  },
  title: { fontSize: 24, fontWeight: '800', color: Colors.textPrimary, marginTop: 18 },
  subtitle: { fontSize: 13, lineHeight: 18, color: Colors.textSecondary, marginTop: 4, marginBottom: 16 },
  fieldGroup: { marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary, marginBottom: 6 },
  input: {
    height: 48,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    backgroundColor: '#FBFDFE',
    color: Colors.textPrimary,
    fontSize: 14,
  },
  passwordContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    backgroundColor: '#FBFDFE',
    paddingLeft: 14,
    paddingRight: 10,
  },
  passwordInput: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: 14,
    paddingVertical: 0,
    paddingRight: 10,
  },
  eyeBtn: {
    padding: 6,
  },
  forgotLinkBtn: {
    alignSelf: 'flex-end',
    marginTop: 6,
    paddingVertical: 2,
  },
  forgotLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  primaryButton: {
    height: 50,
    borderRadius: 13,
    backgroundColor: Colors.primaryTeal,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    shadowColor: Colors.primaryTeal,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 3,
  },
  primaryText: { color: Colors.white, fontWeight: '800', fontSize: 15 },
  or: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 14 },
  line: { flex: 1, height: 1, backgroundColor: Colors.border },
  orText: { color: Colors.textMuted, fontSize: 11, fontWeight: '700' },
  googleButton: {
    height: 48,
    borderRadius: 13,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  googleG: { color: '#4285F4', fontWeight: '900', fontSize: 20, marginRight: 10 },
  googleText: { color: Colors.textPrimary, fontWeight: '700', fontSize: 14 },
  disclaimer: { color: Colors.textMuted, fontSize: 11.5, lineHeight: 16, textAlign: 'center', marginTop: 16 },
  langSwitcherRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 14,
  },
  langPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#F8FAFC',
  },
  langPillActive: {
    backgroundColor: Colors.primaryLight,
    borderColor: Colors.primaryTeal,
  },
  langPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  langPillTextActive: {
    color: Colors.primaryDark,
    fontWeight: '800',
  },
  publicLegalRow: { marginTop: 8, alignItems: 'center', paddingVertical: 4 },
  publicLegalText: { color: Colors.primaryDark, fontSize: 11, fontWeight: '700', textDecorationLine: 'underline', textAlign: 'center' },
  consentBox: {
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#CCFBF1',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  consentText: { flex: 1, fontSize: 11.5, lineHeight: 16, color: Colors.textPrimary, fontWeight: '600' },
  privacyLinkBtn: { marginTop: 8, alignSelf: 'flex-start', paddingLeft: 32 },
  privacyLinkText: { fontSize: 12, fontWeight: '800', color: Colors.primaryDark, textDecorationLine: 'underline' },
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
    maxHeight: '85%',
  },
  modalTitle: { fontSize: 17, fontWeight: '900', color: Colors.textPrimary, marginBottom: 8 },
  resetSubtitle: { fontSize: 12.5, lineHeight: 18, color: Colors.textSecondary, marginBottom: 12 },
  resetInfoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  resetInfoText: { flex: 1, fontSize: 12, lineHeight: 17, color: Colors.primaryDark, fontWeight: '600' },
  resetCancelBtn: { alignItems: 'center', paddingVertical: 12, marginTop: 4 },
  resetCancelText: { fontSize: 13, fontWeight: '700', color: Colors.textSecondary },
  modalSecondaryBtn: {
    height: 50,
    paddingHorizontal: 18,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSecondaryText: { fontSize: 14, fontWeight: '700', color: Colors.textSecondary },
  modalScroll: { maxHeight: 320, marginBottom: 14 },
  modalBody: { fontSize: 13, lineHeight: 20, color: Colors.textSecondary },
  sessionSplash: {
    flex: 1,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  sessionSplashText: {
    marginTop: 12,
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  resetWarnBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  resetWarnText: { flex: 1, fontSize: 12, lineHeight: 17, color: '#92400E', fontWeight: '600' },
  resetHelperRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  resetHelperLink: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primaryTeal,
  },
});

export default AuthScreen;
