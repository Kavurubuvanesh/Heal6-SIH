import axios from 'axios';
import { Platform, NativeModules } from 'react-native';
import { AppStorage } from '../services/appStorage';

const IS_DEV = typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';
const FALLBACK_DEV_HOST_IP = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';

/**
 * Dynamically extracts the host machine's current LAN IP from the React Native
 * Metro bundler scriptURL (e.g. "http://192.168.1.42:8081/index.bundle...")
 * during local development so switching Wi-Fi networks works automatically.
 */
const resolveDynamicHostIp = (): string => {
  try {
    const scriptURL: string | undefined = NativeModules?.SourceCode?.scriptURL;
    if (scriptURL) {
      const match = scriptURL.match(/https?:\/\/([^/:]+):\d+/);
      if (match && match[1] && match[1] !== 'localhost' && match[1] !== '127.0.0.1') {
        return match[1];
      }
    }
  } catch {
    // Fallback to default dev host
  }
  return FALLBACK_DEV_HOST_IP;
};

const isPrivateLanUrl = (url: string): boolean =>
  /^http:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|127\.0\.0\.1|localhost)/i.test(url);

const normalizeEnvUrl = (raw?: string): string | null => {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('your-heal6-domain') || trimmed.includes('yourdomain')) {
    return null;
  }
  return trimmed;
};

const getDefaultBaseUrl = (): string => {
  const configured = normalizeEnvUrl(process.env.EXPO_PUBLIC_API_BASE_URL);

  if (!IS_DEV) {
    // Release builds MUST use an HTTPS public endpoint (App Store ATS & Android Network Security)
    if (configured && configured.startsWith('https://')) {
      return configured;
    }
    if (configured && configured.startsWith('http://')) {
      console.error(
        `[Heal6 Config Error] Release build detected insecure HTTP EXPO_PUBLIC_API_BASE_URL (${configured}). Upgrading scheme to HTTPS.`
      );
      return configured.replace(/^http:\/\//i, 'https://');
    }
    console.error(
      '[Heal6 Config Error] Missing EXPO_PUBLIC_API_BASE_URL in release build. Configure an HTTPS backend URL in eas.json / EAS Secrets.'
    );
    return 'https://api.heal6.invalid';
  }

  // Local Development Mode (__DEV__)
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    if (configured && !isPrivateLanUrl(configured)) {
      return configured;
    }
    return `${window.location.protocol}//${window.location.hostname}:8000`;
  }

  if (configured) {
    // If developer left a stale private LAN IP in .env, prefer live Metro LAN host automatically
    if (isPrivateLanUrl(configured)) {
      const dynamicIp = resolveDynamicHostIp();
      if (dynamicIp && dynamicIp !== FALLBACK_DEV_HOST_IP) {
        return `http://${dynamicIp}:8000`;
      }
    }
    return configured;
  }

  const dynamicIp = resolveDynamicHostIp();
  return `http://${dynamicIp}:8000`;
};

export const API_BASE_URL = getDefaultBaseUrl();

// Global 401 Session Expiry Callback (wired in App.tsx to reset navigation cleanly to Sign In)
type UnauthorizedListener = () => void;
let unauthorizedListener: UnauthorizedListener | null = null;
let handlingUnauthorized = false;

export const registerUnauthorizedHandler = (listener: UnauthorizedListener | null) => {
  unauthorizedListener = listener;
};

const AUTH_PUBLIC_PATHS = [
  '/api/v1/auth/patient-login',
  '/api/v1/auth/test-login',
  '/api/v1/auth/register',
  '/api/v1/auth/google',
  '/api/v1/auth/password-reset-request',
  '/api/v1/auth/password-reset-confirm',
];

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
  headers: { Accept: 'application/json' },
});

apiClient.interceptors.request.use(async (config) => {
  const token = await AppStorage.getToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error?.response?.status;
    const reqUrl = String(error?.config?.url || '');
    const isPublicAuthCall = AUTH_PUBLIC_PATHS.some((p) => reqUrl.includes(p));

    if (status === 401 && !isPublicAuthCall) {
      const hadToken = Boolean(error?.config?.headers?.Authorization);
      if (hadToken && !handlingUnauthorized) {
        handlingUnauthorized = true;
        try {
          await AppStorage.clearAuth();
          unauthorizedListener?.();
        } finally {
          setTimeout(() => {
            handlingUnauthorized = false;
          }, 1500);
        }
      }
    } else if (error.code === 'ECONNABORTED' || error.message?.includes('Network Error')) {
      console.log(`[Heal6 Network Status] Backend connection at ${API_BASE_URL} unavailable; offline queue ready.`);
    }
    return Promise.reject(error);
  }
);

export const checkBackendHealth = async (): Promise<boolean> => {
  try {
    const res = await apiClient.get('/api/v1/health', { timeout: 5000 });
    return res.data?.status === 'ONLINE';
  } catch {
    return false;
  }
};
