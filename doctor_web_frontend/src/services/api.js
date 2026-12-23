// Heal6 Frontend API Client for FastAPI backend integration with graceful local fallback

const getApiBaseUrl = () => {
  const runtimeUrl =
    (typeof window !== 'undefined' && window.__HEAL6_CONFIG__?.apiUrl
      ? String(window.__HEAL6_CONFIG__.apiUrl).trim().replace(/\/+$/, '')
      : '')
  if (runtimeUrl) {
    return runtimeUrl
  }
  const envUrl = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
  if (envUrl) {
    return envUrl
  }
  // Production builds (including Docker Compose Nginx on :5173 or cloud reverse proxies) ALWAYS use same-origin relative /api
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

export function notifyAuthExpired(reason = 'Your clinical session expired. Please sign in again.') {
  if (typeof window === 'undefined') return
  setAuthToken(null)
  window.dispatchEvent(new CustomEvent('heal6:auth-expired', { detail: { reason } }))
}

export async function extractApiError(response, fallback) {
  if (response.status === 401 && getAuthToken()) {
    notifyAuthExpired()
  }
  try {
    const data = await response.json()
    if (typeof data?.detail === 'string' && data.detail.trim()) return data.detail
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      return data.detail.map((item) => item?.msg || JSON.stringify(item)).join('; ')
    }
    if (typeof data?.message === 'string' && data.message.trim()) return data.message
  } catch {
    const txt = await response.text().catch(() => '')
    if (txt && txt.length < 300) return txt
  }
  return fallback || `Request failed (HTTP ${response.status})`
}

export function getAuthHeaders(extra = {}) {
  const headers = { ...extra }
  const token = getAuthToken()
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
  return headers
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Request timed out — please check your clinic network connection.')
    }
    throw err
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * Fetch detailed backend health status (database, modelsReady, storage)
 */
export async function checkBackendHealthDetails() {
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 3500)

    const response = await fetch(`${API_BASE_URL}/health`, {
      method: 'GET',
      signal: controller.signal
    })
    clearTimeout(timeoutId)
    if (!response.ok) return { reachable: false, status: 'OFFLINE', database: 'unavailable', modelsReady: false }
    const data = await response.json()
    const dbConnected = data.database === 'connected' || data.status === 'ONLINE'
    return {
      reachable: dbConnected,
      status: data.status || (dbConnected ? 'ONLINE' : 'DEGRADED'),
      database: data.database || (dbConnected ? 'connected' : 'unavailable'),
      modelsReady: Boolean(data.modelsReady ?? data.status === 'ONLINE'),
      storageBackend: data.storageBackend || 'local'
    }
  } catch {
    return { reachable: false, status: 'OFFLINE', database: 'unavailable', modelsReady: false }
  }
}

/**
 * Check if the Heal6 FastAPI backend database is reachable (even if ML models are still warming)
 */
export async function checkBackendStatus() {
  const details = await checkBackendHealthDetails()
  return details.reachable
}

/**
 * Fetch the active patient triage queue directly from the backend
 */
export async function fetchPatientQueue(params = {}) {
  try {
    const qs = new URLSearchParams()
    if (params.includeArchived) qs.set('include_archived', 'true')
    if (params.archivedOnly) qs.set('archived_only', 'true')
    if (params.search) qs.set('search', params.search)
    if (params.risk) qs.set('risk', params.risk)
    if (params.verified !== undefined && params.verified !== null) qs.set('verified', String(params.verified))
    if (params.reverifyOnly) qs.set('reverify_only', 'true')
    if (params.sortBy) qs.set('sort_by', params.sortBy)
    if (params.limit) qs.set('limit', String(params.limit))
    if (params.offset) qs.set('offset', String(params.offset))
    const queryStr = qs.toString()
    const url = `${API_BASE_URL}/api/v1/patients/queue${queryStr ? `?${queryStr}` : ''}`

    const response = await fetchWithTimeout(url, { headers: getAuthHeaders() }, 20000)
    if (!response.ok) {
      const msg = await extractApiError(response, `Server returned ${response.status}`)
      throw new Error(msg)
    }
    const headerTotal = parseInt(response.headers.get('X-Total-Count') || '', 10)
    const data = await response.json()
    return {
      success: true,
      data,
      totalCount: Number.isFinite(headerTotal) ? headerTotal : (Array.isArray(data) ? data.length : 0),
      isLiveBackend: true
    }
  } catch (error) {
    console.warn('[Heal6 API] Could not fetch live patient queue:', error)
    return {
      success: false,
      error: error.message,
      totalCount: 0,
      isLiveBackend: false
    }
  }
}

