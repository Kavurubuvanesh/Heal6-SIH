import React, { Suspense, lazy, useState, useEffect, useRef, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Menu, AlertCircle, Lock } from 'lucide-react'
import CustomCursor from './components/CustomCursor'
import Sidebar from './components/Sidebar'
import Header from './components/Header'
import ImageUploaderCard from './components/ImageUploaderCard'
import ClinicalFormCard from './components/ClinicalFormCard'
import AiResultsColumn from './components/AiResultsColumn'
import ClinicalErrorBoundary from './components/ClinicalErrorBoundary'
import LegalPagesView, { isLegalRoute } from './components/LegalPagesView'
import Heal6Logo from './components/Heal6Logo'

const LandingPage = lazy(() => import('./components/LandingPage'))
const ReportModal = lazy(() => import('./components/ReportModal'))
const ReferralModal = lazy(() => import('./components/ReferralModal'))
const FhirExportModal = lazy(() => import('./components/FhirExportModal'))
const MasterTriageQueue = lazy(() => import('./components/MasterTriageQueue'))
const PatientCommandCenter = lazy(() => import('./components/PatientCommandCenter'))
const AnalyticsView = lazy(() => import('./components/AnalyticsView'))
const WoundRegistryView = lazy(() => import('./components/WoundRegistryView'))
const DoctorAuthModal = lazy(() => import('./components/DoctorAuthModal'))
const ClinicalRAGScribeModal = lazy(() => import('./components/ClinicalRAGScribeModal'))
const ClinicStaffModal = lazy(() => import('./components/ClinicStaffModal'))
import {
  analyzeWoundWithBackend,
  fetchPatientQueue,
  fetchPatientById,
  fetchDoctorAppointments,
  updateDoctorAppointment,
  createDoctorAppointment,
  archivePatient,
  unarchivePatient,
  verifyPatientReport,
  updatePatientDemographics,
  deletePatientChart,
  mergePatientCharts,
  checkBackendHealthDetails,
  verifyDoctorSession,
  getAuthToken,
  logoutDoctor
} from './services/api'
import { triageStream } from './services/websocket'
import CriticalAlertBanner from './components/CriticalAlertBanner'

