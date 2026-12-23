import axios from 'axios';
import Constants from 'expo-constants';
import { Platform, NativeModules } from 'react-native';
import { AppStorage } from '../services/appStorage';

const IS_DEV = typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';
const FALLBACK_DEV_HOST_IP = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';

const extractUsableHost = (raw?: string | null): string | null => {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withoutScheme = trimmed.replace(/^https?:\/\//i, '');
  const host = withoutScheme.split(/[/:?#]/)[0]?.trim();
  if (!host) return null;
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.exp.direct')
  ) {
    return null;
  }
  return host;
};

/**
 * Dynamically extracts the host machine's current LAN IP from Expo Constants
 * (works under Bridgeless / New Architecture) or Metro bundler scriptURL
 * during local development so switching Wi-Fi networks works automatically.
 */
const resolveDynamicHostIp = (): string => {
  try {
    const candidates: Array<string | undefined | null> = [
      Constants.expoConfig?.hostUri,
      (Constants as any)?.expoGoConfig?.debuggerHost,
      (Constants as any)?.manifest2?.extra?.expoClient?.hostUri,
      (Constants as any)?.manifest?.debuggerHost,
      NativeModules?.SourceCode?.scriptURL,
    ];
    for (const candidate of candidates) {
      const host = extractUsableHost(candidate);
      if (host) return host;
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

/**
 * Rewrites signed backend media/PDF URLs to the active API_BASE_URL origin when
 * running behind reverse proxies, tunnels, or localhost/LAN dev hosts.
 */
export const rewriteMediaUrlToApiOrigin = (rawUrl?: string | null): string => {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('file://')) return trimmed;
  if (trimmed.startsWith('/api/')) {
    return `${API_BASE_URL}${trimmed}`;
  }
  if (/^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?/i.test(trimmed)) {
    return trimmed.replace(/^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?/i, API_BASE_URL);
  }
  if (IS_DEV && isPrivateLanUrl(trimmed) && trimmed.includes('/api/v1/')) {
    return trimmed.replace(/^https?:\/\/[^/]+/i, API_BASE_URL);
  }
  // Enforce HTTPS on media links when app is pointed at an HTTPS cloud API
  if (API_BASE_URL.startsWith('https://') && trimmed.startsWith('http://')) {
    try {
      const target = new URL(trimmed);
      const apiOrigin = new URL(API_BASE_URL);
      if (target.hostname === apiOrigin.hostname) {
        return `https://${target.host}${target.pathname}${target.search}`;
      }
    } catch {
      // ignore invalid URL
    }
  }
  return trimmed;
};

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
    const config = error?.config as any;
    const status = error?.response?.status;
    const reqUrl = String(config?.url || '');
    const method = String(config?.method || 'get').toLowerCase();
    const isPublicAuthCall = AUTH_PUBLIC_PATHS.some((p) => reqUrl.includes(p));

    // Automatic idempotent retry with jittered backoff & Retry-After support for 4G/5G GET errors
    const isTransientStatus = !status || status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
    if (method === 'get' && isTransientStatus && config && !reqUrl.includes('/health')) {
      const retryCount = Number(config._retryCount || 0);
      if (retryCount < 2) {
        config._retryCount = retryCount + 1;
        let delayMs = Math.min(5000, 600 * Math.pow(2, retryCount) + Math.floor(Math.random() * 250));
        if (status === 429) {
          const retryAfterHeader = error?.response?.headers?.['retry-after'];
          const parsedSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
          if (Number.isFinite(parsedSec) && parsedSec > 0) {
            delayMs = Math.min(10000, Math.max(1000, Math.round(parsedSec * 1000)));
          }
        }
        await new Promise((r) => setTimeout(r, delayMs));
        return apiClient(config);
      }
    }

    if (status === 401 && !isPublicAuthCall) {
      const hadToken = Boolean(config?.headers?.Authorization);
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
    return (
      res.data?.status === 'ONLINE' ||
      (res.data?.database === 'connected' && res.data?.modelsReady !== false)
    );
  } catch {
    return false;
  }
};