/**
 * Fetch clinic appointments for the physician with optional date, status, search & pagination
 */
export async function fetchDoctorAppointments(dateOrParams = null) {
  try {
    const params =
      dateOrParams && typeof dateOrParams === 'object'
        ? dateOrParams
        : { date: dateOrParams }
    const qs = new URLSearchParams()
    if (params.date) qs.set('date', params.date)
    if (params.status && params.status !== 'ALL') qs.set('status', params.status)
    if (params.search) qs.set('search', params.search)
    if (params.limit) qs.set('limit', String(params.limit))
    if (params.offset) qs.set('offset', String(params.offset))
    const qStr = qs.toString()
    const url = `${API_BASE_URL}/api/v1/appointments/doctor${qStr ? `?${qStr}` : ''}`
    const response = await fetchWithTimeout(url, { headers: getAuthHeaders() }, 15000)
    if (!response.ok) {
      if (response.status === 401 && getAuthToken()) notifyAuthExpired()
      return { success: false, data: [], totalCount: 0 }
    }
    const headerTotal = parseInt(response.headers.get('X-Total-Count') || '', 10)
    const data = await response.json()
    const rows = Array.isArray(data) ? data : []
    return {
      success: true,
      data: rows,
      totalCount: Number.isFinite(headerTotal) ? headerTotal : rows.length
    }
  } catch (err) {
    console.warn('[Heal6 API] Could not fetch doctor appointments:', err)
    return { success: false, data: [], totalCount: 0 }
  }
}

/**
 * Token Storage Helpers (Session-scoped so closing shared clinic browser tabs ends the session)
 */
export function getAuthToken() {
  if (typeof window === 'undefined') return null
  return sessionStorage.getItem('heal6_doctor_jwt')
}

export function setAuthToken(token) {
  if (typeof window === 'undefined') return
  // Always purge any legacy persistent localStorage token
  localStorage.removeItem('heal6_doctor_jwt')
  if (token) {
    sessionStorage.setItem('heal6_doctor_jwt', token)
  } else {
    sessionStorage.removeItem('heal6_doctor_jwt')
  }
}

