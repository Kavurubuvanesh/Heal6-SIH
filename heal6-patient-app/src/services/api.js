/**
 * Industrial API Engine for Patient Intake (Web Portal)
 * Stores patient-scoped sessionToken returned on scan submission so polling,
 * re-verification, and clinic booking remain strictly authorized to this patient's own case.
 */
const getApiBaseUrl = () => {
  if (typeof window !== 'undefined' && window.__HEAL6_CONFIG__?.apiUrl) {
    return String(window.__HEAL6_CONFIG__.apiUrl).trim().replace(/\/+$/, '')
  }
  const envUrl = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
  if (envUrl) {
    return envUrl
  }
  // Production builds (Docker Compose Nginx on :5174, Vercel, or cloud reverse proxies) ALWAYS use same-origin relative /api
  if (!import.meta.env.DEV) {
    return ''
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const { protocol, hostname } = window.location
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      return `${protocol}//${hostname}:8000`
    }
  }
  return 'http://127.0.0.1:8000'
}

export const API_BASE_URL = getApiBaseUrl()

const SESSION_TOKEN_KEY = 'heal6_patient_session_jwt'
const ACTIVE_REPORT_STORAGE_KEY = 'heal6_web_active_report_v1'
const AUTH_USER_STORAGE_KEY = 'heal6_web_patient_user_v1'
const LEGACY_SHARED_DEVICE_KEYS = [
  SESSION_TOKEN_KEY,
  'heal6_patient_jwt',
  ACTIVE_REPORT_STORAGE_KEY,
  AUTH_USER_STORAGE_KEY,
  'heal6_web_patient_user',
  'heal6_web_patient_id',
]

export function purgeLegacyPatientLocalStorage() {
  if (typeof window === 'undefined') return
  for (const k of LEGACY_SHARED_DEVICE_KEYS) {
    try {
      localStorage.removeItem(k)
    } catch {
      // ignore storage access errors
    }
  }
}

export function getPatientSessionToken() {
  if (typeof window === 'undefined') return null
  return sessionStorage.getItem(SESSION_TOKEN_KEY)
}

export function setPatientSessionToken(token) {
  if (typeof window === 'undefined') return
  purgeLegacyPatientLocalStorage()
  if (token) {
    sessionStorage.setItem(SESSION_TOKEN_KEY, token)
  } else {
    sessionStorage.removeItem(SESSION_TOKEN_KEY)
  }
}

export function saveActiveWebReportState(snapshot) {
  if (typeof window === 'undefined' || !snapshot) return
  try {
    // Strip large inline base64 previews to avoid QuotaExceededError; signed image URLs refresh on load
    const safeReport = snapshot.aiReport ? { ...snapshot.aiReport } : null
    if (safeReport && typeof safeReport.originalImage === 'string' && safeReport.originalImage.startsWith('data:') && safeReport.originalImage.length > 200000) {
      delete safeReport.originalImage
    }
    const safePreview =
      typeof snapshot.imagePreview === 'string' && snapshot.imagePreview.length <= 220000
        ? snapshot.imagePreview
        : null
    sessionStorage.setItem(
      ACTIVE_REPORT_STORAGE_KEY,
      JSON.stringify({
        aiReport: safeReport,
        formData: snapshot.formData || null,
        reportMetadata: snapshot.reportMetadata || null,
        imagePreview: safePreview,
        savedAt: Date.now(),
      })
    )
    purgeLegacyPatientLocalStorage()
  } catch {
    // QuotaExceededError is non-fatal
  }
}

export function loadActiveWebReportState() {
  if (typeof window === 'undefined') return null
  try {
    purgeLegacyPatientLocalStorage()
    const raw = sessionStorage.getItem(ACTIVE_REPORT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !parsed.aiReport) return null
    return parsed
  } catch {
    return null
  }
}

export function clearActiveWebReportState() {
  if (typeof window === 'undefined') return
  sessionStorage.removeItem(ACTIVE_REPORT_STORAGE_KEY)
  purgeLegacyPatientLocalStorage()
}