export default function App() {
  // Public legal routes (/privacy, /terms, /disclaimer, /account-deletion) accessible without login
  const [legalPath, setLegalPath] = useState(() =>
    typeof window !== 'undefined' && isLegalRoute(window.location.pathname) ? window.location.pathname : null
  )

  useEffect(() => {
    const onPop = () => {
      setLegalPath(isLegalRoute(window.location.pathname) ? window.location.pathname : null)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const openLegalPage = (path) => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', path)
    }
    setLegalPath(path)
  }

  const closeLegalPage = () => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/')
    }
    setLegalPath(null)
  }

  // Top-level View Mode: 'landing' | 'workstation' (null doctor until authenticated)
  const [viewMode, setViewMode] = useState('landing')
  const [loggedInDoctor, setLoggedInDoctor] = useState(null)
  const [authSessionEpoch, setAuthSessionEpoch] = useState(0)

  // Live Backend status & queue operational state
  const [isLiveBackend, setIsLiveBackend] = useState(false)
  const [modelsReady, setModelsReady] = useState(true)
  const [queueLoading, setQueueLoading] = useState(false)
  const [queueError, setQueueError] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [queueTotalCount, setQueueTotalCount] = useState(0)
  const [appointmentsTotalCount, setAppointmentsTotalCount] = useState(0)
  const [serverSearchTerm, setServerSearchTerm] = useState('')
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState('')
  const [idleWarningVisible, setIdleWarningVisible] = useState(false)
  const [desktopAlertsEnabled, setDesktopAlertsEnabled] = useState(
    () => typeof window !== 'undefined' && typeof Notification !== 'undefined' && Notification.permission === 'granted'
  )

  // Dynamic Patient Queue & Appointments from Backend
  const [allLiveCases, setAllLiveCases] = useState([])
  const [patientCases, setPatientCases] = useState([])
  const [doctorAppointments, setDoctorAppointments] = useState([])

  // Navigation active tab & responsive mobile drawer state
  const [activeTab, setActiveTab] = useState('queue')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [intakeError, setIntakeError] = useState('')
  const [queueNotice, setQueueNotice] = useState(null)

  // Selected Patient Case — tracked by immutable patient ID (never numeric index, so live WebSocket re-sorts never swap the open patient!)
  const [selectedPatientId, setSelectedPatientId] = useState(null)
  const [externalPatientChart, setExternalPatientChart] = useState(null)
  const patient =
    (selectedPatientId &&
      (patientCases.find((p) => p.id === selectedPatientId) ||
        allLiveCases.find((p) => p.id === selectedPatientId) ||
        (externalPatientChart &&
          String(externalPatientChart.id || '').trim().toLowerCase() ===
            String(selectedPatientId).trim().toLowerCase()
          ? externalPatientChart
          : null))) ||
    patientCases[0] ||
    allLiveCases[0] ||
    null
  const currentCaseIndex = patient ? Math.max(0, patientCases.findIndex((p) => p.id === patient.id)) : 0

  // Clinic Intake state — STRICTLY decoupled from Queue / Command Center selection so viewing a patient NEVER leaks their photo or demographics into a new intake!
  const [intakeLinkedPatientId, setIntakeLinkedPatientId] = useState(null)
  const [intakePatientName, setIntakePatientName] = useState('')
  const [intakePatientAge, setIntakePatientAge] = useState('')
  const [intakePatientGender, setIntakePatientGender] = useState('Male')
  const [intakeDiabetesType, setIntakeDiabetesType] = useState('Type 2 DM')
  const [intakeHba1c, setIntakeHba1c] = useState('')
  const [intakePatientEmail, setIntakePatientEmail] = useState('')
  const [intakePatientPhone, setIntakePatientPhone] = useState('')
  const [intakeLocationLabel, setIntakeLocationLabel] = useState('')

  const [siteHindfoot, setSiteHindfoot] = useState(false)
  const [ischemia, setIschemia] = useState(false)
  const [neuropathy, setNeuropathy] = useState(false)
  const [depthDeep, setDepthDeep] = useState(false)
  const [hasInfection, setHasInfection] = useState(false)
  const [analyzedSinbadScore, setAnalyzedSinbadScore] = useState(null)

  // Clinic Intake Image & AI State
  const [imageSrc, setImageSrc] = useState(null)
  const [imageFile, setImageFile] = useState(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [analysisStep, setAnalysisStep] = useState('')
  const [hasAnalyzed, setHasAnalyzed] = useState(false)

  // Clinic Intake AI Telemetry Outputs
  const [woundArea, setWoundArea] = useState(0)
  const [intakeMajorAxisCm, setIntakeMajorAxisCm] = useState(0)
  const [intakeMinorAxisCm, setIntakeMinorAxisCm] = useState(0)
  const [arucoScale, setArucoScale] = useState(42)
  const [intakeArucoDetected, setIntakeArucoDetected] = useState(null)
  const [infectionRisk, setInfectionRisk] = useState(0)
  const [convnextConfidence, setConvnextConfidence] = useState(0)
  const [tissueBreakdown, setTissueBreakdown] = useState({ granulation: 0, slough: 0, necrotic: 0 })
  const [healingTime, setHealingTime] = useState('Pending Analysis')
  const [triageLabel, setTriageLabel] = useState('AWAITING SCAN')
  const [triageColor, setTriageColor] = useState('#64748b')

  // Modals
  const [isReportModalOpen, setIsReportModalOpen] = useState(false)
  const [isReferralModalOpen, setIsReferralModalOpen] = useState(false)
  const [isFhirModalOpen, setIsFhirModalOpen] = useState(false)
  const [isDoctorAuthModalOpen, setIsDoctorAuthModalOpen] = useState(false)
  const [isScribeModalOpen, setIsScribeModalOpen] = useState(false)
  const [isStaffModalOpen, setIsStaffModalOpen] = useState(false)
  const [editDemoModalOpen, setEditDemoModalOpen] = useState(false)
  const [scribeNotesDraft, setScribeNotesDraft] = useState(null)

  // Real-Time Streaming & Emergency Alerting State
  const [activeAlert, setActiveAlert] = useState(null)
  const activeAlertRef = useRef(null)
  const alertQueueRef = useRef([])
  const [streamStatus, setStreamStatus] = useState({ isConnected: false, protocol: 'DISCONNECTED', latencyMs: 0 })

  const activePatientRef = useRef(null)
  const allLiveCasesRef = useRef([])
  const patientCasesRef = useRef([])
  const showArchivedRef = useRef(false)
  const desktopAlertsEnabledRef = useRef(desktopAlertsEnabled)
  const serverQueueFiltersRef = useRef({ search: '', risk: undefined, verified: undefined, reverifyOnly: undefined, sortBy: 'urgency' })
  const serverApptFiltersRef = useRef({ date: undefined, status: 'ALL', limit: 200 })
  const stepTimersRef = useRef([])
  const fetchedChartKeysRef = useRef(new Set())
  const lastLocalArchiveTsRef = useRef(0)
  const isLiveBackendRef = useRef(false)

  const setAlertAndSync = (val) => {
    activeAlertRef.current = val
    setActiveAlert(val)
  }

  const enqueueAlert = (next) => {
    if (!next) return
    const current = activeAlertRef.current
    if (!current) {
      setAlertAndSync(next)
      return
    }
    if (current.patientId === next.patientId && next.eventKind === 'critical') {
      setAlertAndSync({ ...current, ...next, isCritical: true })
      return
    }
    if (next.isCritical && !current.isCritical) {
      alertQueueRef.current = [current, ...alertQueueRef.current].slice(0, 25)
      setAlertAndSync(next)
      return
    }
    if (alertQueueRef.current.length < 25) {
      alertQueueRef.current.push(next)
    }
  }

  const dismissActiveAlert = () => {
    const next = alertQueueRef.current.shift() || null
    setAlertAndSync(next)
  }

  useEffect(() => {
    activePatientRef.current = patient
  }, [patient])

  useEffect(() => {
    allLiveCasesRef.current = allLiveCases
  }, [allLiveCases])

  useEffect(() => {
    patientCasesRef.current = patientCases
  }, [patientCases])

  useEffect(() => {
    showArchivedRef.current = showArchived
  }, [showArchived])

  useEffect(() => {
    desktopAlertsEnabledRef.current = desktopAlertsEnabled
  }, [desktopAlertsEnabled])

  useEffect(() => {
    isLiveBackendRef.current = isLiveBackend
  }, [isLiveBackend])

  useEffect(() => {
    return () => {
      stepTimersRef.current.forEach((id) => clearTimeout(id))
      stepTimersRef.current = []
    }
  }, [])

  // Clear Clinic Intake completely for a fresh walk-in or newly opened Intake screen
  const clearIntakeForm = (prefill = null) => {
    setIntakeLinkedPatientId(prefill?.patientId || null)
    setIntakePatientName(prefill?.name || '')
    setIntakePatientAge(prefill?.age ?? '')
    setIntakePatientGender(prefill?.gender || 'Male')
    setIntakeDiabetesType(prefill?.diabetesType || 'Type 2 DM')
    setIntakeHba1c(prefill?.hba1c || '')
    setIntakePatientEmail(prefill?.email || '')
    setIntakePatientPhone(prefill?.phone || '')
    setIntakeLocationLabel(prefill?.locationLabel || '')

    setSiteHindfoot(false)
    setIschemia(false)
    setNeuropathy(false)
    setDepthDeep(false)
    setHasInfection(false)
    setAnalyzedSinbadScore(null)

    setImageSrc(null)
    setImageFile(null)
    setIntakeError('')
    setHasAnalyzed(false)

    setWoundArea(0)
    setIntakeMajorAxisCm(0)
    setIntakeMinorAxisCm(0)
    setArucoScale(42)
    setIntakeArucoDetected(null)
    setInfectionRisk(0)
    setConvnextConfidence(0)
    setTissueBreakdown({ granulation: 0, slough: 0, necrotic: 0 })
    setHealingTime('Pending Analysis')
    setTriageLabel('AWAITING SCAN')
    setTriageColor('#64748b')
  }

  // Link Clinic Intake to a registered mobile patient found via search
  const handleSelectMobilePatient = (mobilePat) => {
    if (!mobilePat) return
    setIntakeLinkedPatientId(mobilePat.patientId || null)
    setIntakePatientName(mobilePat.name || '')
    setIntakePatientAge(mobilePat.age ?? '')
    setIntakePatientGender(mobilePat.gender || 'Male')
    setIntakeDiabetesType(mobilePat.diabetesType || 'Type 2 DM')
    setIntakePatientEmail(mobilePat.email || '')
    setIntakePatientPhone(mobilePat.phone || '')
    setImageSrc(null)
    setImageFile(null)
    setIntakeError('')
    setHasAnalyzed(false)
  }

  // Link Clinic Intake to an existing patient for a follow-up visit — ALWAYS clears the photo slot so a fresh photo is required!
  const handleLinkExistingIntakePatient = (existingId, selectedObj = null) => {
    if (!existingId) {
      clearIntakeForm()
      return
    }
    const found =
      selectedObj ||
      allLiveCases.find((p) => p.id === existingId) ||
      patientCases.find((p) => p.id === existingId)
    if (!found) {
      clearIntakeForm()
      return
    }
    setIntakeLinkedPatientId(found.id)
    setIntakePatientName(found.name || '')
    setIntakePatientAge(found.age ?? '')
    setIntakePatientGender(found.gender || 'Male')
    setIntakeDiabetesType(found.diabetesType || 'Type 2 DM')
    setIntakeHba1c(found.hba1c && found.hba1c !== 'Not recorded' ? found.hba1c : '')
    setIntakePatientEmail('')
    setIntakePatientPhone('')
    setIntakeLocationLabel(found.locationLabel || '')
    setSiteHindfoot(found.siteScore === 1)
    setIschemia(found.ischemiaScore === 1)
    setNeuropathy(found.neuropathyScore === 1)
    setDepthDeep(found.depthScore === 1)
    setHasInfection(found.bacterialScore === 1)
    setAnalyzedSinbadScore(null)
    // Explicitly clear prior wound image & analysis so today's fresh foot photograph must be uploaded
    setImageSrc(null)
    setImageFile(null)
    setIntakeError('')
    setHasAnalyzed(false)
    setWoundArea(0)
    setIntakeMajorAxisCm(0)
    setIntakeMinorAxisCm(0)
    setArucoScale(42)
    setIntakeArucoDetected(null)
    setInfectionRisk(0)
    setConvnextConfidence(0)
    setTissueBreakdown({ granulation: 0, slough: 0, necrotic: 0 })
    setHealingTime('Pending Analysis')
    setTriageLabel('AWAITING SCAN')
    setTriageColor('#64748b')
  }

  const handleTabChange = (nextTab) => {
    if (nextTab === 'assessment' && activeTab !== 'assessment') {
      clearIntakeForm()
    }
    if (nextTab !== 'queue') {
      setQueueNotice(null)
    }
    setEditDemoModalOpen(false)
    setActiveTab(nextTab)
  }

  // Keep activePatientRef updated when selected patient changes (NEVER overwrite Clinic Intake form/photo!)
  useEffect(() => {
    if (patient) {
      activePatientRef.current = patient
    }
  }, [patient?.id, patient?.generatedAt])

  // ----------------------------------------------------------------
  // 1. Restore Authenticated Clinician Session (ZERO patient fetches before login)
  // ----------------------------------------------------------------
  useEffect(() => {
    let isMounted = true
    const restoreSession = async () => {
      const token = getAuthToken()
      if (!token) return
      const verifyRes = await verifyDoctorSession()
      if (!isMounted) return
      if (verifyRes.success && verifyRes.doctor) {
        setLoggedInDoctor(verifyRes.doctor)
        setViewMode('workstation')
      } else {
        logoutDoctor()
        setLoggedInDoctor(null)
        setViewMode('landing')
      }
    }
    restoreSession()
    return () => {
      isMounted = false
    }
  }, [])

  // Listen for centralized 401 session expiration events from REST API & WebSocket/SSE streams
  useEffect(() => {
    const onAuthExpired = (ev) => {
      triageStream.disconnect()
      setAllLiveCases([])
      setPatientCases([])
      setDoctorAppointments([])
      setSelectedPatientId(null)
      setActiveAlert(null)
      setLoggedInDoctor(null)
      setIsReportModalOpen(false)
      setIsReferralModalOpen(false)
      setIsFhirModalOpen(false)
      setIsScribeModalOpen(false)
      setIsStaffModalOpen(false)
      setEditDemoModalOpen(false)
      setServerSearchTerm('')
      serverQueueFiltersRef.current = { search: '', risk: undefined, verified: undefined, reverifyOnly: undefined, sortBy: 'urgency' }
      serverApptFiltersRef.current = { date: undefined, status: 'ALL', limit: 200 }
      clearIntakeForm()
      setSessionExpiredNotice(ev?.detail?.reason || 'Your clinical session expired. Please sign in again to continue.')
      setIsDoctorAuthModalOpen(true)
    }
    window.addEventListener('heal6:auth-expired', onAuthExpired)
    return () => window.removeEventListener('heal6:auth-expired', onAuthExpired)
  }, [])

  // Sign out cleanly: erase session JWT, disconnect stream, and purge patient PHI from React memory
  const handleSignOut = (reason = '') => {
    logoutDoctor()
    triageStream.disconnect()
    setAllLiveCases([])
    setPatientCases([])
    setDoctorAppointments([])
    setSelectedPatientId(null)
    setExternalPatientChart(null)
    setActiveAlert(null)
    setIsReportModalOpen(false)
    setIsReferralModalOpen(false)
    setIsFhirModalOpen(false)
    setIsScribeModalOpen(false)
    setIsStaffModalOpen(false)
    setIsDoctorAuthModalOpen(false)
    setEditDemoModalOpen(false)
    setIdleWarningVisible(false)
    setServerSearchTerm('')
    serverQueueFiltersRef.current = { search: '', risk: undefined, verified: undefined, reverifyOnly: undefined, sortBy: 'urgency' }
    serverApptFiltersRef.current = { date: undefined, status: 'ALL', limit: 200 }
    clearIntakeForm()
    setSessionExpiredNotice(typeof reason === 'string' ? reason : '')
    setLoggedInDoctor(null)
    setViewMode('landing')
  }

  // 30-Minute Clinician Idle Auto-Logout on shared clinical workstations (28-min warning)
  const lastActivityRef = useRef(Date.now())
  useEffect(() => {
    if (viewMode !== 'workstation' || !loggedInDoctor) {
      setIdleWarningVisible(false)
      return
    }
    const IDLE_WARN_MS = 28 * 60 * 1000
    const IDLE_LOCK_MS = 30 * 60 * 1000
    lastActivityRef.current = Date.now()

    const bumpActivity = () => {
      lastActivityRef.current = Date.now()
      setIdleWarningVisible(false)
    }
    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll']
    events.forEach((evt) => window.addEventListener(evt, bumpActivity, { passive: true }))

    const checkIdle = setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current
      if (elapsed >= IDLE_LOCK_MS) {
        handleSignOut('Session automatically locked after 30 minutes of inactivity to protect patient privacy.')
      } else if (elapsed >= IDLE_WARN_MS) {
        setIdleWarningVisible(true)
      }
    }, 15000)

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, bumpActivity))
      clearInterval(checkIdle)
    }
  }, [viewMode, loggedInDoctor?.email])

  const triggerBackgroundNotification = (title, body) => {
    if (
      typeof document === 'undefined' ||
      !document.hidden ||
      typeof Notification === 'undefined' ||
      Notification.permission !== 'granted'
    ) {
      return
    }
    try {
      new Notification(title, { body, tag: 'heal6-clinical-alert' })
    } catch {
      // Ignore environments blocking Notification constructor
    }
  }

  const handleToggleDesktopAlerts = async () => {
    if (typeof Notification === 'undefined') return
    if (Notification.permission === 'granted') {
      setDesktopAlertsEnabled((prev) => !prev)
      return
    }
    try {
      const perm = await Notification.requestPermission()
      setDesktopAlertsEnabled(perm === 'granted')
    } catch {
      setDesktopAlertsEnabled(false)
    }
  }

  const preserveHydratedChartFields = (prev, incoming) => {
    if (!prev || !incoming) return incoming
    if (
      prev.assessmentId &&
      incoming.assessmentId &&
      String(prev.assessmentId) !== String(incoming.assessmentId)
    ) {
      return incoming
    }
    const merged = { ...incoming }
    for (const key of ['image', 'originalImage', 'aiMaskImage', 'gradcamHeatmap', 'gradcamOverlay']) {
      if (!merged[key] && prev[key]) {
        merged[key] = prev[key]
      }
    }
    const incomingMeshEmpty = !merged.mesh3d || Object.keys(merged.mesh3d).length === 0
    const prevMeshPresent = prev.mesh3d && Object.keys(prev.mesh3d).length > 0
    if (incomingMeshEmpty && prevMeshPresent) {
      merged.mesh3d = prev.mesh3d
    }
    const explicitlyNoReverify = merged.reverifyPhotoCount === 0
    if (
      !explicitlyNoReverify &&
      (!Array.isArray(merged.reverifyPhotos) || merged.reverifyPhotos.length === 0) &&
      Array.isArray(prev.reverifyPhotos) &&
      prev.reverifyPhotos.length > 0
    ) {
      merged.reverifyPhotos = prev.reverifyPhotos
    }
    if (
      prev.actionPlan &&
      typeof prev.actionPlan === 'object' &&
      merged.actionPlan &&
      typeof merged.actionPlan === 'object'
    ) {
      const nextAp = { ...merged.actionPlan }
      if (!nextAp.gradcamTelemetry && prev.actionPlan.gradcamTelemetry) {
        nextAp.gradcamTelemetry = prev.actionPlan.gradcamTelemetry
      }
      if (!explicitlyNoReverify && !nextAp.reverifyPhotos && prev.actionPlan.reverifyPhotos) {
        nextAp.reverifyPhotos = prev.actionPlan.reverifyPhotos
      }
      if (
        prev.actionPlan.volumetricMetrology &&
        typeof prev.actionPlan.volumetricMetrology === 'object' &&
        nextAp.volumetricMetrology &&
        typeof nextAp.volumetricMetrology === 'object'
      ) {
        const nextVm = { ...nextAp.volumetricMetrology }
        if (!nextVm.mesh_3d && prev.actionPlan.volumetricMetrology.mesh_3d) {
          nextVm.mesh_3d = prev.actionPlan.volumetricMetrology.mesh_3d
        }
        if (!nextVm.depth_map_base64 && prev.actionPlan.volumetricMetrology.depth_map_base64) {
          nextVm.depth_map_base64 = prev.actionPlan.volumetricMetrology.depth_map_base64
        }
        nextAp.volumetricMetrology = nextVm
      }
      merged.actionPlan = nextAp
    }
    return merged
  }

  const mergeCompactQueueRows = (prevList, incomingRows) => {
    if (!Array.isArray(incomingRows)) return prevList
    const prevMap = new Map()
    ;(Array.isArray(prevList) ? prevList : []).forEach((p) => {
      if (p?.id) prevMap.set(String(p.id).trim().toLowerCase(), p)
    })
    return incomingRows.map((row) => {
      const norm = String(row?.id || '').trim().toLowerCase()
      return preserveHydratedChartFields(prevMap.get(norm), row)
    })
  }

  // Reusable live snapshot loader (works even when ML weights are still warming as long as DB is connected)
  const refreshQueueAndAppointments = useCallback(async (archivedOverride = null, extraQueueParams = {}, extraApptParams = {}) => {
    if (!getAuthToken()) return
    const useArchived = archivedOverride !== null ? archivedOverride : showArchivedRef.current
    const forceHealthCheck = Boolean(extraQueueParams.forceHealthCheck)
    setQueueLoading(true)
    setQueueError('')
    try {
      if (forceHealthCheck || !triageStream.isConnected || !isLiveBackendRef.current) {
        const health = await checkBackendHealthDetails()
        setIsLiveBackend(health.reachable)
        setModelsReady(health.modelsReady)

        if (!health.reachable) {
          setQueueError('Unable to reach the clinical backend database. Check server status and click Retry.')
          return
        }
      }

      const activeFilters = serverQueueFiltersRef.current || {}
      const qSearch = extraQueueParams.search !== undefined ? extraQueueParams.search : (activeFilters.search || '')
      const qRisk = extraQueueParams.risk !== undefined ? extraQueueParams.risk : activeFilters.risk
      const qVerified = extraQueueParams.verified !== undefined ? extraQueueParams.verified : activeFilters.verified
      const qReverifyOnly = extraQueueParams.reverifyOnly !== undefined ? extraQueueParams.reverifyOnly : activeFilters.reverifyOnly
      const qSortBy = extraQueueParams.sortBy !== undefined ? extraQueueParams.sortBy : (activeFilters.sortBy || 'urgency')
      const qLimit = extraQueueParams.limit || 200
      const qOffset = extraQueueParams.offset || 0
      const isUnfiltered = !qSearch && !qRisk && qVerified === undefined && !qReverifyOnly

      const activeApptFilters = serverApptFiltersRef.current || {}
      const apptDate = extraApptParams.date !== undefined ? extraApptParams.date : activeApptFilters.date
      const apptStatus = extraApptParams.status !== undefined ? extraApptParams.status : (activeApptFilters.status || 'ALL')
      const apptLimit = extraApptParams.limit || activeApptFilters.limit || 200

      const [queueRes, apptsRes] = await Promise.all([
        fetchPatientQueue({
          archivedOnly: useArchived,
          search: qSearch || undefined,
          risk: qRisk,
          verified: qVerified,
          reverifyOnly: qReverifyOnly,
          sortBy: qSortBy,
          limit: qLimit,
          offset: qOffset
        }),
        fetchDoctorAppointments({
          date: apptDate || null,
          status: apptStatus || 'ALL',
          limit: apptLimit
        })
      ])
      if (queueRes.success && Array.isArray(queueRes.data)) {
        const currentList = isUnfiltered ? allLiveCasesRef.current : patientCasesRef.current
        const totalAfterMerge = extraQueueParams.append
          ? currentList.length + queueRes.data.filter((n) => !currentList.some((e) => e.id === n.id)).length
          : queueRes.data.length
        const applyRows = (prev) => {
          if (!extraQueueParams.append) {
            return mergeCompactQueueRows(prev, queueRes.data)
          }
          const existingIds = new Set((prev || []).map((e) => String(e.id || '').trim().toLowerCase()))
          const fresh = queueRes.data.filter((n) => !existingIds.has(String(n?.id || '').trim().toLowerCase()))
          return [...(prev || []), ...fresh]
        }
        if (isUnfiltered && !useArchived) {
          setAllLiveCases(applyRows)
        }
        setPatientCases(applyRows)
        setQueueTotalCount(queueRes.totalCount ?? totalAfterMerge)
        if (queueRes.data.length > 0) {
          setSelectedPatientId((prev) =>
            prev && (extraQueueParams.append
              ? currentList.some((p) => p.id === prev) || queueRes.data.some((p) => p.id === prev)
              : queueRes.data.some((p) => p.id === prev))
              ? prev
              : queueRes.data[0].id
          )
        }
      } else if (!queueRes.success) {
        setQueueError(queueRes.error || 'Could not load patient triage queue.')
      }
      const apptList = Array.isArray(apptsRes)
        ? apptsRes
        : apptsRes?.success && Array.isArray(apptsRes.data)
          ? apptsRes.data
          : []
      setDoctorAppointments(apptList)
      if (typeof apptsRes?.totalCount === 'number') {
        setAppointmentsTotalCount(apptsRes.totalCount)
      }
    } catch (err) {
      setQueueError(err?.message || 'Unable to synchronize clinical data.')
    } finally {
      setQueueLoading(false)
    }
  }, [])

  // ----------------------------------------------------------------
  // 2. Real-Time Queue Synchronization (ONLY runs while a doctor is authenticated)
  // ----------------------------------------------------------------
  useEffect(() => {
    if (!loggedInDoctor || !getAuthToken()) {
      triageStream.disconnect()
      return
    }
    let isMounted = true

    refreshQueueAndAppointments(showArchivedRef.current)

    // Initialize Authenticated Real-Time WebSocket Connection
    triageStream.connect()

    const unsubStatus = triageStream.on('status', (status) => {
      if (isMounted) {
        setStreamStatus(status)
        if (status.isConnected) setIsLiveBackend(true)
      }
    })

    const unsubReconnected = triageStream.on('reconnected', () => {
      if (isMounted) {
        refreshQueueAndAppointments(showArchivedRef.current)
      }
    })

    // Sub-50ms Patient Intake Push Event (never dump raw patient PHI to browser console)
    const unsubIntake = triageStream.on('intake', (newPatient) => {
      if (!isMounted) return

      const isNewPatient =
        typeof newPatient.isNewPatient === 'boolean'
          ? newPatient.isNewPatient
          : !allLiveCasesRef.current.some((p) => p.id === newPatient.id)
      const sinbadScore = newPatient.calculatedSinbad ?? (newPatient.sinbadBreakdown?.totalScore ?? 0)
      const triageRaw = String(newPatient.triageLevel || newPatient.triageCategory || '').toUpperCase()
      const isCritical = Boolean(
        sinbadScore >= 4 ||
        triageRaw.includes('CRITICAL') ||
        triageRaw.includes('EMERGENCY') ||
        triageRaw.includes('SURGICAL')
      )

      // 1. Queue/show notification alert popup (rendered once inside logged-in workstation)
      enqueueAlert({
        id: `${newPatient.id}-${Date.now()}`,
        patientId: newPatient.id,
        patientName: newPatient.name,
        age: newPatient.age,
        sinbadScore,
        infectionRiskPercent: newPatient.infectionRiskPercent ?? null,
        triageLevel: newPatient.triageLevel || (isCritical ? 'CRITICAL SURGICAL EMERGENCY' : 'NEW SCREENING REPORT'),
        woundAreaCm2: newPatient.woundAreaCm2 ?? 0,
        locationLabel: newPatient.locationLabel,
        reportNumber: newPatient.reportNumber || newPatient.id,
        isCritical,
        isNewPatient,
        eventKind: 'intake',
        receivedAt: new Date().toISOString(),
        patientData: newPatient
      })

      if (desktopAlertsEnabledRef.current) {
        triggerBackgroundNotification(
          isCritical ? `CRITICAL DFU Scan — ${newPatient.name}` : `New Screening — ${newPatient.name}`,
          `SINBAD ${sinbadScore}/6 · ${newPatient.locationLabel || 'Plantar Foot'}`
        )
      }

      // 2. Insert into live cases ONLY when viewing the active queue (never pollute Archived view)
      if (!showArchivedRef.current) {
        const updateList = (prev) => {
          const exists = prev.some((p) => p.id === newPatient.id)
          const updated = exists
            ? prev.map((p) => (p.id === newPatient.id ? preserveHydratedChartFields(p, newPatient) : p))
            : [newPatient, ...prev]
          return updated.sort((a, b) => (b.calculatedSinbad || 0) - (a.calculatedSinbad || 0))
        }
        setAllLiveCases(updateList)
        setPatientCases(updateList)
      }
    })

    // Emergency Critical Alert (SINBAD >= 4) — merge to preserve isNewPatient & full patientData
    const unsubCritical = triageStream.on('critical', (alertData) => {
      if (!isMounted) return
      const isNewPatient = !allLiveCasesRef.current.some((p) => p.id === alertData.patientId)
      if (desktopAlertsEnabledRef.current) {
        triggerBackgroundNotification(
          `CRITICAL DFU Alert — ${alertData.patientName || alertData.patientId || 'Patient'}`,
          `SINBAD ${alertData.sinbadScore ?? ''}/6 · Immediate clinical review required`
        )
      }

      enqueueAlert({
        ...alertData,
        id: `${alertData.patientId}-${Date.now()}`,
        isCritical: true,
        isNewPatient,
        eventKind: 'critical',
        receivedAt: new Date().toISOString()
      })
    })

    // Patient Verified Event — update all lists including full SINBAD factor flags & physician metadata
    const unsubVerified = triageStream.on('verified', ({ patientId, verification }) => {
      if (!isMounted) return
      const patchVerified = (p) => ({
        ...p,
        verifiedByDoctor: true,
        verifiedStatus: 'Physician Verified',
        reverificationRequested: false,
        calculatedSinbad: verification?.finalScore ?? p.calculatedSinbad,
        sinbadScore: verification?.finalScore ?? p.sinbadScore,
        siteScore: verification?.verifiedSite !== undefined ? (verification.verifiedSite ? 1 : 0) : p.siteScore,
        ischemiaScore: verification?.verifiedIschemia !== undefined ? (verification.verifiedIschemia ? 1 : 0) : p.ischemiaScore,
        neuropathyScore: verification?.verifiedNeuropathy !== undefined ? (verification.verifiedNeuropathy ? 1 : 0) : p.neuropathyScore,
        bacterialScore: verification?.verifiedBacterial !== undefined ? (verification.verifiedBacterial ? 1 : 0) : p.bacterialScore,
        areaScore: verification?.verifiedArea !== undefined ? (verification.verifiedArea ? 1 : 0) : p.areaScore,
        depthScore: verification?.verifiedDepth !== undefined ? (verification.verifiedDepth ? 1 : 0) : p.depthScore,
        physicianName: verification?.physicianName || p.physicianName,
        healingEstimateWeeks: verification?.healingEstimateWeeks || p.healingEstimateWeeks,
        verifiedAt: verification?.verifiedAt || p.verifiedAt,
        triageLevel: verification?.triageLevel || p.triageLevel,
        triageColor: verification?.triageColor || p.triageColor,
        doctorVerificationNotes: verification?.doctorNotes ?? p.doctorVerificationNotes,
        prescriptions: verification?.prescriptions ?? p.prescriptions,
        precautions: verification?.precautions ?? p.precautions,
        followUpDate: verification?.followUpDate ?? p.followUpDate,
        reviewStatus: verification?.reviewStatus ?? p.reviewStatus
      })
      const applyVerified = (prev) =>
        prev.map((p) => (String(p.id).toLowerCase() === String(patientId).toLowerCase() ? patchVerified(p) : p))
      setAllLiveCases(applyVerified)
      setPatientCases(applyVerified)
      setExternalPatientChart((prev) =>
        prev && String(prev.id).toLowerCase() === String(patientId).toLowerCase() ? patchVerified(prev) : prev
      )
    })

    // Patient Reverify Request Event — update both lists, reset verifiedByDoctor, attach new photos, and pop up notification
    const unsubReverify = triageStream.on('reverify', ({ patientId, patientNotes, reverifyPhotos }) => {
      if (!isMounted) return
      const existing = allLiveCasesRef.current.find((p) => p.id === patientId)
      const applyReverify = (prev) =>
        prev.map((p) =>
          p.id === patientId
            ? {
              ...p,
              verifiedByDoctor: false,
              verifiedStatus: 'Pending Review',
              reverificationRequested: true,
              patientNotes,
              reverifyNotes: patientNotes,
              reverifyPhotos: Array.isArray(reverifyPhotos) && reverifyPhotos.length > 0 ? reverifyPhotos : p.reverifyPhotos,
              triageLevel: 'MANUAL RE-VERIFY REQUESTED',
              triageColor: '#e11d48'
            }
            : p
        )
      setAllLiveCases(applyReverify)
      setPatientCases(applyReverify)
      if (desktopAlertsEnabledRef.current) {
        triggerBackgroundNotification(
          `Re-Verify Requested — ${existing?.name || patientId}`,
          patientNotes || 'Patient submitted updated clinical notes or photos.'
        )
      }

      enqueueAlert({
        id: `reverify-${patientId}-${Date.now()}`,
        patientId,
        patientName: existing?.name || `Patient ${patientId}`,
        age: existing?.age,
        sinbadScore: existing?.calculatedSinbad ?? 0,
        infectionRiskPercent: existing?.infectionRiskPercent ?? null,
        triageLevel: 'MANUAL RE-VERIFY REQUESTED',
        woundAreaCm2: existing?.woundAreaCm2 ?? 0,
        locationLabel: existing?.locationLabel,
        reportNumber: existing?.reportNumber || patientId,
        patientNotes,
        isCritical: (existing?.calculatedSinbad ?? 0) >= 4,
        isNewPatient: false,
        eventKind: 'reverify',
        receivedAt: new Date().toISOString(),
        patientData: existing || null
      })
    })

    // Patient Priority / Consultation Request Event — live prepend to appointments + alert (skip self-booked CONFIRMED visits)
    const unsubAppointment = triageStream.on('appointment', (appt) => {
      if (!isMounted || !appt) return
      setDoctorAppointments((prev) => [appt, ...prev.filter((a) => a.id !== appt.id)])
      if (String(appt.status || '').toUpperCase() === 'CONFIRMED') {
        return
      }

      const existing = allLiveCasesRef.current.find(
        (p) =>
          (appt.patientId && String(p.id).toLowerCase() === String(appt.patientId).toLowerCase()) ||
          (appt.name && String(p.name || '').trim().toLowerCase() === String(appt.name).trim().toLowerCase())
      )
      const isPriority = Boolean(appt.isPriority)
      const noteBits = [
        appt.reason || 'Clinical Consultation',
        appt.preferredDate ? `Preferred: ${appt.preferredDate}${appt.preferredTime ? ' ' + appt.preferredTime : ''}` : null,
        appt.notes ? appt.notes : null
      ].filter(Boolean)

      if (desktopAlertsEnabledRef.current) {
        triggerBackgroundNotification(
          isPriority ? `Priority Visit Request — ${appt.name || 'Patient'}` : `Appointment Request — ${appt.name || 'Patient'}`,
          `${appt.reason || 'Consultation'} · ${appt.preferredDate || ''} ${appt.preferredTime || ''}`
        )
      }

      enqueueAlert({
        id: `appt-${appt.id}-${Date.now()}`,
        patientId: existing?.id || appt.patientId || `PT-${appt.userId || appt.id}`,
        patientName: existing?.name || appt.name || 'Patient',
        age: existing?.age || appt.age,
        sinbadScore: existing?.calculatedSinbad ?? 0,
        infectionRiskPercent: existing?.infectionRiskPercent ?? null,
        triageLevel: isPriority ? 'PRIORITY CONSULTATION REQUEST' : 'CONSULTATION REQUEST',
        woundAreaCm2: existing?.woundAreaCm2 ?? 0,
        locationLabel: existing?.locationLabel || 'Clinic Consultation',
        reportNumber: existing?.reportNumber || appt.patientId || `APPT-${appt.id}`,
        patientNotes: noteBits.join(' • '),
        isCritical: isPriority && (existing?.calculatedSinbad ?? 0) >= 4,
        isPriority,
        isNewPatient: !existing,
        eventKind: 'appointment',
        receivedAt: appt.createdAt || new Date().toISOString(),
        patientData: existing || null
      })
    })

    const unsubApptUpdated = triageStream.on('appointmentUpdated', (upd) => {
      if (!isMounted || !upd?.id) return
      setDoctorAppointments((prev) =>
        prev.map((a) =>
          a.id === upd.id
            ? {
              ...a,
              status: upd.status ?? a.status,
              preferredDate: upd.preferredDate ?? a.preferredDate,
              preferredTime: upd.preferredTime ?? a.preferredTime,
              notes: upd.notes ?? a.notes
            }
            : a
        )
      )
    })

    const unsubArchived = triageStream.on('archived', () => {
      if (isMounted) {
        if (Date.now() - lastLocalArchiveTsRef.current < 2000) {
          return
        }
        refreshQueueAndAppointments(showArchivedRef.current)
      }
    })

    const unsubUpdated = triageStream.on('updated', (updatedPat) => {
      if (!isMounted || !updatedPat?.id) return
      const norm = String(updatedPat.id).trim().toLowerCase()
      const applyUpd = (prev) => prev.map((p) => (String(p.id).trim().toLowerCase() === norm ? { ...p, ...updatedPat } : p))
      setAllLiveCases(applyUpd)
      setPatientCases(applyUpd)
      setExternalPatientChart((prev) => (prev && String(prev.id).trim().toLowerCase() === norm ? { ...prev, ...updatedPat } : prev))
    })

    const unsubDeleted = triageStream.on('deleted', (payload) => {
      if (!isMounted) return
      const ids = Array.isArray(payload?.patientIds) ? payload.patientIds.map((x) => String(x).trim().toLowerCase()) : []
      if (ids.length === 0) return
      const filterOut = (prev) => prev.filter((p) => !ids.includes(String(p.id || '').trim().toLowerCase()))
      setAllLiveCases(filterOut)
      setPatientCases(filterOut)
      setExternalPatientChart((prev) => (prev && ids.includes(String(prev.id || '').trim().toLowerCase()) ? null : prev))
    })

    const unsubReferral = triageStream.on('referral', (refPayload) => {
      if (!isMounted) return
      const refPid = refPayload?.patientId || refPayload?.patient_id
      if (refPid && activePatientRef.current?.id && String(activePatientRef.current.id).toLowerCase() === String(refPid).toLowerCase()) {
        loadFullPatientChart(activePatientRef.current.id)
      }
    })

    // 3. Fallback Heartbeat (every 15s, paused when tab hidden, only active if WebSocket stream drops)
    const fallbackInterval = setInterval(async () => {
      if (typeof document !== 'undefined' && document.hidden) return
      if (!triageStream.isConnected && getAuthToken()) {
        const health = await checkBackendHealthDetails()
        if (isMounted) {
          setIsLiveBackend(health.reachable)
          setModelsReady(health.modelsReady)
        }
        if (health.reachable) {
          const [queueRes, apptsRes] = await Promise.all([
            fetchPatientQueue({ archivedOnly: showArchivedRef.current }),
            fetchDoctorAppointments(),
          ])
          if (isMounted && queueRes.success && Array.isArray(queueRes.data)) {
            if (!showArchivedRef.current) {
              setAllLiveCases((prev) => mergeCompactQueueRows(prev, queueRes.data))
            }
            setPatientCases((prev) => mergeCompactQueueRows(prev, queueRes.data))
          }
          if (isMounted && apptsRes.success && Array.isArray(apptsRes.data)) {
            setDoctorAppointments(apptsRes.data)
          }
        }
      }
    }, 15000)

    return () => {
      isMounted = false
      unsubStatus()
      unsubReconnected()
      unsubIntake()
      unsubCritical()
      unsubVerified()
      unsubReverify()
      unsubReferral()
      unsubAppointment()
      unsubApptUpdated()
      unsubArchived()
      unsubUpdated()
      unsubDeleted()
      clearInterval(fallbackInterval)
      triageStream.disconnect()
    }
  }, [loggedInDoctor?.email, authSessionEpoch])

  // Select case for Command Center (never mutates Clinic Intake)
  const handleSelectCase = (index) => {
    const selected = patientCases[index] || allLiveCases[index] || null
    if (selected?.id) {
      setSelectedPatientId(selected.id)
    }
  }

  const loadFullPatientChart = async (patientId) => {
    if (!patientId) return
    const res = await fetchPatientById(patientId)
    if (!res.success || !res.data) return
    const full = res.data
    const fullNorm = String(full.id || patientId).trim().toLowerCase()
    const inActiveList = allLiveCasesRef.current.some(
      (p) => String(p.id || '').trim().toLowerCase() === fullNorm
    )
    setExternalPatientChart((prev) => {
      if (prev && String(prev.id || '').trim().toLowerCase() === fullNorm) {
        return full
      }
      if (!inActiveList && !showArchivedRef.current) {
        return full
      }
      return prev
    })
    if (!inActiveList && !showArchivedRef.current) {
      return
    }
    const mergeChart = (prev) => {
      let matched = false
      const next = prev.map((p) => {
        if (String(p.id || '').trim().toLowerCase() === fullNorm) {
          matched = true
          return { ...p, ...full }
        }
        return p
      })
      return matched ? next : [full, ...next]
    }
    if (!full.isArchived) {
      setAllLiveCases(mergeChart)
    }
    setPatientCases(mergeChart)
  }

  useEffect(() => {
    if (viewMode !== 'workstation' || activeTab !== 'command_center' || !patient?.id) return
    const chartKey = `${patient.id}::${patient.assessmentId || ''}`
    const needsFullChart =
      !patient.originalImage ||
      !patient.gradcamOverlay ||
      !patient.mesh3d ||
      Object.keys(patient.mesh3d || {}).length === 0 ||
      !fetchedChartKeysRef.current.has(chartKey)
    if (!needsFullChart) return
    fetchedChartKeysRef.current.add(chartKey)
    loadFullPatientChart(patient.id)
  }, [viewMode, activeTab, patient?.id, patient?.assessmentId])

  // Guarded patient chart opener: NEVER opens Command Center with a different patient if ID has no scan yet
  const openPatientChartById = (targetId, fallbackPatientObj = null) => {
    const norm = String(targetId || '').trim().toLowerCase()
    const match =
      (fallbackPatientObj?.id &&
        (patientCases.find((p) => String(p.id || '').trim().toLowerCase() === String(fallbackPatientObj.id).trim().toLowerCase()) ||
          allLiveCases.find((p) => String(p.id || '').trim().toLowerCase() === String(fallbackPatientObj.id).trim().toLowerCase()))) ||
      (norm &&
        (patientCases.find((p) => String(p.id || '').trim().toLowerCase() === norm) ||
          allLiveCases.find((p) => String(p.id || '').trim().toLowerCase() === norm))) ||
      null

    if (match) {
      setExternalPatientChart(null)
      setQueueNotice(null)
      setSelectedPatientId(match.id)
      setActiveTab('command_center')
      loadFullPatientChart(match.id)
      return true
    }

    if (
      fallbackPatientObj?.id &&
      (fallbackPatientObj.assessmentId || fallbackPatientObj.calculatedSinbad !== undefined)
    ) {
      setExternalPatientChart(fallbackPatientObj)
      setQueueNotice(null)
      setSelectedPatientId(fallbackPatientObj.id)
      setActiveTab('command_center')
      loadFullPatientChart(fallbackPatientObj.id)
      return true
    }

    // No screening scan on file yet (e.g., patient booked a clinic consultation before uploading a foot photo)
    const aptMatch = doctorAppointments.find(
      (a) => String(a.patientId || a.patient_identifier || '').trim().toLowerCase() === norm
    )
    const displayName = fallbackPatientObj?.name || aptMatch?.name || aptMatch?.patient_name || 'this patient'
    const displayId = targetId || aptMatch?.patientId || ''
    setQueueNotice({
      message: `No wound screening scan is on file yet for ${displayName}${displayId ? ` (${displayId})` : ''}. Start a Clinic Intake scan to create their wound chart.`,
      prefill: {
        patientId: displayId || null,
        name: aptMatch?.name || fallbackPatientObj?.name || '',
        age: aptMatch?.age || fallbackPatientObj?.age || '',
        gender: aptMatch?.gender || fallbackPatientObj?.gender || 'Male',
        diabetesType: aptMatch?.diabetesType || fallbackPatientObj?.diabetesType || 'Type 2 DM'
      }
    })
    setActiveTab('queue')
    return false
  }

  const openFhirForPatient = (targetId, fallbackPatientObj = null) => {
    const id = fallbackPatientObj?.id || targetId
    if (!id) return
    const norm = String(id).trim().toLowerCase()
    const inActive =
      patientCases.some((p) => String(p.id || '').trim().toLowerCase() === norm) ||
      allLiveCases.some((p) => String(p.id || '').trim().toLowerCase() === norm)
    if (!inActive && fallbackPatientObj) {
      setExternalPatientChart(fallbackPatientObj)
    } else if (inActive) {
      setExternalPatientChart(null)
    }
    setSelectedPatientId(id)
    loadFullPatientChart(id)
    setIsFhirModalOpen(true)
  }

  // Calculate dynamic SINBAD score (Total 0 to 6 points); lock to authoritative backend score after analysis
  const localSinbadEstimate =
    (siteHindfoot ? 1 : 0) +
    (ischemia ? 1 : 0) +
    (neuropathy ? 1 : 0) +
    (depthDeep ? 1 : 0) +
    (hasInfection || infectionRisk >= 60 ? 1 : 0) +
    (woundArea >= 1.0 ? 1 : 0)
  const calculatedSinbadScore = hasAnalyzed && analyzedSinbadScore !== null ? analyzedSinbadScore : localSinbadEstimate

  // Trigger AI analysis with live backend call (REQUIRES a freshly uploaded or captured photograph on Clinic Intake)
  const handleRunAnalysis = async () => {
    setIntakeError('')
    let fileToUpload = imageFile
    if (!fileToUpload && imageSrc && imageSrc.startsWith('data:image/')) {
      try {
        const res = await fetch(imageSrc)
        if (res.ok) {
          const blob = await res.blob()
          if (blob.size > 0) {
            fileToUpload = new File([blob], 'clinical_assessment_scan.jpg', { type: blob.type || 'image/jpeg' })
          }
        }
      } catch {
        fileToUpload = null
      }
    }

    if (!fileToUpload) {
      setIntakeError('Please upload or capture a fresh clinical foot photograph before running AI analysis.')
      return
    }

    setIsAnalyzing(true)
    setAnalysisStep('1/4: Checking image quality & 25mm ArUco calibration marker...')

    stepTimersRef.current.forEach((id) => clearTimeout(id))
    stepTimersRef.current = [
      setTimeout(() => setAnalysisStep('2/4: ConvNeXt Gatekeeper (Abnormality Triage)...'), 400),
      setTimeout(() => setAnalysisStep('3/4: UNet++ 4-Class Wound Margin & Tissue Segmentation...'), 800),
      setTimeout(() => setAnalysisStep('4/4: Computing Composite SINBAD Index & Syncing Queue...'), 1200)
    ]

    try {
      const resolvedIntakeName = (intakePatientName || '').trim()

      const backendResult = await analyzeWoundWithBackend({
        imageFile: fileToUpload,
        isHindfoot: siteHindfoot,
        hasIschemia: ischemia,
        hasNeuropathy: neuropathy,
        isDeep: depthDeep,
        hasInfection: hasInfection,
        patientName: resolvedIntakeName || 'Walk-In Patient',
        patientAge: String(intakePatientAge || ''),
        patientGender: intakePatientGender || 'Male',
        diabetesType: intakeDiabetesType || 'Type 2 DM',
        hba1c: intakeHba1c || '',
        patientId: intakeLinkedPatientId || null,
        patientEmail: intakePatientEmail || '',
        patientPhone: intakePatientPhone || '',
        locationLabel: intakeLocationLabel || 'Plantar Foot'
      })

      if (!backendResult.success || !backendResult.data) {
        setIntakeError(backendResult.error || 'AI wound analysis failed. Please verify the image and try again.')
        return
      }

      const d = backendResult.data
      if (d.ai_diagnostics?.calculated_area_cm2 !== undefined) {
        setWoundArea(d.ai_diagnostics.calculated_area_cm2)
      }
      setIntakeMajorAxisCm(Number(d.ai_diagnostics?.major_axis_cm ?? d.patient_record?.majorAxisCm ?? 0))
      setIntakeMinorAxisCm(Number(d.ai_diagnostics?.minor_axis_cm ?? d.patient_record?.minorAxisCm ?? 0))
      if (d.ai_diagnostics?.aruco_calibration || d.ai_diagnostics?.pixels_per_cm) {
        setArucoScale(d.ai_diagnostics.pixels_per_cm ?? d.ai_diagnostics.aruco_calibration)
      }
      if (typeof d.ai_diagnostics?.aruco_detected === 'boolean') {
        setIntakeArucoDetected(d.ai_diagnostics.aruco_detected)
      } else {
        setIntakeArucoDetected(null)
      }
      if (d.ai_diagnostics?.convnext_confidence !== undefined) {
        setConvnextConfidence(d.ai_diagnostics.convnext_confidence)
        setInfectionRisk(d.ai_diagnostics.infection_risk_percent ?? 0)
      }
      if (d.ai_diagnostics?.tissue_breakdown) {
        setTissueBreakdown(d.ai_diagnostics.tissue_breakdown)
      }
      if (typeof d.sinbad_score === 'number') {
        setAnalyzedSinbadScore(d.sinbad_score)
      }
      if (d.triage_label) setTriageLabel(d.triage_label)
      if (d.triage_color) setTriageColor(d.triage_color)
      if (d.healing_time) setHealingTime(d.healing_time)
      setHasAnalyzed(true)

      const targetPatientId = d.patient_id || d.patient_record?.id || intakeLinkedPatientId || null
      if (showArchivedRef.current) {
        setShowArchived(false)
        showArchivedRef.current = false
      }
      const q = await fetchPatientQueue({ archivedOnly: false, limit: 200 })
      if (q.success && q.data) {
        setAllLiveCases((prev) => mergeCompactQueueRows(prev, q.data))
        setPatientCases((prev) => mergeCompactQueueRows(prev, q.data))
        const inQueue = targetPatientId
          ? q.data.find((p) => String(p.id || '').trim().toLowerCase() === String(targetPatientId).trim().toLowerCase())
          : null
        const updatedTarget = inQueue || d.patient_record || q.data[0]
        if (updatedTarget?.id) {
          setExternalPatientChart(inQueue ? null : updatedTarget)
          setSelectedPatientId(updatedTarget.id)
          setIntakeLinkedPatientId(updatedTarget.id)
          loadFullPatientChart(updatedTarget.id)
        }
      }
    } catch (err) {
      setIntakeError(err?.message || 'Unable to reach clinical analysis backend.')
    } finally {
      stepTimersRef.current.forEach((id) => clearTimeout(id))
      stepTimersRef.current = []
      setIsAnalyzing(false)
      setAnalysisStep('')
    }
  }

  const handleReset = async () => {
    await refreshQueueAndAppointments(showArchivedRef.current, { forceHealthCheck: true })
    const currentId = activePatientRef.current?.id
    if (currentId) {
      await loadFullPatientChart(currentId)
    }
  }

  const handleToggleShowArchived = async (nextVal) => {
    setShowArchived(nextVal)
    showArchivedRef.current = nextVal
    setServerSearchTerm('')
    serverQueueFiltersRef.current = { search: '', risk: undefined, verified: undefined, reverifyOnly: undefined, sortBy: 'urgency' }
    await refreshQueueAndAppointments(nextVal, { search: '', risk: undefined, verified: undefined, reverifyOnly: undefined, sortBy: 'urgency', offset: 0 })
  }

  const handleArchivePatient = async (patientId) => {
    lastLocalArchiveTsRef.current = Date.now()
    await archivePatient(patientId)
    const norm = String(patientId || '').trim().toLowerCase()
    setAllLiveCases((prev) => prev.filter((p) => String(p.id || '').trim().toLowerCase() !== norm))
    if (!showArchivedRef.current) {
      setPatientCases((prev) => prev.filter((p) => String(p.id || '').trim().toLowerCase() !== norm))
    }
    await refreshQueueAndAppointments(showArchivedRef.current)
  }

  const handleUnarchivePatient = async (patientId) => {
    lastLocalArchiveTsRef.current = Date.now()
    await unarchivePatient(patientId)
    if (showArchivedRef.current) {
      const norm = String(patientId || '').trim().toLowerCase()
      setPatientCases((prev) => prev.filter((p) => String(p.id || '').trim().toLowerCase() !== norm))
    }
    await refreshQueueAndAppointments(showArchivedRef.current)
  }

  const handleVerifyPatient = async (patientId, payload) => {
    // Let errors propagate to PatientCommandCenter so failed sign-offs NEVER fake success
    await verifyPatientReport(patientId, payload)
    const q = await fetchPatientQueue({ archivedOnly: showArchivedRef.current, limit: 200 })
    if (q.success && q.data) {
      if (!showArchivedRef.current) {
        setAllLiveCases((prev) => mergeCompactQueueRows(prev, q.data))
      }
      setPatientCases((prev) => mergeCompactQueueRows(prev, q.data))
      setSelectedPatientId(patientId)
    }
    await loadFullPatientChart(patientId)
  }

  const handleUpdateAppointmentStatus = async (appointmentId, nextStatus) => {
    await updateDoctorAppointment(appointmentId, { status: nextStatus })
    const f = serverApptFiltersRef.current || {}
    const appts = await fetchDoctorAppointments({ date: f.date || null, status: f.status || 'ALL', limit: f.limit || 200 })
    if (appts.success && Array.isArray(appts.data)) {
      setDoctorAppointments(appts.data)
      if (typeof appts.totalCount === 'number') setAppointmentsTotalCount(appts.totalCount)
    } else {
      setDoctorAppointments((prev) =>
        prev.map((a) => (a.id === appointmentId ? { ...a, status: nextStatus } : a))
      )
    }
  }

  const handleRescheduleAppointment = async (appointmentId, { preferredDate, preferredTime, notes }) => {
    await updateDoctorAppointment(appointmentId, {
      preferred_date: preferredDate,
      preferred_time: preferredTime,
      notes,
      status: 'RESCHEDULED'
    })
    const f = serverApptFiltersRef.current || {}
    const appts = await fetchDoctorAppointments({ date: f.date || null, status: f.status || 'ALL', limit: f.limit || 200 })
    if (appts.success && Array.isArray(appts.data)) {
      setDoctorAppointments(appts.data)
      if (typeof appts.totalCount === 'number') setAppointmentsTotalCount(appts.totalCount)
    }
  }

  const handleCreateAppointment = async (payload) => {
    await createDoctorAppointment(payload)
    const f = serverApptFiltersRef.current || {}
    const appts = await fetchDoctorAppointments({ date: f.date || null, status: f.status || 'ALL', limit: f.limit || 200 })
    if (appts.success && Array.isArray(appts.data)) {
      setDoctorAppointments(appts.data)
      if (typeof appts.totalCount === 'number') setAppointmentsTotalCount(appts.totalCount)
    }
  }

  const handleUpdateDemographics = async (patientId, payload) => {
    const res = await updatePatientDemographics(patientId, payload)
    if (res?.patient) {
      const upd = res.patient
      const norm = String(upd.id || patientId).trim().toLowerCase()
      const applyUpd = (prev) => prev.map((p) => (String(p.id || '').trim().toLowerCase() === norm ? { ...p, ...upd } : p))
      setAllLiveCases(applyUpd)
      setPatientCases(applyUpd)
      setExternalPatientChart((prev) => (prev && String(prev.id || '').trim().toLowerCase() === norm ? { ...prev, ...upd } : prev))
    }
    return res
  }

  const handleDeletePatient = async (patientId) => {
    await deletePatientChart(patientId)
    const norm = String(patientId || '').trim().toLowerCase()
    const filterOut = (prev) => prev.filter((p) => String(p.id || '').trim().toLowerCase() !== norm)
    setAllLiveCases(filterOut)
    setPatientCases(filterOut)
    setExternalPatientChart((prev) => (prev && String(prev.id || '').trim().toLowerCase() === norm ? null : prev))
  }

  const handleMergePatients = async (targetPatientId, sourcePatientId) => {
    const res = await mergePatientCharts(targetPatientId, sourcePatientId)
    await refreshQueueAndAppointments(showArchivedRef.current)
    return res
  }

  const handleServerSearchQueue = useCallback(async (paramsOrSearch = {}, legacySort = 'urgency') => {
    if (!getAuthToken()) return
    const normalized =
      typeof paramsOrSearch === 'string'
        ? { search: paramsOrSearch, sortBy: legacySort }
        : (paramsOrSearch || {})
    const search = String(normalized.search || '')
    const risk = normalized.risk
    const verified = normalized.verified
    const reverifyOnly = normalized.reverifyOnly
    const sortBy = normalized.sortBy || 'urgency'

    serverQueueFiltersRef.current = { search, risk, verified, reverifyOnly, sortBy }
    setServerSearchTerm(search)
    setQueueLoading(true)
    setQueueError('')
    try {
      const res = await fetchPatientQueue({
        archivedOnly: showArchivedRef.current,
        search: search || undefined,
        risk,
        verified,
        reverifyOnly,
        sortBy,
        limit: 200,
        offset: 0
      })
      if (res.success && Array.isArray(res.data)) {
        const isUnfiltered = !search && !risk && verified === undefined && !reverifyOnly
        if (isUnfiltered && !showArchivedRef.current) {
          setAllLiveCases((prev) => mergeCompactQueueRows(prev, res.data))
        }
        setPatientCases((prev) => mergeCompactQueueRows(prev, res.data))
        setQueueTotalCount(res.totalCount ?? res.data.length)
        setIsLiveBackend(true)
      } else if (!res.success) {
        setQueueError(res.error || 'Could not filter patient triage queue.')
      }
    } catch (err) {
      setQueueError(err?.message || 'Unable to filter patient triage queue.')
    } finally {
      setQueueLoading(false)
    }
  }, [])

  const handleLoadMoreCases = useCallback(async (paramsOrSort = {}) => {
    if (!getAuthToken()) return
    const normalized =
      typeof paramsOrSort === 'string'
        ? { sortBy: paramsOrSort }
        : (paramsOrSort || {})
    const base = serverQueueFiltersRef.current || {}
    const search = normalized.search !== undefined ? normalized.search : (base.search || '')
    const risk = normalized.risk !== undefined ? normalized.risk : base.risk
    const verified = normalized.verified !== undefined ? normalized.verified : base.verified
    const reverifyOnly = normalized.reverifyOnly !== undefined ? normalized.reverifyOnly : base.reverifyOnly
    const sortBy = normalized.sortBy || base.sortBy || 'urgency'
    const isUnfiltered = !search && !risk && verified === undefined && !reverifyOnly

    const res = await fetchPatientQueue({
      archivedOnly: showArchivedRef.current,
      search: search || undefined,
      risk,
      verified,
      reverifyOnly,
      sortBy,
      limit: 200,
      offset: patientCasesRef.current.length
    })
    if (res.success && Array.isArray(res.data)) {
      const mergeAppend = (prev) => [
        ...prev,
        ...res.data.filter((n) => !prev.some((e) => e.id === n.id))
      ]
      if (isUnfiltered && !showArchivedRef.current) {
        setAllLiveCases(mergeAppend)
      }
      setPatientCases(mergeAppend)
      if (typeof res.totalCount === 'number') setQueueTotalCount(res.totalCount)
    }
  }, [])

  const handleServerFilterAppointments = useCallback(async ({ date, status, limit = 200 } = {}) => {
    if (!getAuthToken()) return
    const nextFilters = {
      date: date || undefined,
      status: status || 'ALL',
      limit: limit || 200
    }
    serverApptFiltersRef.current = nextFilters
    const res = await fetchDoctorAppointments({
      date: nextFilters.date || null,
      status: nextFilters.status,
      limit: nextFilters.limit
    })
    if (res.success && Array.isArray(res.data)) {
      setDoctorAppointments(res.data)
      if (typeof res.totalCount === 'number') setAppointmentsTotalCount(res.totalCount)
    }
  }, [])

  const handleConsumeExternalNotes = useCallback(() => {
    setScribeNotesDraft(null)
  }, [])

  const modalSinbadScore = activeTab === 'assessment' && hasAnalyzed ? calculatedSinbadScore : (patient?.calculatedSinbad ?? 0)
  const modalWoundArea = activeTab === 'assessment' && hasAnalyzed ? woundArea : Number(patient?.woundAreaCm2 ?? 0)
  const modalInfectionRisk = activeTab === 'assessment' && hasAnalyzed ? infectionRisk : Number(patient?.infectionRiskPercent ?? 0)
  const modalTriageLabel = activeTab === 'assessment' && hasAnalyzed ? triageLabel : (patient?.triageLevel || 'ASSESSED')
  const modalHealingTime = activeTab === 'assessment' && hasAnalyzed ? healingTime : (patient?.healingEstimateWeeks || 'Pending Assessment')

  if (legalPath) {
    return (
      <LegalPagesView
        pathname={legalPath}
        onNavigate={openLegalPage}
        onBack={closeLegalPage}
      />
    )
  }

  return (
    <>
      {/* Smooth Fluid Medical Custom Cursor */}
      <CustomCursor />

      {/* Real-Time Patient Intake & Priority Notification Popup — ONLY inside logged-in doctor portal */}
      {viewMode === 'workstation' && (
        <CriticalAlertBanner
          alert={activeAlert}
          onReview={(patientId, patientData) => {
            setViewMode('workstation')
            openPatientChartById(patientId, patientData)
            dismissActiveAlert()
          }}
          onDismiss={dismissActiveAlert}
        />
      )}

      <AnimatePresence mode="wait">
        {viewMode === 'landing' ? (
          <motion.div
            key="landing"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.4 }}
          >
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-xs font-mono text-[#12464e]">Loading Heal6 Portal...</div>}>
              <LandingPage
                onEnterWorkstation={(doctorProfile) => {
                  if (doctorProfile) setLoggedInDoctor(doctorProfile)
                  setViewMode('workstation')
                }}
                onOpenLegal={openLegalPage}
              />
            </Suspense>
          </motion.div>
        ) : (
          <motion.div
            key="workstation"
            initial={{ opacity: 0, scale: 1.02 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4 }}
            className="h-[100dvh] w-screen overflow-hidden isolate fluid-canvas flex flex-col md:flex-row text-slate-800 dark:text-slate-100 antialiased font-sans transition-colors duration-300 relative"
          >
            {/* Ambient Lighting Glow Layers & Volumetric Light Rays */}
            <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10">
              <div className="ambient-light-ray opacity-85" />
              <div className="absolute -top-40 left-1/4 -translate-x-1/2 w-[900px] h-[900px] bg-gradient-to-br from-teal-200/55 via-emerald-100/40 to-transparent dark:from-[#aceba7]/12 dark:via-[#12464e]/20 rounded-full blur-[130px]" />
              <div className="absolute top-1/4 right-0 translate-x-1/4 w-[820px] h-[820px] bg-gradient-to-bl from-sky-200/50 via-cyan-100/35 to-transparent dark:from-[#aceba7]/10 dark:via-[#12464e]/15 rounded-full blur-[140px]" />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[960px] h-[560px] bg-gradient-to-t from-[#aceba7]/35 via-teal-100/20 to-transparent dark:from-[#aceba7]/[0.03] rounded-full blur-[140px]" />
            </div>

            {/* 1. Left-Hand Clinical Sidebar (responsive mobile drawer on < md) */}
            <Sidebar
              activeTab={activeTab}
              setActiveTab={handleTabChange}
              currentCaseIndex={currentCaseIndex}
              onSelectCase={handleSelectCase}
              cases={allLiveCases}
              loggedInDoctor={loggedInDoctor}
              isAnalyzing={isAnalyzing}
              onExitToLanding={() => handleSignOut('')}
              onOpenStaffModal={() => setIsStaffModalOpen(true)}
              mobileOpen={mobileNavOpen}
              onCloseMobile={() => setMobileNavOpen(false)}
            />

            {/* 2. Main Workstation Area */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto overflow-x-hidden relative">
              {idleWarningVisible && (
                <div className="bg-amber-600 text-white px-4 py-2 text-xs font-bold flex flex-wrap items-center justify-between gap-2 z-40">
                  <span className="flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" />
                    Workstation inactive — auto-locking session in 2 minutes to protect clinical PHI.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      lastActivityRef.current = Date.now()
                      setIdleWarningVisible(false)
                    }}
                    className="px-3 py-1 rounded-lg bg-white text-amber-800 text-xs font-extrabold cursor-pointer"
                  >
                    Stay Signed In
                  </button>
                </div>
              )}
              {/* Compact Mobile Top Bar (< md) */}
              <div className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 fluid-glass-elevated border-b border-white/60">
                <button
                  onClick={() => setMobileNavOpen(true)}
                  className="p-2 rounded-xl bg-[#12464e]/10 text-[#12464e] cursor-pointer fluid-pressable"
                  aria-label="Open Clinical Navigation"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <Heal6Logo size="small" />
                <span className="fluid-metric text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-50/95 border border-emerald-200/80 text-emerald-800">
                  {patientCases.length} cases
                </span>
              </div>

              {/* Sticky Patient Header — shown only inside Patient Command Center */}
              {activeTab === 'command_center' && patient && (
                <Header
                  patient={patient}
                  loggedInDoctor={loggedInDoctor}
                  onOpenAuthModal={() => setIsDoctorAuthModalOpen(true)}
                  onReset={handleReset}
                  onOpenReportModal={() => setIsReportModalOpen(true)}
                  onOpenReferralModal={() => setIsReferralModalOpen(true)}
                  onOpenFhirModal={() => setIsFhirModalOpen(true)}
                  onOpenScribeModal={() => setIsScribeModalOpen(true)}
                  canEditDemographics={['clinic_admin', 'attending'].includes(loggedInDoctor?.clinic_role || loggedInDoctor?.clinicRole || 'attending')}
                  onOpenEditDemographics={() => setEditDemoModalOpen(true)}
                  isAnalyzing={isAnalyzing}
                  isLiveBackend={isLiveBackend}
                  streamStatus={streamStatus}
                />
              )}

              {/* View Switcher wrapped in ClinicalErrorBoundary so render bugs never white-screen */}
              <main className="flex-1 min-w-0">
                <ClinicalErrorBoundary onReset={() => setActiveTab('queue')}>
                  <Suspense fallback={<div className="p-10 text-center text-xs font-mono text-slate-500">Loading clinical workspace...</div>}>
                  {/* Screen 1: The Live Triage Desk */}
                  {activeTab === 'queue' && (
                    <>
                      {queueNotice && (
                        <div className="mx-4 sm:mx-6 mt-4 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-semibold flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2 min-w-0">
                            <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                            <span>{queueNotice.message}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                const pre = queueNotice.prefill
                                setQueueNotice(null)
                                clearIntakeForm(pre)
                                setActiveTab('assessment')
                              }}
                              className="px-3 py-1.5 rounded-xl bg-[#12464e] text-white text-[11px] font-bold hover:opacity-90 cursor-pointer"
                            >
                              Start Clinic Intake
                            </button>
                            <button
                              type="button"
                              onClick={() => setQueueNotice(null)}
                              className="px-2.5 py-1.5 rounded-xl bg-amber-200/70 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 text-[11px] font-bold cursor-pointer"
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                      )}
                      {isLiveBackend && !modelsReady && (
                        <div className="mx-4 sm:mx-6 mt-4 p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                          <span>Patient records &amp; appointments are online, while AI vision models are still initializing on the server.</span>
                        </div>
                      )}
                      <MasterTriageQueue
                        cases={patientCases}
                        totalQueueCount={queueTotalCount}
                        appointments={doctorAppointments}
                        appointmentsTotalCount={appointmentsTotalCount}
                        loggedInDoctor={loggedInDoctor}
                        streamStatus={streamStatus}
                        showArchived={showArchived}
                        onToggleShowArchived={handleToggleShowArchived}
                        queueLoading={queueLoading}
                        queueError={queueError}
                        onRefreshQueue={() => refreshQueueAndAppointments(showArchived)}
                        onServerSearchQueue={handleServerSearchQueue}
                        onLoadMoreCases={handleLoadMoreCases}
                        onServerFilterAppointments={handleServerFilterAppointments}
                        desktopAlertsEnabled={desktopAlertsEnabled}
                        onToggleDesktopAlerts={handleToggleDesktopAlerts}
                        onArchivePatient={handleArchivePatient}
                        onUnarchivePatient={handleUnarchivePatient}
                        onSelectPatient={(id) => openPatientChartById(id)}
                        onNewAssessment={() => handleTabChange('assessment')}
                        onUpdateAppointmentStatus={handleUpdateAppointmentStatus}
                        onRescheduleAppointment={handleRescheduleAppointment}
                        onCreateAppointment={handleCreateAppointment}
                      />
                    </>
                  )}

                  {/* Screen 2, 3, 4: The Patient Command Center */}
                  {activeTab === 'command_center' && (
                    <PatientCommandCenter
                      patient={patient}
                      loggedInDoctor={loggedInDoctor}
                      onOpenReportModal={() => setIsReportModalOpen(true)}
                      onOpenReferralModal={() => setIsReferralModalOpen(true)}
                      onOpenFhirModal={() => setIsFhirModalOpen(true)}
                      onOpenScribeModal={() => setIsScribeModalOpen(true)}
                      onBackToQueue={() => setActiveTab('queue')}
                      onVerifyPatient={handleVerifyPatient}
                      onUpdateDemographics={handleUpdateDemographics}
                      editDemoOpen={editDemoModalOpen}
                      onCloseEditDemo={() => setEditDemoModalOpen(false)}
                      externalNotesOverride={scribeNotesDraft}
                      onConsumeExternalNotes={handleConsumeExternalNotes}
                    />
                  )}

                  {activeTab === 'analytics' && (
                    <AnalyticsView
                      cases={patientCases}
                      appointments={doctorAppointments}
                      onSelectPatient={(id, fallbackObj) => openPatientChartById(id, fallbackObj)}
                      onNavigateToQueue={() => setActiveTab('queue')}
                    />
                  )}

                  {activeTab === 'registry' && (
                    <WoundRegistryView
                      cases={patientCases}
                      loggedInDoctor={loggedInDoctor}
                      onSelectPatientWound={(mrn, fallbackObj) => openPatientChartById(mrn, fallbackObj)}
                      onOpenFhirForPatient={(mrn, fallbackObj) => openFhirForPatient(mrn, fallbackObj)}
                      onArchivePatient={handleArchivePatient}
                      onUnarchivePatient={handleUnarchivePatient}
                      onDeletePatient={handleDeletePatient}
                      onMergePatients={handleMergePatients}
                    />
                  )}

                  {activeTab === 'assessment' && (
                    <motion.div
                      initial={{ opacity: 0, y: 15 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.4 }}
                      className="p-4 sm:p-6 max-w-7xl mx-auto w-full"
                    >
                      {intakeError && (
                        <div className="mb-4 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>{intakeError}</span>
                        </div>
                      )}
                      {/* 2-Row Layout: Top (Image Intake Left + Physician Parameters Right) & Bottom (Full-Width AI Telemetry) */}
                      <div className="flex flex-col gap-6 w-full">
                        {/* Top Row: Clinical Image Intake (Left) & Physician Clinical Parameters (Right) */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch w-full">
                          <ImageUploaderCard
                            imageSrc={imageSrc}
                            setImageSrc={(val) => {
                              setImageSrc(val)
                              setIntakeError('')
                            }}
                            onImageFileSelect={(file) => {
                              setImageFile(file)
                              setIntakeError('')
                            }}
                            isAnalyzing={isAnalyzing}
                            arucoScale={arucoScale}
                            woundArea={woundArea}
                          />

                          <ClinicalFormCard
                            existingPatients={allLiveCases}
                            linkedPatientId={intakeLinkedPatientId}
                            onSelectExistingPatient={handleLinkExistingIntakePatient}
                            onSelectMobilePatient={handleSelectMobilePatient}
                            onClearIntake={() => clearIntakeForm()}
                            patientName={intakePatientName}
                            setPatientName={setIntakePatientName}
                            patientAge={intakePatientAge}
                            setPatientAge={setIntakePatientAge}
                            patientGender={intakePatientGender}
                            setPatientGender={setIntakePatientGender}
                            diabetesType={intakeDiabetesType}
                            setDiabetesType={setIntakeDiabetesType}
                            hba1c={intakeHba1c}
                            setHba1c={setIntakeHba1c}
                            patientEmail={intakePatientEmail}
                            setPatientEmail={setIntakePatientEmail}
                            patientPhone={intakePatientPhone}
                            setPatientPhone={setIntakePatientPhone}
                            locationLabel={intakeLocationLabel}
                            setLocationLabel={setIntakeLocationLabel}
                            siteHindfoot={siteHindfoot}
                            setSiteHindfoot={(v) => { setSiteHindfoot(v); setHasAnalyzed(false); setAnalyzedSinbadScore(null) }}
                            ischemia={ischemia}
                            setIschemia={(v) => { setIschemia(v); setHasAnalyzed(false); setAnalyzedSinbadScore(null) }}
                            neuropathy={neuropathy}
                            setNeuropathy={(v) => { setNeuropathy(v); setHasAnalyzed(false); setAnalyzedSinbadScore(null) }}
                            depthDeep={depthDeep}
                            setDepthDeep={(v) => { setDepthDeep(v); setHasAnalyzed(false); setAnalyzedSinbadScore(null) }}
                            hasInfection={hasInfection}
                            setHasInfection={(v) => { setHasInfection(v); setHasAnalyzed(false); setAnalyzedSinbadScore(null) }}
                            onRunAnalysis={handleRunAnalysis}
                            isAnalyzing={isAnalyzing}
                            analysisStep={analysisStep}
                          />
                        </div>

                        {/* Bottom Row: Full-Width AI Diagnostic Telemetry & Risk Index */}
                        <div className="w-full">
                          <AiResultsColumn
                            patient={patient}
                            sinbadScore={calculatedSinbadScore}
                            woundArea={woundArea}
                            majorAxisCm={intakeMajorAxisCm}
                            minorAxisCm={intakeMinorAxisCm}
                            arucoScale={arucoScale}
                            arucoDetected={intakeArucoDetected}
                            infectionRisk={infectionRisk}
                            convnextConfidence={convnextConfidence}
                            tissueBreakdown={tissueBreakdown}
                            healingTime={healingTime}
                            triageLabel={triageLabel}
                            triageColor={triageColor}
                            siteHindfoot={siteHindfoot}
                            ischemia={ischemia}
                            neuropathy={neuropathy}
                            depthDeep={depthDeep}
                            hasInfection={hasInfection}
                            isAnalyzing={isAnalyzing}
                            hasAnalyzed={hasAnalyzed}
                            onGenerateReport={() => setIsReportModalOpen(true)}
                            onGenerateReferral={() => setIsReferralModalOpen(true)}
                          />
                        </div>
                      </div>
                    </motion.div>
                  )}
                  </Suspense>
                </ClinicalErrorBoundary>
              </main>
            </div>

            {/* 3. Clinical Modals (protected inside ClinicalErrorBoundary) */}
            <ClinicalErrorBoundary onReset={() => { setIsReportModalOpen(false); setIsReferralModalOpen(false); setIsFhirModalOpen(false); setIsDoctorAuthModalOpen(false); setIsScribeModalOpen(false); setIsStaffModalOpen(false); }}>
              <Suspense fallback={null}>
              <ReportModal
                isOpen={isReportModalOpen}
                onClose={() => setIsReportModalOpen(false)}
                patient={patient}
                loggedInDoctor={loggedInDoctor}
                sinbadScore={modalSinbadScore}
                woundArea={modalWoundArea}
                infectionRisk={modalInfectionRisk}
                triageLabel={modalTriageLabel}
                healingTime={modalHealingTime}
              />

              <ReferralModal
                isOpen={isReferralModalOpen}
                onClose={() => setIsReferralModalOpen(false)}
                patient={patient}
                loggedInDoctor={loggedInDoctor}
                sinbadScore={modalSinbadScore}
                woundArea={modalWoundArea}
                infectionRisk={modalInfectionRisk}
              />

              {/* HL7 / FHIR Release 4 Document Bundle Modal */}
              <FhirExportModal
                isOpen={isFhirModalOpen}
                onClose={() => setIsFhirModalOpen(false)}
                patient={patient}
                sinbadScore={modalSinbadScore}
                woundArea={modalWoundArea}
                infectionRisk={modalInfectionRisk}
              />

              {/* Cryptographic Security & Doctor Authentication Modal */}
              <DoctorAuthModal
                isOpen={isDoctorAuthModalOpen}
                noticeMessage={sessionExpiredNotice}
                onClose={() => setIsDoctorAuthModalOpen(false)}
                onLoginSuccess={(doctorProfile) => {
                  if (doctorProfile) setLoggedInDoctor(doctorProfile)
                  setSessionExpiredNotice('')
                  setIsDoctorAuthModalOpen(false)
                  setAuthSessionEpoch((n) => n + 1)
                }}
              />

              {/* Clinical RAG Agent & IWGDF Scribe Note Generator */}
              <ClinicalRAGScribeModal
                isOpen={isScribeModalOpen}
                onClose={() => setIsScribeModalOpen(false)}
                activePatient={patient}
                isLiveBackend={isLiveBackend}
                onApplyToChartNotes={(soapText) => {
                  setScribeNotesDraft(soapText)
                  setIsScribeModalOpen(false)
                  setActiveTab('command_center')
                }}
              />

              <ClinicStaffModal
                isOpen={isStaffModalOpen}
                onClose={() => setIsStaffModalOpen(false)}
                loggedInDoctor={loggedInDoctor}
              />
              </Suspense>
            </ClinicalErrorBoundary>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
