import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { UserProfile } from '../types/profile.types';

const LEGACY_TOKEN_KEY = '@heal6/access_token';
const SECURE_TOKEN_KEY = 'heal6_access_token'; // SecureStore allows only [A-Za-z0-9._-]
const PROFILE_KEY = '@heal6/profile';
const LANGUAGE_KEY = '@heal6/language';
const TUTORIAL_KEY = '@heal6/tutorial_complete';
const APPOINTMENT_KEY = '@heal6/last_appointment';
const PUSH_TOKEN_KEY = '@heal6/expo_push_token';

export type Language = 'english' | 'hindi' | 'odia';

export interface SavedAppointment {
  reason: string;
  date: string;
  preferredTime?: string;
  status?: string;
  notes?: string;
  timestamp: string;
}

const useSecureStore = Platform.OS !== 'web';

export const AppStorage = {
  async getToken(): Promise<string | null> {
    if (useSecureStore) {
      try {
        const secureVal = await SecureStore.getItemAsync(SECURE_TOKEN_KEY);
        if (secureVal) return secureVal;
        // Seamless one-time migration from legacy AsyncStorage to hardware-backed SecureStore
        const legacyVal = await AsyncStorage.getItem(LEGACY_TOKEN_KEY);
        if (legacyVal) {
          await SecureStore.setItemAsync(SECURE_TOKEN_KEY, legacyVal);
          await AsyncStorage.removeItem(LEGACY_TOKEN_KEY);
          return legacyVal;
        }
        return null;
      } catch {
        return AsyncStorage.getItem(LEGACY_TOKEN_KEY);
      }
    }
    return AsyncStorage.getItem(LEGACY_TOKEN_KEY);
  },

  async setToken(token: string): Promise<void> {
    if (useSecureStore) {
      try {
        await SecureStore.setItemAsync(SECURE_TOKEN_KEY, token);
        await AsyncStorage.removeItem(LEGACY_TOKEN_KEY);
        return;
      } catch {
        // Fallback if keystore is unavailable on device
      }
    }
    await AsyncStorage.setItem(LEGACY_TOKEN_KEY, token);
  },

  async clearAuth(): Promise<void> {
    if (useSecureStore) {
      try {
        await SecureStore.deleteItemAsync(SECURE_TOKEN_KEY);
      } catch {}
    }
    await AsyncStorage.multiRemove([LEGACY_TOKEN_KEY, PROFILE_KEY, APPOINTMENT_KEY, PUSH_TOKEN_KEY]);
  },

  async getProfile(): Promise<UserProfile | null> {
    const raw = await AsyncStorage.getItem(PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  },

  async setProfile(profile: UserProfile) {
    return AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  },

  async getLanguage(): Promise<Language> {
    return ((await AsyncStorage.getItem(LANGUAGE_KEY)) as Language | null) || 'english';
  },

  async setLanguage(language: Language) {
    return AsyncStorage.setItem(LANGUAGE_KEY, language);
  },

  async getTutorialComplete() {
    return (await AsyncStorage.getItem(TUTORIAL_KEY)) === 'true';
  },

  async setTutorialComplete(value = true) {
    return AsyncStorage.setItem(TUTORIAL_KEY, String(value));
  },

  async getLastAppointment(): Promise<SavedAppointment | null> {
    const raw = await AsyncStorage.getItem(APPOINTMENT_KEY);
    return raw ? JSON.parse(raw) : null;
  },

  async setLastAppointment(data: SavedAppointment) {
    return AsyncStorage.setItem(APPOINTMENT_KEY, JSON.stringify(data));
  },

  async clearLastAppointment() {
    return AsyncStorage.removeItem(APPOINTMENT_KEY);
  },

  async getPushToken(): Promise<string | null> {
    return AsyncStorage.getItem(PUSH_TOKEN_KEY);
  },

  async setPushToken(token: string) {
    return AsyncStorage.setItem(PUSH_TOKEN_KEY, token);
  },

  async clearPushToken() {
    return AsyncStorage.removeItem(PUSH_TOKEN_KEY);
  },
};