export function getSavedWebPatientUser() {
  if (typeof window === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(AUTH_USER_STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function setSavedWebPatientUser(user) {
  if (typeof window === 'undefined') return
  purgeLegacyPatientLocalStorage()
  if (user) {
    sessionStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(user))
  } else {
    sessionStorage.removeItem(AUTH_USER_STORAGE_KEY)
  }
}

async function extractJsonError(response, fallback) {
  try {
    const data = await response.json()
    if (typeof data?.detail === 'string' && data.detail.trim()) return data.detail
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      return data.detail.map((item) => item?.msg || JSON.stringify(item)).join('; ')
    }
    if (typeof data?.message === 'string' && data.message.trim()) return data.message
  } catch {
    const txt = await response.text().catch(() => '')
    if (txt && txt.length < 250) return txt
  }
  return fallback || `Request failed (HTTP ${response.status})`
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Request timed out. Please check your network connection and retry.')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

const UPLOAD_MAX_DIMENSION = 1280;
const UPLOAD_JPEG_QUALITY = 0.82;
const UPLOAD_TIMEOUT_MS = 45000;

export async function compressImageFileForUpload(file) {
  if (
    typeof window === 'undefined' ||
    !(file instanceof Blob) ||
    !file.type?.startsWith('image/') ||
    file.size <= 350 * 1024
  ) {
    return file;
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        URL.revokeObjectURL(url);
        let { naturalWidth: w, naturalHeight: h } = img;
        if (w > UPLOAD_MAX_DIMENSION || h > UPLOAD_MAX_DIMENSION) {
          const scale = UPLOAD_MAX_DIMENSION / Math.max(w, h);
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          (blob) => {
            if (!blob || blob.size >= file.size) {
              resolve(file);
              return;
            }
            const name = file instanceof File && file.name ? file.name.replace(/\.[^.]+$/, '.jpg') : 'foot_scan.jpg';
            resolve(new File([blob], name, { type: 'image/jpeg' }));
          },
          'image/jpeg',
          UPLOAD_JPEG_QUALITY
        );
      } catch {
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export const submitPatientDiagnostic = async (imageFileOrPayload, clinicalDataArg = {}, options = {}) => {
  let imageFile = imageFileOrPayload;
  let clinicalData = clinicalDataArg;

  if (imageFileOrPayload && !(imageFileOrPayload instanceof Blob) && !(imageFileOrPayload instanceof File)) {
    imageFile = imageFileOrPayload.imageFile || imageFileOrPayload.imageBlob || imageFileOrPayload.file;
    clinicalData = { ...imageFileOrPayload, ...clinicalDataArg };
  }

  if (!imageFile) throw new Error("A wound capture image is required.");

  const patientIdentifier = String(
    clinicalData.id || clinicalData.patientId || `PAT-${Date.now().toString().slice(-6)}`
  );

  const clinicalJson = {
    name: clinicalData.name || clinicalData.patientName,
    age: clinicalData.age,
    gender: clinicalData.gender,
    diabetesType: clinicalData.diabetesType,
    hba1c: clinicalData.hba1c || "Not recorded",
    site: clinicalData.isHindfoot ? 'hindfoot' : 'forefoot',
    ischemia: clinicalData.hasIschemia ? 'reduced_or_absent' : 'intact',
    neuropathy: clinicalData.hasNeuropathy ? 'loss_of_sensation' : 'intact',
    bacterialInfection: clinicalData.hasInfection ? 'present' : 'none',
    depth: clinicalData.isDeep ? 'deep_ulcer_or_bone' : 'superficial',
    has_infection: Boolean(clinicalData.hasInfection),
    has_neuropathy: clinicalData.hasNeuropathy ?? false,
    consentAccepted: Boolean(clinicalData.consentAccepted ?? true),
    consentVersion: clinicalData.consentVersion || '2026-12-v1',
    area: 'unknown',
    symptomFlags: {
      swelling: Boolean(clinicalData.hasInfection),
      warmth: false,
      redness: Boolean(clinicalData.hasInfection),
      numbness: clinicalData.hasNeuropathy ?? false,
      tingling: false,
      ulcer: false,
    },
  };

  const optimizedImage = await compressImageFileForUpload(imageFile);

  const formData = new FormData();
  formData.append("image", optimizedImage);
  formData.append("patient_identifier", patientIdentifier);
  formData.append("clinical_data", JSON.stringify(clinicalJson));

  if (typeof clinicalData.latitude === 'number' && !Number.isNaN(clinicalData.latitude)) {
    formData.append("latitude", String(clinicalData.latitude));
  }
  if (typeof clinicalData.longitude === 'number' && !Number.isNaN(clinicalData.longitude)) {
    formData.append("longitude", String(clinicalData.longitude));
  }
  if (clinicalData.cropData && typeof clinicalData.cropData === 'object') {
    formData.append("crop_data", JSON.stringify(clinicalData.cropData));
  }

  const controller = new AbortController();
  const externalSignal = options?.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timeoutId = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

  try {
    const token = getPatientSessionToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (options?.idempotencyKey) headers['Idempotency-Key'] = String(options.idempotencyKey);

    const response = await fetch(`${API_BASE_URL}/api/v1/screenings`, {
      method: "POST",
      headers,
      body: formData,
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const err = new Error(errorData.detail || `Diagnostic inference failed with status ${response.status}`);
      err.status = response.status;
      throw err;
    }

    const resData = await response.json();
    if (resData.sessionToken) {
      setPatientSessionToken(resData.sessionToken);
    }
    return {
      ...resData,
      patient_id: resData.patient_id || resData.patientIdentifier || patientIdentifier,
    };
  } catch (error) {
    if (externalSignal?.aborted) {
      const cancelErr = new Error('Upload cancelled.');
      cancelErr.name = 'AbortError';
      cancelErr.isCancelled = true;
      throw cancelErr;
    }
    if (error?.name === 'AbortError') {
      throw new Error('Upload timed out after 45 seconds. Check your signal and try again.');
    }
    console.error("Diagnostic Dispatch Error:", error);
    throw error;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
};

export const fetchPatientDoctorReview = async (patientId, reportNumber = null) => {
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const qs = reportNumber ? `?report_number=${encodeURIComponent(reportNumber)}` : '';
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/doctor-review${qs}`, {
    headers,
  }, 15000);
  if (response.status === 401 || response.status === 403) {
    const err = new Error('Your session has expired. Please sign in or re-enter your Report Number and Access Code.');
    err.status = response.status;
    throw err;
  }
  if (!response.ok) return null;
  return await response.json();
};

export const submitPatientReverification = async (patientId, patientNotes = '', extraPhotos = [], reportNumber = null) => {
  const token = getPatientSessionToken();
  const headers = { "Content-Type": "application/json" };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/reverify`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      patientNotes,
      extraPhotos,
      ...(reportNumber ? { reportNumber } : {}),
    }),
  }, 35000);

  if (!response.ok) {
    throw new Error(await extractJsonError(response, `Re-verification request failed (HTTP ${response.status})`));
  }

  return await response.json();
};

export const fetchPatientReferrals = async (patientId) => {
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/referrals`, {
    headers,
  }, 15000);
  if (!response.ok) return [];
  const data = await response.json().catch(() => ({}));
  return Array.isArray(data?.referrals) ? data.referrals : [];
};

export const fetchFreshPdfLink = async (reportNumber) => {
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/reports/${encodeURIComponent(reportNumber)}/pdf-link`, {
    headers,
  }, 15000);
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  return data?.url || data?.pdfUrl || null;
};

export const fetchFreshImageLink = async (reportNumber) => {
  if (!reportNumber) return null;
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/reports/${encodeURIComponent(reportNumber)}/image-link`, {
    headers,
  }, 15000);
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  return data?.url || data?.imageUrl || null;
};

export const lookupWalkinReport = async (reportNumber, accessCode) => {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/screenings/lookup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reportNumber: String(reportNumber || '').trim().toUpperCase(),
      accessCode: String(accessCode || '').trim().toUpperCase(),
    }),
  }, 20000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, 'Report number or access code did not match.'));
  }
  const data = await response.json();
  if (data?.sessionToken) {
    setPatientSessionToken(data.sessionToken);
  }
  return data;
};

export const loginPatientAccount = async (email, password) => {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/patient-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: String(email || '').trim().toLowerCase(),
      password: String(password || ''),
    }),
  }, 20000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, 'Invalid email or password.'));
  }
  const data = await response.json();
  if (data?.accessToken) {
    setPatientSessionToken(data.accessToken);
  }
  if (data?.user) {
    setSavedWebPatientUser(data.user);
  }
  return data;
};

export const registerPatientAccount = async ({ name, email, password, consentAccepted = true }) => {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: String(name || '').trim(),
      email: String(email || '').trim().toLowerCase(),
      password: String(password || ''),
      consent_accepted: Boolean(consentAccepted),
      consent_version: '2026-12-v1',
    }),
  }, 20000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, 'Account registration failed.'));
  }
  const data = await response.json();
  if (data?.accessToken) {
    setPatientSessionToken(data.accessToken);
  }
  if (data?.user) {
    setSavedWebPatientUser(data.user);
  }
  return data;
};

export const requestPatientPasswordReset = async (email) => {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/password-reset-request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: String(email || '').trim().toLowerCase() }),
  }, 20000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, 'Could not request password reset code.'));
  }
  return await response.json();
};

export const confirmPatientPasswordReset = async (email, code, newPassword) => {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/password-reset-confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: String(email || '').trim().toLowerCase(),
      code: String(code || '').trim(),
      new_password: String(newPassword || ''),
    }),
  }, 20000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, 'Could not verify reset code or update password.'));
  }
  return await response.json();
};

export const fetchAuthenticatedReports = async () => {
  const token = getPatientSessionToken();
  if (!token) return [];
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/reports?summary=true&limit=30`, {
    headers: { Authorization: `Bearer ${token}` },
  }, 20000);
  if (response.status === 401 || response.status === 403) {
    const err = new Error('Your session expired. Please sign in again.');
    err.status = response.status;
    throw err;
  }
  if (!response.ok) {
    throw new Error(await extractJsonError(response, 'Could not fetch saved screening reports.'));
  }
  const data = await response.json().catch(() => []);
  return Array.isArray(data) ? data : [];
};

