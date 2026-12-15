import React, { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Menu, AlertCircle } from 'lucide-react'
import CustomCursor from './components/CustomCursor'
import LandingPage from './components/LandingPage'
import Sidebar from './components/Sidebar'
import Header from './components/Header'
import ImageUploaderCard from './components/ImageUploaderCard'
import ClinicalFormCard from './components/ClinicalFormCard'
import AiResultsColumn from './components/AiResultsColumn'
import ReportModal from './components/ReportModal'
import ReferralModal from './components/ReferralModal'
import FhirExportModal from './components/FhirExportModal'
import MasterTriageQueue from './components/MasterTriageQueue'
import PatientCommandCenter from './components/PatientCommandCenter'
import AnalyticsView from './components/AnalyticsView'
import WoundRegistryView from './components/WoundRegistryView'
import DoctorAuthModal from './components/DoctorAuthModal'
import ClinicalRAGScribeModal from './components/ClinicalRAGScribeModal'
import ClinicalErrorBoundary from './components/ClinicalErrorBoundary'
import LegalPagesView, { isLegalRoute } from './components/LegalPagesView'
import Heal6Logo from './components/Heal6Logo'
import {
  analyzeWoundWithBackend,
  calculateLocalSinbadScore,
  fetchPatientQueue,
  fetchPatientById,
  fetchDoctorAppointments,
  updateDoctorAppointment,
  createDoctorAppointment,
  archivePatient,
  unarchivePatient,
  verifyPatientReport,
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

  // Live Backend status & queue operational state
  const [isLiveBackend, setIsLiveBackend] = useState(false)
  const [modelsReady, setModelsReady] = useState(true)
  const [queueLoading, setQueueLoading] = useState(false)
  const [queueError, setQueueError] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState('')

  // Clinical Schedule Selected Date
  const [selectedDate, setSelectedDate] = useState('ALL')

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
  const patient =
    (selectedPatientId &&
      (patientCases.find((p) => p.id === selectedPatientId) ||
        allLiveCases.find((p) => p.id === selectedPatientId))) ||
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
  const [arucoScale, setArucoScale] = useState(42)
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

  // Real-Time Streaming & Emergency Alerting State
  const [activeAlert, setActiveAlert] = useState(null)
  const activeAlertRef = useRef(null)
  const alertQueueRef = useRef([])
  const [streamStatus, setStreamStatus] = useState({ isConnected: false, protocol: 'DISCONNECTED', latencyMs: 0 })

  const activePatientRef = useRef(null)
  const allLiveCasesRef = useRef([])
  const showArchivedRef = useRef(false)
  const stepTimersRef = useRef([])
  const fetchedChartKeysRef = useRef(new Set())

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
    showArchivedRef.current = showArchived
  }, [showArchived])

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
    setArucoScale(42)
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
  const handleLinkExistingIntakePatient = (existingId) => {
    if (!existingId) {
      clearIntakeForm()
      return
    }
    const found =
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
    setArucoScale(42)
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
      clearIntakeForm()
      setSessionExpiredNotice(ev?.detail?.reason || 'Your clinical session expired. Please sign in again to continue.')
      setIsDoctorAuthModalOpen(true)
    }
    window.addEventListener('heal6:auth-expired', onAuthExpired)
    return () => window.removeEventListener('heal6:auth-expired', onAuthExpired)
  }, [])

  // Sign out cleanly: erase session JWT, disconnect stream, and purge patient PHI from React memory
  const handleSignOut = () => {
    logoutDoctor()
    triageStream.disconnect()
    setAllLiveCases([])
    setPatientCases([])
    setDoctorAppointments([])
    setSelectedPatientId(null)
    setActiveAlert(null)
    setIsReportModalOpen(false)
    setIsReferralModalOpen(false)
    setIsFhirModalOpen(false)
    setIsScribeModalOpen(false)
    setIsDoctorAuthModalOpen(false)
    clearIntakeForm()
    setSessionExpiredNotice('')
    setLoggedInDoctor(null)
    setViewMode('landing')
  }

  // Reusable live snapshot loader (works even when ML weights are still warming as long as DB is connected)
  const refreshQueueAndAppointments = async (archivedOverride = null) => {
    const useArchived = archivedOverride !== null ? archivedOverride : showArchivedRef.current
    setQueueLoading(true)
    setQueueError('')
    try {
      const health = await checkBackendHealthDetails()
      setIsLiveBackend(health.reachable)
      setModelsReady(health.modelsReady)

      if (!health.reachable) {
        setQueueError('Unable to reach the clinical backend database. Check server status and click Retry.')
        return
      }

      const [queueRes, apptsRes] = await Promise.all([
        fetchPatientQueue({ archivedOnly: useArchived }),
        fetchDoctorAppointments()
      ])
      if (queueRes.success && Array.isArray(queueRes.data)) {
        setAllLiveCases(queueRes.data)
        setPatientCases(queueRes.data)
        if (queueRes.data.length > 0) {
          setSelectedPatientId((prev) => (prev && queueRes.data.some((p) => p.id === prev) ? prev : queueRes.data[0].id))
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
    } catch (err) {
      setQueueError(err?.message || 'Unable to synchronize clinical data.')
    } finally {
      setQueueLoading(false)
    }
  }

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

      // 2. Insert into live cases and sort by SINBAD severity descending
      const updateList = (prev) => {
        const exists = prev.some((p) => p.id === newPatient.id)
        const updated = exists
          ? prev.map((p) => (p.id === newPatient.id ? newPatient : p))
          : [newPatient, ...prev]
        return updated.sort((a, b) => (b.calculatedSinbad || 0) - (a.calculatedSinbad || 0))
      }
      setAllLiveCases(updateList)
      setPatientCases(updateList)
    })

    // Emergency Critical Alert (SINBAD >= 4) — merge to preserve isNewPatient & full patientData
    const unsubCritical = triageStream.on('critical', (alertData) => {
      if (!isMounted) return
      const isNewPatient = !allLiveCasesRef.current.some((p) => p.id === alertData.patientId)
      enqueueAlert({
        ...alertData,
        id: `${alertData.patientId}-${Date.now()}`,
        isCritical: true,
        isNewPatient,
        eventKind: 'critical',
        receivedAt: new Date().toISOString()
      })
    })

    // Patient Verified Event — update both allLiveCases & patientCases with full verified metadata
    const unsubVerified = triageStream.on('verified', ({ patientId, verification }) => {
      if (!isMounted) return
      const applyVerified = (prev) =>
        prev.map((p) =>
          p.id === patientId
            ? {
              ...p,
              verifiedByDoctor: true,
              verifiedStatus: 'Physician Verified',
              reverificationRequested: false,
              calculatedSinbad: verification?.finalScore ?? p.calculatedSinbad,
              sinbadScore: verification?.finalScore ?? p.sinbadScore,
              triageLevel: verification?.triageLevel || p.triageLevel,
              triageColor: verification?.triageColor || p.triageColor,
              doctorVerificationNotes: verification?.doctorNotes ?? p.doctorVerificationNotes,
              prescriptions: verification?.prescriptions ?? p.prescriptions,
              precautions: verification?.precautions ?? p.precautions,
              followUpDate: verification?.followUpDate ?? p.followUpDate,
              reviewStatus: verification?.reviewStatus ?? p.reviewStatus
            }
            : p
        )
      setAllLiveCases(applyVerified)
      setPatientCases(applyVerified)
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
        refreshQueueAndAppointments(showArchivedRef.current)
      }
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
            setAllLiveCases(queueRes.data)
            setPatientCases(queueRes.data)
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
      clearInterval(fallbackInterval)
      triageStream.disconnect()
    }
  }, [loggedInDoctor?.email])

  // Clinical Schedule Date Selector Handler (strictly live backend cases)
  const handleSelectDate = (dateKey) => {
    setSelectedDate(dateKey)
    let selectedCases = []
    if (allLiveCases.length > 0) {
      if (dateKey === 'ALL') {
        selectedCases = allLiveCases
      } else {
        const matching = allLiveCases.filter(c => (c.generatedAt || c.dateAssessed || '').startsWith(dateKey))
        selectedCases = matching.length > 0 ? matching : allLiveCases
      }
      setPatientCases(selectedCases)
    }

    if (selectedCases && selectedCases.length > 0) {
      setSelectedPatientId(selectedCases[0].id)
    }
  }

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
    const mergeChart = (prev) => {
      let matched = false
      const next = prev.map((p) => {
        if (String(p.id || '').trim().toLowerCase() === String(full.id || patientId).trim().toLowerCase()) {
          matched = true
          return { ...p, ...full }
        }
        return p
      })
      return matched ? next : [full, ...next]
    }
    setAllLiveCases(mergeChart)
    setPatientCases(mergeChart)
  }

  useEffect(() => {
    if (viewMode !== 'workstation' || activeTab !== 'command_center' || !patient?.id) return
    const chartKey = `${patient.id}::${patient.assessmentId || ''}`
    const needsFullChart =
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
      setQueueNotice(null)
      setSelectedPatientId(match.id)
      setActiveTab('command_center')
      loadFullPatientChart(match.id)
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
      if (d.ai_diagnostics?.pixels_per_cm) {
        setArucoScale(d.ai_diagnostics.pixels_per_cm)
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
      const q = await fetchPatientQueue({ archivedOnly: false })
      if (q.success && q.data) {
        setAllLiveCases(q.data)
        setPatientCases(q.data)
        const updatedTarget =
          (targetPatientId && q.data.find((p) => p.id === targetPatientId)) ||
          d.patient_record ||
          q.data[0]
        if (updatedTarget?.id) {
          setSelectedPatientId(updatedTarget.id)
          setIntakeLinkedPatientId(updatedTarget.id)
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

  const handleReset = () => {
    refreshQueueAndAppointments(showArchivedRef.current)
  }

  const handleToggleShowArchived = async (nextVal) => {
    setShowArchived(nextVal)
    showArchivedRef.current = nextVal
    await refreshQueueAndAppointments(nextVal)
  }

  const handleArchivePatient = async (patientId) => {
    await archivePatient(patientId)
    await refreshQueueAndAppointments(showArchivedRef.current)
  }

  const handleUnarchivePatient = async (patientId) => {
    await unarchivePatient(patientId)
    await refreshQueueAndAppointments(showArchivedRef.current)
  }

  const handleVerifyPatient = async (patientId, payload) => {
    // Let errors propagate to PatientCommandCenter so failed sign-offs NEVER fake success
    await verifyPatientReport(patientId, payload)
    const q = await fetchPatientQueue({ archivedOnly: showArchivedRef.current })
    if (q.success && q.data) {
      setAllLiveCases(q.data)
      setPatientCases(q.data)
      setSelectedPatientId(patientId)
    }
  }

  const handleUpdateAppointmentStatus = async (appointmentId, nextStatus) => {
    await updateDoctorAppointment(appointmentId, { status: nextStatus })
    const appts = await fetchDoctorAppointments()
    if (appts.success && Array.isArray(appts.data)) {
      setDoctorAppointments(appts.data)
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
    const appts = await fetchDoctorAppointments()
    if (appts.success && Array.isArray(appts.data)) {
      setDoctorAppointments(appts.data)
    }
  }

  const handleCreateAppointment = async (payload) => {
    await createDoctorAppointment(payload)
    const appts = await fetchDoctorAppointments()
    if (appts.success && Array.isArray(appts.data)) {
      setDoctorAppointments(appts.data)
    }
  }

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
            <LandingPage
              onEnterWorkstation={(doctorProfile) => {
                if (doctorProfile) setLoggedInDoctor(doctorProfile)
                setViewMode('workstation')
              }}
              onOpenLegal={openLegalPage}
            />
          </motion.div>
        ) : (
          <motion.div
            key="workstation"
            initial={{ opacity: 0, scale: 1.02 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4 }}
            className="h-screen w-screen overflow-hidden bg-slate-50 dark:bg-[#0e120f] flex flex-col md:flex-row text-slate-800 dark:text-slate-100 antialiased font-sans transition-colors duration-300 relative"
          >
            {/* Ambient Lighting Glow Layers & Volumetric Light Rays */}
            <div className="fixed inset-0 pointer-events-none overflow-hidden -z-0">
              <div className="ambient-light-ray opacity-70" />
              <div className="absolute -top-40 left-1/3 -translate-x-1/2 w-[800px] h-[800px] bg-gradient-to-br from-emerald-100/50 via-teal-50/30 to-transparent dark:from-[#aceba7]/12 dark:via-[#12464e]/20 rounded-full blur-[140px]" />
              <div className="absolute top-1/3 right-0 translate-x-1/4 w-[700px] h-[700px] bg-gradient-to-bl from-cyan-100/40 via-blue-50/20 to-transparent dark:from-[#aceba7]/10 dark:via-[#12464e]/15 rounded-full blur-[150px]" />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[900px] h-[500px] bg-slate-200/20 dark:bg-[#aceba7]/[0.03] rounded-full blur-[160px]" />
            </div>

            {/* 1. Left-Hand Clinical Sidebar (responsive mobile drawer on < md) */}
            <Sidebar
              activeTab={activeTab}
              setActiveTab={handleTabChange}
              currentCaseIndex={currentCaseIndex}
              onSelectCase={handleSelectCase}
              cases={patientCases}
              loggedInDoctor={loggedInDoctor}
              isAnalyzing={isAnalyzing}
              onExitToLanding={handleSignOut}
              mobileOpen={mobileNavOpen}
              onCloseMobile={() => setMobileNavOpen(false)}
            />

            {/* 2. Main Workstation Area */}
            <div className="flex-1 flex flex-col min-w-0 overflow-y-auto overflow-x-hidden z-10">
              {/* Compact Mobile Top Bar (< md) */}
              <div className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 bg-white/95 dark:bg-[#0d1310]/95 backdrop-blur-md border-b border-[#12464e]/10 dark:border-[#223229]">
                <button
                  onClick={() => setMobileNavOpen(true)}
                  className="p-2 rounded-xl bg-[#12464e]/10 dark:bg-[#15221b] text-[#12464e] dark:text-[#aceba7] cursor-pointer"
                  aria-label="Open Clinical Navigation"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <Heal6Logo size="small" />
                <span className="text-[10px] font-mono font-bold px-2 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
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
                  isAnalyzing={isAnalyzing}
                  isLiveBackend={isLiveBackend}
                  streamStatus={streamStatus}
                />
              )}

              {/* View Switcher wrapped in ClinicalErrorBoundary so render bugs never white-screen */}
              <main className="flex-1 min-w-0">
                <ClinicalErrorBoundary onReset={() => setActiveTab('queue')}>
                  {/* Screen 1: The Master Triage Queue */}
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
                        appointments={doctorAppointments}
                        loggedInDoctor={loggedInDoctor}
                        selectedDate={selectedDate}
                        onSelectDate={handleSelectDate}
                        streamStatus={streamStatus}
                        showArchived={showArchived}
                        onToggleShowArchived={handleToggleShowArchived}
                        queueLoading={queueLoading}
                        queueError={queueError}
                        onRefreshQueue={() => refreshQueueAndAppointments(showArchived)}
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
                    />
                  )}

                  {activeTab === 'analytics' && <AnalyticsView cases={patientCases} />}

                  {activeTab === 'registry' && (
                    <WoundRegistryView
                      cases={patientCases}
                      onSelectPatientWound={(mrn) => openPatientChartById(mrn)}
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
                            arucoScale={arucoScale}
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
                            isAnalyzing={isAnalyzing}
                            hasAnalyzed={hasAnalyzed}
                            onGenerateReport={() => setIsReportModalOpen(true)}
                            onGenerateReferral={() => setIsReferralModalOpen(true)}
                          />
                        </div>
                      </div>
                    </motion.div>
                  )}
                </ClinicalErrorBoundary>
              </main>
            </div>

            {/* 3. Clinical Modals (protected inside ClinicalErrorBoundary) */}
            <ClinicalErrorBoundary onReset={() => { setIsReportModalOpen(false); setIsReferralModalOpen(false); setIsFhirModalOpen(false); setIsDoctorAuthModalOpen(false); setIsScribeModalOpen(false); }}>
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
                sinbadScore={calculatedSinbadScore}
                woundArea={woundArea}
                infectionRisk={infectionRisk}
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
                  triageStream.connect()
                  refreshQueueAndAppointments(showArchivedRef.current)
                }}
              />

              {/* Clinical RAG Agent & IWGDF Scribe Note Generator */}
              <ClinicalRAGScribeModal
                isOpen={isScribeModalOpen}
                onClose={() => setIsScribeModalOpen(false)}
                activePatient={patient}
                isLiveBackend={isLiveBackend}
              />
            </ClinicalErrorBoundary>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