export function logoutDoctor() {
  const token = getAuthToken()
  if (token && typeof fetch === 'function') {
    fetch(`${API_BASE_URL}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      keepalive: true,
    }).catch(() => {})
  }
  setAuthToken(null)
}

/**
 * Physician Login & JWT Token Exchange (strict backend verification — no offline bypass)
 */
export async function loginDoctor({ email, password, department }) {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, department })
    })

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}))
      return {
        success: false,
        error: errData.detail || `Authentication failed (HTTP ${response.status})`,
        isLiveBackend: true
      }
    }

    const data = await response.json()
    if (!data.access_token) {
      return { success: false, error: 'Server did not return a valid session token.', isLiveBackend: true }
    }
    setAuthToken(data.access_token)
    return { success: true, data, isLiveBackend: true }
  } catch (error) {
    return {
      success: false,
      error: 'Unable to reach the Heal6 authentication server. Verify backend connectivity and try again.',
      isLiveBackend: false
    }
  }
}

/**
 * Invite-Code Gated Clinician Account Registration
 */
export async function registerDoctor({ name, email, password, department, license, facility, inviteCode }) {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/auth/doctor-register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        email,
        password,
        department,
        license,
        facility: facility || 'Heal6 Podiatric & Limb Preservation Center',
        invite_code: inviteCode
      })
    })

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}))
      const detail = typeof errData?.detail === 'string'
        ? errData.detail
        : Array.isArray(errData?.detail)
        ? errData.detail.map((d) => d?.msg || '').filter(Boolean).join('; ')
        : ''
      return {
        success: false,
        error: detail || `Registration failed (HTTP ${response.status})`
      }
    }

    const data = await response.json()
    if (data.access_token) {
      setAuthToken(data.access_token)
    }
    return { success: true, data }
  } catch (error) {
    return {
      success: false,
      error: 'Unable to reach the Heal6 server to complete registration.'
    }
  }
}

/**
 * Verify Active Cryptographic JWT Session
 */
export async function verifyDoctorSession() {
  const token = getAuthToken()
  if (!token) return { success: false, error: 'No active session token' }

  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/auth/verify`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        setAuthToken(null)
      }
      throw new Error(`HTTP ${response.status}`)
    }
    const doctor = await response.json()
    return { success: true, doctor, isLiveBackend: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

/**
 * Fetch doctor identity from backend (authenticated)
 */
export async function fetchDoctorProfile() {
  const token = getAuthToken()
  if (!token) return { success: false, data: null }

  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    return { success: true, data }
  } catch (error) {
    return { success: false, data: null }
  }
}

export async function requestDoctorPasswordReset(email) {
  try {
    const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/password-reset-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    }, 15000)
    if (!response.ok) {
      const msg = await extractApiError(response, `HTTP ${response.status}`)
      return { success: false, error: msg }
    }
    const data = await response.json()
    return { success: true, data }
  } catch (err) {
    return {
      success: false,
      error: err?.message || 'Unable to reach clinical server. Check your connection and try again.'
    }
  }
}

export async function confirmDoctorPasswordReset(email, code, newPassword) {
  try {
    const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/password-reset-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, new_password: newPassword })
    }, 15000)
    if (!response.ok) {
      const msg = await extractApiError(response, `HTTP ${response.status}`)
      return { success: false, error: msg }
    }
    const data = await response.json()
    return { success: true, data }
  } catch (err) {
    return {
      success: false,
      error: err?.message || 'Unable to reach clinical server. Check your connection and try again.'
    }
  }
}