export const fetchAuthenticatedReportDetail = async (reportNumber) => {
  const token = getPatientSessionToken();
  if (!token || !reportNumber) return null;
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/reports/${encodeURIComponent(reportNumber)}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, 20000);
  if (!response.ok) return null;
  return await response.json().catch(() => null);
};

export const fetchPatientProfile = async () => {
  const token = getPatientSessionToken();
  if (!token) return null;
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/profile/me`, {
    headers: { Authorization: `Bearer ${token}` },
  }, 15000);
  if (!response.ok) return null;
  return await response.json().catch(() => null);
};

export const fetchServerFhirBundle = async (identifier) => {
  const token = getPatientSessionToken();
  if (!token || !identifier) return null;
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/fhir/Bundle/${encodeURIComponent(identifier)}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, 20000);
  if (!response.ok) return null;
  return await response.json().catch(() => null);
};

export const fetchPatientAppointments = async () => {
  const token = getPatientSessionToken();
  if (!token) return [];
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/appointments`, {
    headers: { Authorization: `Bearer ${token}` },
  }, 15000);
  if (!response.ok) return [];
  const data = await response.json().catch(() => []);
  return Array.isArray(data) ? data : [];
};

export const cancelPatientAppointment = async (appointmentId) => {
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'DELETE',
    headers,
  }, 15000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, `Could not cancel appointment (HTTP ${response.status})`));
  }
  return await response.json();
};

