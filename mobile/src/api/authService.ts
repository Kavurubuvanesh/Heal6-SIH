import { apiClient } from './client';
import { AppStorage } from '../services/appStorage';
import { OfflineStorage } from '../services/offlineStorage';
import { OfflineSyncQueue } from '../services/offlineSyncQueue';
import { UserProfile } from '../types/profile.types';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  authProvider: string;
}

export interface AuthResponse {
  accessToken: string;
  user: AuthUser;
}

function normalizeProfile(raw: any): UserProfile {
  if (!raw || typeof raw !== 'object') return raw;
  const symptomsStr = Array.isArray(raw.symptoms)
    ? raw.symptoms.filter(Boolean).join(', ')
    : typeof raw.symptoms === 'string'
      ? raw.symptoms
      : '';
  return {
    ...raw,
    symptoms: symptomsStr,
  };
}

export const AuthService = {
  async login(email: string, password: string): Promise<AuthResponse> {
    const { data } = await apiClient.post<AuthResponse>('/api/v1/auth/patient-login', { email, password });
    await AppStorage.setToken(data.accessToken);
    return data;
  },

  async testLogin(email: string, password: string): Promise<AuthResponse> {
    return this.login(email, password);
  },

  async register(email: string, password: string, name?: string, consentAccepted = true): Promise<AuthResponse> {
    const { data } = await apiClient.post<AuthResponse>('/api/v1/auth/register', {
      email,
      password,
      name,
      consent_accepted: consentAccepted,
    });
    await AppStorage.setToken(data.accessToken);
    return data;
  },

  async acceptConsent(version = '2026.1'): Promise<void> {
    await apiClient.post('/api/v1/auth/consent', { accepted: true, version });
  },

  async logout(): Promise<void> {
    try {
      const pushToken = await AppStorage.getPushToken().catch(() => null);
      await apiClient
        .delete('/api/v1/profile/push-token', {
          params: pushToken ? { token: pushToken } : undefined,
        })
        .catch(() => {});
      await apiClient.post('/api/v1/auth/logout');
    } catch {
      // Best-effort server token revocation (always clear local storage even if offline)
    } finally {
      const profile = await AppStorage.getProfile().catch(() => null);
      await Promise.all([
        OfflineStorage.clearUserAssessments(profile?.email).catch(() => {}),
        OfflineStorage.clearUserAssessments('guest').catch(() => {}),
        OfflineSyncQueue.clearAllForUser(profile?.email).catch(() => {}),
        OfflineSyncQueue.clearAllForUser('guest').catch(() => {}),
      ]);
      await AppStorage.clearAuth();
    }
  },

  async deleteAccount(): Promise<{ success: boolean; message?: string }> {
    const profile = await AppStorage.getProfile().catch(() => null);
    const { data } = await apiClient.delete<{ success: boolean; message?: string }>('/api/v1/auth/account');
    await Promise.all([
      OfflineStorage.clearUserAssessments(profile?.email).catch(() => {}),
      OfflineStorage.clearUserAssessments('guest').catch(() => {}),
      OfflineSyncQueue.clearAllForUser(profile?.email).catch(() => {}),
      OfflineSyncQueue.clearAllForUser('guest').catch(() => {}),
    ]);
    await AppStorage.clearAuth();
    return data;
  },

  async googleLogin(idToken: string, consentAccepted: boolean = true): Promise<AuthResponse> {
    const { data } = await apiClient.post<AuthResponse>('/api/v1/auth/google', {
      id_token: idToken,
      consent_accepted: consentAccepted,
    });
    await AppStorage.setToken(data.accessToken);
    return data;
  },

  async requestPasswordReset(email: string): Promise<{
    success: boolean;
    message: string;
    emailDelivered?: boolean;
    emailConfigured?: boolean;
    deliveryMode?: string;
    devResetCode?: string;
  }> {
    const { data } = await apiClient.post('/api/v1/auth/password-reset-request', {
      email: email.trim().toLowerCase(),
    });
    return data;
  },

  async confirmPasswordReset(
    email: string,
    code: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> {
    const { data } = await apiClient.post('/api/v1/auth/password-reset-confirm', {
      email: email.trim().toLowerCase(),
      code: code.trim(),
      new_password: newPassword,
    });
    return data;
  },

  async registerPushToken(expoPushToken: string, platform: string): Promise<boolean> {
    try {
      await apiClient.post('/api/v1/profile/push-token', { expoPushToken, platform });
      return true;
    } catch {
      return false;
    }
  },

  async getProfileResult(): Promise<{ ok: boolean; profile: UserProfile | null; transientError?: boolean }> {
    try {
      const { data } = await apiClient.get<UserProfile>('/api/v1/profile/me');
      return { ok: true, profile: normalizeProfile(data) };
    } catch (err: any) {
      const status = err?.response?.status;
      return {
        ok: false,
        profile: null,
        transientError: !status || status >= 500 || status === 408 || status === 429,
      };
    }
  },

  async getProfile(): Promise<UserProfile | null> {
    const res = await this.getProfileResult();
    return res.profile;
  },

  async saveProfile(profile: UserProfile): Promise<UserProfile> {
    const normalized = normalizeProfile(profile);
    const { data } = await apiClient.put<UserProfile>('/api/v1/profile/me', normalized);
    return normalizeProfile(data);
  },

  async validateSession(): Promise<boolean> {
    try {
      await apiClient.get('/api/v1/profile/me', { timeout: 5000 });
      return true;
    } catch (err: any) {
      const status = err?.response?.status;
      // Only invalidate cached session on explicit 401/403 auth rejection; preserve offline sessions
      if (status === 401 || status === 403) {
        return false;
      }
      return true;
    }
  },
};