export async function fetchPatientById(patientId) {
  try {
    const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}`, {
      headers: getAuthHeaders(),
    }, 20000)
    if (!response.ok) {
      const msg = await extractApiError(response, `HTTP ${response.status}`)
      return { success: false, data: null, error: msg }
    }
    const data = await response.json()
    return { success: true, data }
  } catch (error) {
    return { success: false, data: null, error: error?.message || 'Failed to load patient chart.' }
  }
}

/**
 * Send wound photograph + physician clinical factors to FastAPI backend for
 * ConvNeXt infection detection, ArUco fiducial calibration, and U-Net wound boundary segmentation.
 */
export async function analyzeWoundWithBackend({
  imageFile,
  isHindfoot = false,
  hasIschemia = false,
  hasNeuropathy = false,
  isDeep = false,
  hasInfection = false,
  patientName = 'Walk-In Patient',
  patientAge = '',
  patientGender = 'Male',
  diabetesType = 'Type 2 DM',
  hba1c = '',
  patientId = null,
  patientEmail = '',
  patientPhone = '',
  locationLabel = null
}) {
  try {
    if (!imageFile) {
      return {
        success: false,
        error: 'A real clinical photograph is required before running AI wound analysis.',
        isLiveBackend: false,
      }
    }
    const formData = new FormData()
    formData.append('file', imageFile)

    formData.append('is_hindfoot', String(isHindfoot))
    formData.append('has_ischemia', String(hasIschemia))
    formData.append('has_neuropathy', String(hasNeuropathy))
    formData.append('is_deep', String(isDeep))
    formData.append('has_infection', String(hasInfection))
    formData.append('patient_name', String(patientName))
    formData.append('patient_age', String(patientAge ?? ''))
    formData.append('patient_gender', String(patientGender))
    formData.append('diabetes_type', String(diabetesType))
    if (hba1c) formData.append('hba1c', String(hba1c))
    if (patientId) formData.append('patient_id', String(patientId))
    if (patientEmail) formData.append('patient_email', String(patientEmail))
    if (patientPhone) formData.append('patient_phone', String(patientPhone))
    if (locationLabel) formData.append('location_label', String(locationLabel))

    const response = await fetch(`${API_BASE_URL}/api/v1/sinbad/analyze-wound`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: formData,
    })

    if (!response.ok) {
      const msg = await extractApiError(response, `Backend returned status ${response.status}`)
      throw new Error(msg)
    }

    const data = await response.json()
    return {
      success: true,
      data,
      isLiveBackend: true,
    }
  } catch (error) {
    console.warn('[Heal6 API] Backend call failed:', error)
    return {
      success: false,
      error: error.message,
      isLiveBackend: false,
    }
  }
}

/**
 * Physician Validation / Verification of a Patient Case
 */
export async function verifyPatientReport(patientId, payload) {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/verify`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload)
  }, 25000)

  if (!response.ok) {
    const msg = await extractApiError(response, `Sign-off failed (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

/**
 * Re-verify request from patient
 */
export async function reverifyPatientReport(patientId, patientNotes = '') {
  const response = await fetch(`${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/reverify`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ patientNotes })
  })

  if (!response.ok) {
    const msg = await extractApiError(response, `Re-verification request failed (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

/**
 * Local deterministic SINBAD score calculation (0 to 6 points) — unified >=60% bacterial & >=4 critical
 */
export function calculateLocalSinbadScore({
  isHindfoot,
  hasIschemia,
  hasNeuropathy,
  isDeep,
  infectionRiskPercent = 0,
  woundAreaCm2 = 0,
}) {
  const site = isHindfoot ? 1 : 0
  const ischemia = hasIschemia ? 1 : 0
  const neuropathy = hasNeuropathy ? 1 : 0
  const depth = isDeep ? 1 : 0
  const bacterial = infectionRiskPercent >= 60 ? 1 : 0
  const area = woundAreaCm2 >= 1.0 ? 1 : 0

  const total = site + ischemia + neuropathy + depth + bacterial + area

  let triageLevel = 'LOW RISK'
  let triageColor = '#10b981'
  let healingEstimateWeeks = '3 - 4 Weeks'

  if (total >= 4) {
    triageLevel = 'CRITICAL SURGICAL EMERGENCY'
    triageColor = '#f43f5e'
    healingEstimateWeeks = '20 - 28 Weeks'
  } else if (total >= 2) {
    triageLevel = 'MODERATE RISK'
    triageColor = '#f59e0b'
    healingEstimateWeeks = '8 - 12 Weeks'
  }

  return {
    totalScore: total,
    breakdown: { site, ischemia, neuropathy, depth, bacterial, area },
    triageLevel,
    triageColor,
    healingEstimateWeeks,
  }
}

/**
 * Fetch full HL7 FHIR R4 document bundle for a given patient / assessment
 */
export async function fetchFhirBundle(identifier) {
  try {
    const response = await fetchWithTimeout(
      `${API_BASE_URL}/api/v1/fhir/Bundle/${encodeURIComponent(identifier)}`,
      { headers: getAuthHeaders() },
      25000
    )
    if (!response.ok) {
      const msg = await extractApiError(response, `Could not load FHIR Bundle (HTTP ${response.status})`)
      throw new Error(msg)
    }
    const data = await response.json()
    return { success: true, data }
  } catch (error) {
    console.warn('[Heal6 FHIR] Could not fetch live FHIR bundle:', error)
    return { success: false, error: error.message }
  }
}

/**
 * Get direct download URL for HL7 FHIR R4 Bundle JSON
 */
export function getFhirDownloadUrl(identifier) {
  return `${API_BASE_URL}/api/v1/fhir/Bundle/${encodeURIComponent(identifier)}/download`
}

/**
 * Phase 9: Generate Autonomous IWGDF Scribe Note via Clinical RAG
 */
export async function generateClinicalScribeNote(patientData) {
  try {
    const headers = { 'Content-Type': 'application/json' }
    const token = getAuthToken()
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
    }

    const volMm3 =
      patientData.craterVolumeMm3 ??
      patientData.crater_volume_mm3 ??
      (patientData.woundVolumeCm3 != null ? Number(patientData.woundVolumeCm3) * 1000 : 0)

    const payload = {
      patient_id: patientData.id || patientData.patient_id || 'PT-UNKNOWN',
      patient_name: patientData.name || 'Anonymous Patient',
      age: patientData.age != null && Number(patientData.age) > 0 ? Number(patientData.age) : null,
      gender: patientData.gender || 'Unknown',
      diabetes_type: patientData.diabetesType || patientData.diabetes_type || 'Not recorded',
      hba1c: patientData.hba1c || 'Not recorded',
      wound_location: patientData.locationLabel || patientData.wound_location || 'Plantar Foot',
      wound_area_cm2: Number(patientData.woundAreaCm2 ?? patientData.area_cm2 ?? 0),
      crater_volume_mm3: Number(volMm3 || 0),
      woundVolumeCm3: patientData.woundVolumeCm3 != null ? Number(patientData.woundVolumeCm3) : undefined,
      max_depth_mm: Number(patientData.maxDepthMm ?? patientData.max_depth_mm ?? 0),
      meanDepthMm: Number(patientData.meanDepthMm ?? patientData.mean_depth_mm ?? 0),
      infection_risk_percent: Number(patientData.infectionRiskPercent ?? patientData.infection_risk ?? 0),
      calculatedSinbad: patientData.calculatedSinbad != null ? Number(patientData.calculatedSinbad) : undefined,
      bacterialScore: patientData.bacterialScore != null ? Number(patientData.bacterialScore) : undefined,
      areaScore: patientData.areaScore != null ? Number(patientData.areaScore) : undefined,
      is_deep: patientData.depthScore === 1 || Boolean(patientData.isDeep),
      has_neuropathy: patientData.neuropathyScore === 1 || Boolean(patientData.hasNeuropathy),
      has_ischemia: patientData.ischemiaScore === 1 || Boolean(patientData.hasIschemia),
      is_hindfoot: patientData.siteScore === 1 || Boolean(patientData.isHindfoot),
      arucoDetected: patientData.arucoDetected ?? patientData.aruco_detected ?? undefined,
      arucoCalibration: patientData.arucoCalibration != null ? Number(patientData.arucoCalibration) : undefined,
      tissueBreakdown: patientData.tissueBreakdown || undefined,
      dti_index: Number(patientData.dtiIndex ?? 0)
    }

    const response = await fetch(`${API_BASE_URL}/api/v1/rag/generate-scribe-note`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    })

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}))
      throw new Error(errBody.detail || `Clinical scribe service returned HTTP ${response.status}`)
    }

    const data = await response.json()
    return { success: true, data, isLiveBackend: true }
  } catch (error) {
    console.error('[Heal6 RAG] Backend scribe generation failed:', error)
    return {
      success: false,
      error: error?.message || 'Unable to reach clinical SOAP scribe backend. Please verify your connection and retry.',
      data: null,
      isLiveBackend: false
    }
  }
}