export const reschedulePatientAppointment = async (appointmentId, { preferredDate, preferredTime, notes }) => {
  const token = getPatientSessionToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const bodyObj = {
    preferred_date: preferredDate,
    preferred_time: preferredTime,
    status: 'RESCHEDULED',
  };
  if (notes !== undefined) {
    bodyObj.notes = notes;
  }
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(bodyObj),
  }, 15000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, `Could not reschedule appointment (HTTP ${response.status})`));
  }
  return await response.json();
};

export const bookPatientAppointment = async ({
  patientIdentifier,
  patientName,
  reason,
  preferredDate,
  preferredTime = '',
  notes = '',
}) => {
  const token = getPatientSessionToken();
  const headers = { "Content-Type": "application/json" };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/appointments`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      patient_identifier: patientIdentifier,
      patient_name: patientName,
      reason,
      preferred_date: preferredDate,
      preferred_time: preferredTime,
      notes,
    }),
  }, 20000);

  if (!response.ok) {
    throw new Error(await extractJsonError(response, `Appointment booking failed (HTTP ${response.status})`));
  }

  return await response.json();
};

export const logoutPatientWebSession = async () => {
  const token = getPatientSessionToken();
  if (token) {
    try {
      await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }, 6000);
    } catch {
      // Best-effort server revocation
    }
  }
  setPatientSessionToken(null);
  setSavedWebPatientUser(null);
  clearActiveWebReportState();
};

export const deleteWalkinReport = async (reportNumber, accessCode = '') => {
  const token = getPatientSessionToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const cleanRep = String(reportNumber || '').trim().toUpperCase();
  const cleanCode = String(accessCode || '').trim().toUpperCase();

  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/screenings/walkin/${encodeURIComponent(cleanRep)}`, {
    method: 'DELETE',
    headers,
    body: JSON.stringify(cleanCode ? { accessCode: cleanCode } : {}),
  }, 20000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, 'Could not delete walk-in screening report.'));
  }
  const data = await response.json();
  clearActiveWebReportState();
  setPatientSessionToken(null);
  return data;
};

export const deleteAuthenticatedAccount = async () => {
  const token = getPatientSessionToken();
  if (!token) throw new Error('Please sign in to delete your account.');
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/account`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  }, 20000);
  if (!response.ok) {
    throw new Error(await extractJsonError(response, 'Could not delete account.'));
  }
  const data = await response.json();
  setPatientSessionToken(null);
  setSavedWebPatientUser(null);
  clearActiveWebReportState();
  return data;
};

export const checkBackendHealth = async () => {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/health`, {}, 5000);
    if (!res.ok) return false;
    const data = await res.json();
    return data.status === "ONLINE" || data.database === "connected";
  } catch {
    return false;
  }
};
