/**
 * Industrial API Engine for Patient Intake (Web Portal)
 * Stores patient-scoped sessionToken returned on scan submission so polling,
 * re-verification, and clinic booking remain strictly authorized to this patient's own case.
 */
const getApiBaseUrl = () => {
  const envUrl = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
  if (envUrl) {
    return envUrl
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const { protocol, hostname, port } = window.location
    const isViteDevPort = port === '5173' || port === '5174'
    if (!isViteDevPort) {
      return ''
    }
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      return `${protocol}//${hostname}:8000`
    }
  }
  return 'http://127.0.0.1:8000'
}

export const API_BASE_URL = getApiBaseUrl()

const SESSION_TOKEN_KEY = 'heal6_patient_session_jwt'

export function getPatientSessionToken() {
  if (typeof window === 'undefined') return null
  return sessionStorage.getItem(SESSION_TOKEN_KEY) || localStorage.getItem('heal6_patient_jwt')
}

export function setPatientSessionToken(token) {
  if (typeof window === 'undefined') return
  if (token) {
    sessionStorage.setItem(SESSION_TOKEN_KEY, token)
  } else {
    sessionStorage.removeItem(SESSION_TOKEN_KEY)
    localStorage.removeItem('heal6_patient_jwt')
  }
}

const UPLOAD_MAX_DIMENSION = 1280;
const UPLOAD_JPEG_QUALITY = 0.82;
const UPLOAD_TIMEOUT_MS = 45000;

async function compressImageFileForUpload(file) {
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

export const submitPatientDiagnostic = async (imageFileOrPayload, clinicalDataArg = {}) => {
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
    depth: clinicalData.isDeep ? 'deep_ulcer_or_bone' : 'superficial',
    has_infection: false,
    has_neuropathy: clinicalData.hasNeuropathy ?? false,
    area: 'unknown',
    symptomFlags: {
      swelling: false,
      warmth: false,
      redness: false,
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

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

  try {
    const token = getPatientSessionToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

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
    if (error?.name === 'AbortError') {
      throw new Error('Upload timed out after 45 seconds. Check your signal and try again.');
    }
    console.error("Diagnostic Dispatch Error:", error);
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
};

export const fetchPatientDoctorReview = async (patientId) => {
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetch(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/doctor-review`, {
    headers,
  });
  if (!response.ok) return null;
  return await response.json();
};

export const submitPatientReverification = async (patientId, patientNotes = '', extraPhotos = [], reportNumber = null) => {
  const token = getPatientSessionToken();
  const headers = { "Content-Type": "application/json" };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetch(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/reverify`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      patientNotes,
      extraPhotos,
      ...(reportNumber ? { reportNumber } : {}),
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `Re-verification request failed with status ${response.status}`);
  }

  return await response.json();
};

export const fetchPatientReferrals = async (patientId) => {
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetch(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/referrals`, {
    headers,
  });
  if (!response.ok) return [];
  const data = await response.json().catch(() => ({}));
  return Array.isArray(data?.referrals) ? data.referrals : [];
};

export const fetchFreshPdfLink = async (reportNumber) => {
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetch(`${API_BASE_URL}/api/v1/reports/${encodeURIComponent(reportNumber)}/pdf-link`, {
    headers,
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  return data?.url || null;
};

export const fetchPatientAppointments = async () => {
  const token = getPatientSessionToken();
  if (!token) return [];
  const response = await fetch(`${API_BASE_URL}/api/v1/appointments`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return [];
  const data = await response.json().catch(() => []);
  return Array.isArray(data) ? data : [];
};

export const cancelPatientAppointment = async (appointmentId) => {
  const token = getPatientSessionToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const response = await fetch(`${API_BASE_URL}/api/v1/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'DELETE',
    headers,
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `Could not cancel appointment (HTTP ${response.status})`);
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

  const response = await fetch(`${API_BASE_URL}/api/v1/appointments`, {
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
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `Appointment booking failed (HTTP ${response.status})`);
  }

  return await response.json();
};

export const checkBackendHealth = async () => {
  try {
    const res = await fetch(`${API_BASE_URL}/health`);
    if (!res.ok) return false;
    const data = await res.json();
    return data.status === "ONLINE";
  } catch {
    return false;
  }
};