/**
 * Phase 9: Query authoritative IWGDF guidelines with semantic retrieval
 */
export async function queryClinicalGuidelines(query, patientContext = null) {
  try {
    const headers = { 'Content-Type': 'application/json' }
    const token = getAuthToken()
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
    }

    const response = await fetch(`${API_BASE_URL}/api/v1/rag/query-guidelines`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, patient_context: patientContext })
    })

    if (!response.ok) {
      const msg = await extractApiError(response, `Guideline query failed (HTTP ${response.status})`)
      throw new Error(msg)
    }
    const data = await response.json()
    return { success: true, data, isLiveBackend: true }
  } catch (error) {
    console.warn('[Heal6 RAG] Guideline query failed:', error)
    return {
      success: false,
      error: error?.message || 'Clinical guideline service is currently unavailable.',
      data: null,
      isLiveBackend: false
    }
  }
}

/**
 * Phase 9: Fetch full IWGDF 2023 Guideline Catalog
 */
export async function fetchGuidelineCatalog() {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/rag/guideline-catalog`, { headers: getAuthHeaders() })
    if (!response.ok) {
      const msg = await extractApiError(response, `Guideline catalog failed (HTTP ${response.status})`)
      throw new Error(msg)
    }
    const data = await response.json()
    return { success: true, data, isLiveBackend: true }
  } catch (error) {
    return {
      success: false,
      error: error?.message || 'Unable to load IWGDF 2023 guideline catalog.',
      data: null,
      isLiveBackend: false
    }
  }
}

/**
 * Full Clinic-Wide Population Epidemiology Summary (computed across all records in DB, never capped at 100)
 */
export async function fetchClinicAnalyticsSummary({ includeArchived = false, slice = 'all', etiology = 'all' } = {}) {
  try {
    const qs = new URLSearchParams()
    if (includeArchived) qs.set('include_archived', 'true')
    if (slice) qs.set('slice', slice)
    if (etiology) qs.set('etiology', etiology)
    const response = await fetchWithTimeout(
      `${API_BASE_URL}/api/v1/patients/analytics/summary?${qs.toString()}`,
      { headers: getAuthHeaders() },
      20000
    )
    if (!response.ok) {
      const msg = await extractApiError(response, `Analytics summary unavailable (HTTP ${response.status})`)
      return { success: false, error: msg, data: null }
    }
    const data = await response.json()
    return { success: true, data }
  } catch (error) {
    return { success: false, error: error?.message || 'Could not load clinic analytics summary.', data: null }
  }
}

/**
 * Clinician Patient Demographics Edit, Chart Merge, and Permanent Delete
 */
export async function updatePatientDemographics(patientId, payload) {
  const response = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}`,
    {
      method: 'PATCH',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    },
    20000
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Could not update patient profile (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

export async function deletePatientChart(patientId) {
  const response = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}?confirm=true`,
    {
      method: 'DELETE',
      headers: getAuthHeaders()
    },
    20000
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Could not delete patient chart (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

export async function mergePatientCharts(targetPatientId, sourcePatientId) {
  const response = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(targetPatientId)}/merge`,
    {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ sourcePatientId })
    },
    20000
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Could not merge patient charts (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

/**
 * Clinic Admin Staff & RBAC Management
 */
export async function fetchClinicStaff() {
  const response = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/auth/clinic-staff`,
    { headers: getAuthHeaders() },
    15000
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Could not load clinic staff (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

export async function updateClinicStaffMember(email, payload) {
  const response = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/auth/clinic-staff/${encodeURIComponent(email)}`,
    {
      method: 'PATCH',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    },
    15000
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Could not update staff member (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

/**
 * Live Vascular / Specialist Referral Dispatch & History
 */
export async function dispatchVascularReferral(patientId, payload) {
  const headers = { 'Content-Type': 'application/json' }
  const token = getAuthToken()
  if (token) headers['Authorization'] = `Bearer ${token}`

  const response = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/referrals`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    },
    20000
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Referral dispatch failed (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

export async function fetchPatientReferrals(patientId) {
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/referrals`,
      { headers: getAuthHeaders() }
    )
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    return { success: true, referrals: data.referrals || [] }
  } catch (error) {
    return { success: false, referrals: [] }
  }
}

/**
 * Group B.1: Fetch multi-scan longitudinal history for a single patient
 */
export async function fetchPatientHistory(patientId, limit = 30) {
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/history?limit=${limit}`,
      { headers: getAuthHeaders() }
    )
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    return { success: true, assessments: data.assessments || [], count: data.count || 0 }
  } catch (error) {
    return { success: false, assessments: [], count: 0 }
  }
}

/**
 * Group B.3: Update or cancel a clinic appointment from the Doctor Portal
 */
export async function updateDoctorAppointment(appointmentId, payload) {
  const headers = { 'Content-Type': 'application/json', ...getAuthHeaders() }
  const response = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/appointments/${encodeURIComponent(appointmentId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(payload)
    },
    20000
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Appointment update failed (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

/**
 * Create a clinician-booked confirmed follow-up appointment (automatically links to mobile user if MRN matches)
 */
export async function createDoctorAppointment({
  patientIdentifier = '',
  patientName = '',
  reason = 'Diabetic Foot Follow-Up',
  preferredDate,
  preferredTime = '10:00 AM',
  notes = ''
}) {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/appointments`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      patient_identifier: patientIdentifier,
      patient_name: patientName,
      reason,
      preferred_date: preferredDate,
      preferred_time: preferredTime,
      notes
    })
  }, 20000)
  if (!response.ok) {
    const msg = await extractApiError(response, `Could not book follow-up (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

/**
 * Archive or restore a patient case from the active triage queue
 */
export async function archivePatient(patientId) {
  const response = await fetch(
    `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/archive`,
    { method: 'POST', headers: getAuthHeaders() }
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Could not archive patient (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

export async function unarchivePatient(patientId) {
  const response = await fetch(
    `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/unarchive`,
    { method: 'POST', headers: getAuthHeaders() }
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Could not restore patient (HTTP ${response.status})`)
    throw new Error(msg)
  }
  return await response.json()
}

/**
 * Search registered mobile app patients (by name, email, or phone) to link clinic intake scans
 */
export async function lookupMobilePatients(query) {
  const q = String(query || '').trim()
  if (q.length < 2) return { success: true, patients: [] }
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/patients/lookup-mobile?query=${encodeURIComponent(q)}`,
      { headers: getAuthHeaders() }
    )
    if (!response.ok) {
      if (response.status === 401) notifyAuthExpired()
      return { success: false, patients: [] }
    }
    const data = await response.json()
    return { success: true, patients: Array.isArray(data?.patients) ? data.patients : [] }
  } catch {
    return { success: false, patients: [] }
  }
}

/**
 * Fetch fresh signed PDF download URL for an official backend-generated ReportLab clinical PDF
 */
export async function fetchOfficialPdfLink(reportNumber) {
  if (!reportNumber) throw new Error('No report number linked to this assessment.')
  const response = await fetch(
    `${API_BASE_URL}/api/v1/reports/${encodeURIComponent(reportNumber)}/pdf-link`,
    { headers: getAuthHeaders() }
  )
  if (!response.ok) {
    const msg = await extractApiError(response, `Official PDF not available (HTTP ${response.status})`)
    throw new Error(msg)
  }
  const data = await response.json()
  return data?.url || data?.pdfUrl || ''
}

/**
 * Fetch full-resolution signed scan image URL for clinical zoom lightbox
 */
export async function fetchFullReportImageLink(reportNumber) {
  if (!reportNumber) return ''
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/reports/${encodeURIComponent(reportNumber)}/image-link`,
      { headers: getAuthHeaders() }
    )
    if (!response.ok) return ''
    const data = await response.json()
    return data?.url || data?.imageUrl || ''
  } catch {
    return ''
  }
}

/**
 * Fetch full-resolution patient re-verification photo blob URL with doctor Bearer auth
 */
export async function fetchReverifyPhotoBlobUrl(patientId, filename) {
  if (!patientId || !filename) return ''
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/patients/${encodeURIComponent(patientId)}/reverify-photos/${encodeURIComponent(filename)}`,
      { headers: getAuthHeaders() }
    )
    if (!response.ok) return ''
    const blob = await response.blob()
    return URL.createObjectURL(blob)
  } catch {
    return ''
  }
}



