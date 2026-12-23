import React, { useState, useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import TopActionBar from './components/TopActionBar'
import PatientHeader from './components/PatientHeader'
import EmergencyAlert from './components/EmergencyAlert'
import DiagnosticVisuals from './components/DiagnosticVisuals'
import HealingTracker from './components/HealingTracker'
import ReportFooter from './components/ReportFooter'
import ScheduleModal from './components/ScheduleModal'
import RxModal from './components/RxModal'
import CareModal from './components/CareModal'
import AppointmentModal from './components/AppointmentModal'
import ReverifyModal from './components/ReverifyModal'
import ToolkitModal from './components/ToolkitModal'
import ScannerCropperModal from './components/ScannerCropperModal'
import ClinicalSelect from './components/ClinicalSelect'
import LegalPagesView from './components/LegalPagesView'
import CustomCursor from './components/CustomCursor'
import { FluidModal, FluidTabs, MetricBadge } from './components/fluid'
import { FLUID_SPRING, FLUID_TAP_SUBTLE } from './theme/fluidTokens'
import { isLegalRoute } from './utils/legalRoutes'
import { CloudArrowUp, Camera, Crop, Key, Copy, Check, SignIn, X, ShieldCheck } from '@phosphor-icons/react'

import {
  submitPatientDiagnostic,
  fetchPatientDoctorReview,
  fetchPatientReferrals,
  fetchFreshPdfLink,
  fetchFreshImageLink,
  fetchPatientAppointments,
  cancelPatientAppointment,
  reschedulePatientAppointment,
  setPatientSessionToken,
  lookupWalkinReport,
  loginPatientAccount,
  registerPatientAccount,
  requestPatientPasswordReset,
  confirmPatientPasswordReset,
  logoutPatientWebSession,
  fetchAuthenticatedReports,
  fetchAuthenticatedReportDetail,
  fetchPatientProfile,
  fetchServerFhirBundle,
  saveActiveWebReportState,
  loadActiveWebReportState,
  clearActiveWebReportState,
  getSavedWebPatientUser,
  setSavedWebPatientUser
} from "./services/api"
import { runEdgeInference } from "./services/edgeInference"
import {
  saveOfflineAssessment,
  getPendingSyncCount,
  syncPendingAssessmentsToCloud,
  registerAutoSync,
  purgeSyncedOfflineRecords,
  clearAllOfflineAssessments,
  clearOfflineAssessmentsForOtherOwners
} from "./services/offlineStorage"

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

  // Hydrate previously active report synchronously on mount (zero flash & satisfies React hook lint rules)
  const [initialSavedReport] = useState(() => loadActiveWebReportState())

  // --- CORE ROUTING STATE ---
  const [appState, setAppState] = useState(() => (initialSavedReport?.aiReport ? 'report' : 'intake'))
  const [aiReport, setAiReport] = useState(() => initialSavedReport?.aiReport || null)

  // --- NETWORK & OFFLINE SYNC STATE (automatic fallback; zero developer toggles exposed to patients) ---
  const [isOnline, setIsOnline] = useState(navigator.onLine)
  const [pendingSyncCount, setPendingSyncCount] = useState(0)
  const [isSyncing, setIsSyncing] = useState(false)
  const [analyzingStatus, setAnalyzingStatus] = useState("Running Deep Inference...")

  // --- UNIFIED FORM DATA ---
  const [formData, setFormData] = useState(() => ({
    name: "",
    age: "",
    gender: "Male",
    diabetesType: "Type 2 Diabetes",
    hba1c: "",
    isHindfoot: false,
    hasIschemia: false,
    hasNeuropathy: false,
    hasInfection: false,
    isDeep: false,
    ...(initialSavedReport?.formData || {})
  }))

  const [imageFile, setImageFile] = useState(null)
  const [originalImageSrc, setOriginalImageSrc] = useState(null)
  const [cropData, setCropData] = useState(null)
  const [imagePreview, setImagePreview] = useState(() => initialSavedReport?.imagePreview || null)
  const [isDragOver, setIsDragOver] = useState(false)
  const [consentAccepted, setConsentAccepted] = useState(false)
  const [reportMetadata, setReportMetadata] = useState(() => initialSavedReport?.reportMetadata || { id: '', date: '' })

  // --- MODAL & RECOVERY STATES ---
  const [isScannerOpen, setIsScannerOpen] = useState(false)
  const [isScheduleOpen, setIsScheduleOpen] = useState(false)
  const [isAppointmentOpen, setIsAppointmentOpen] = useState(false)
  const [isRxOpen, setIsRxOpen] = useState(false)
  const [isCareOpen, setIsCareOpen] = useState(false)
  const [isReverifyOpen, setIsReverifyOpen] = useState(false)
  const [isToolkitOpen, setIsToolkitOpen] = useState(false)
  const [confirmedAppointment, setConfirmedAppointment] = useState(null)
  const [appointmentsList, setAppointmentsList] = useState([])
  const [vascularReferrals, setVascularReferrals] = useState([])

  // Persistent session recovery, signed-in mobile account, retry choice & inline banners
  const [isRecoveryModalOpen, setIsRecoveryModalOpen] = useState(false)
  const [recoveryTab, setRecoveryTab] = useState('code') // 'code' | 'account'
  const [accountAuthMode, setAccountAuthMode] = useState('signin') // 'signin' | 'signup' | 'reset'
  const [lookupReportNo, setLookupReportNo] = useState('')
  const [lookupCodeInput, setLookupCodeInput] = useState('')
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [signupName, setSignupName] = useState('')
  const [signupEmail, setSignupEmail] = useState('')
  const [signupPassword, setSignupPassword] = useState('')
  const [signupConfirm, setSignupConfirm] = useState('')
  const [signupConsent, setSignupConsent] = useState(false)
  const [resetEmail, setResetEmail] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [resetNewPass, setResetNewPass] = useState('')
  const [resetStep, setResetStep] = useState('request')
  const [recoveryInfo, setRecoveryInfo] = useState('')
  const [recoveryBusy, setRecoveryBusy] = useState(false)
  const [recoveryError, setRecoveryError] = useState('')
  const [webAccountUser, setWebAccountUser] = useState(() => getSavedWebPatientUser())
  const [accountReports, setAccountReports] = useState([])
  const [loadingReportDetail, setLoadingReportDetail] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [isRefreshingStatus, setIsRefreshingStatus] = useState(false)
  const [confirmNewScanOpen, setConfirmNewScanOpen] = useState(false)
  const [cloudUploadError, setCloudUploadError] = useState('')
  const [inlineNotice, setInlineNotice] = useState(null) // { type: 'info' | 'error' | 'success', text: string }
  const submitAbortRef = useRef(null)
  const activeOwnerKey = webAccountUser?.id ? `user:${webAccountUser.id}` : 'walkin'
  const activeOwnerKeyRef = useRef(activeOwnerKey)
  useEffect(() => {
    activeOwnerKeyRef.current = activeOwnerKey
    getPendingSyncCount(activeOwnerKey).then(setPendingSyncCount).catch(() => {})
  }, [activeOwnerKey])

  const normalizeDiabetesOption = (raw) => {
    const val = String(raw || '').trim()
    if (!val) return ''
    const low = val.toLowerCase()
    if (low === 'type 2' || low === 'type 2 dm' || low === 'type ii' || low.includes('type 2') || low.includes('type ii')) {
      return 'Type 2 Diabetes'
    }
    if (low === 'type 1' || low === 'type 1 dm' || low === 'type i' || low.includes('type 1') || low.includes('type i')) {
      return 'Type 1 Diabetes'
    }
    if (low.includes('gestational')) return 'Gestational Diabetes'
    if (low.includes('prediabetes') || low.includes('pre-diabetes')) return 'Prediabetes'
    if (low === 'none' || low.includes('not sure') || low.includes('not recorded') || low === 'n/a') {
      return 'None / Not Sure'
    }
    return val
  }

  const resolvePatientScanId = () => {
    if (webAccountUser?.id) {
      const canonical =
        accountReports?.[0]?.patientIdentifier ||
        webAccountUser.patientId ||
        `PT-${webAccountUser.id}`
      sessionStorage.setItem('heal6_web_patient_id', canonical)
      return canonical
    }
    let existingId = sessionStorage.getItem('heal6_web_patient_id')
    if (!existingId) {
      const randHex =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
          : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(-8).toUpperCase()
      existingId = `PAT-${randHex}`
      sessionStorage.setItem('heal6_web_patient_id', existingId)
    }
    return existingId
  }

  const applyProfilePrefill = (prof) => {
    if (!prof || typeof prof !== 'object') return
    const mappedDm = normalizeDiabetesOption(prof.diabetesType)
    setFormData((prev) => ({
      ...prev,
      name: prof.name && String(prof.name).trim() ? String(prof.name).trim() : prev.name,
      age: prof.age !== undefined && prof.age !== null && String(prof.age).trim() ? String(prof.age).trim() : prev.age,
      gender: prof.gender && String(prof.gender).trim() ? String(prof.gender).trim() : prev.gender,
      diabetesType: mappedDm || prev.diabetesType,
      hba1c: prof.hba1c && String(prof.hba1c).trim() && !['not recorded', 'n/a', 'none'].includes(String(prof.hba1c).trim().toLowerCase()) ? String(prof.hba1c).trim() : prev.hba1c,
    }))
  }

  const prefilledAccountRef = useRef(null)
  useEffect(() => {
    const email = webAccountUser?.email || ''
    if (!email || appState !== 'intake' || prefilledAccountRef.current === email) return
    prefilledAccountRef.current = email
    fetchPatientProfile().then(applyProfilePrefill).catch(() => {})
  }, [webAccountUser, appState])

  const showNotice = (type, text) => {
    setInlineNotice({ type, text })
    setTimeout(() => setInlineNotice(null), 5000)
  }

  // Refresh signed full-resolution image URL when resuming a saved cloud report
  useEffect(() => {
    const repNum = initialSavedReport?.aiReport?.reportNumber || initialSavedReport?.aiReport?.report_number
    if (!repNum || initialSavedReport?.aiReport?.isOfflineEdge) return
    let active = true
    fetchFreshImageLink(repNum)
      .then((freshImgUrl) => {
        if (active && freshImgUrl) setImagePreview(freshImgUrl)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [initialSavedReport])

  // Persist active report whenever report state updates
  useEffect(() => {
    if (appState === 'report' && aiReport) {
      saveActiveWebReportState({ aiReport, formData, reportMetadata, imagePreview })
    }
  }, [appState, aiReport, formData, reportMetadata, imagePreview])

  // Close inline App modals on Escape key
  useEffect(() => {
    if (!isRecoveryModalOpen && !confirmNewScanOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsRecoveryModalOpen(false)
        setConfirmNewScanOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isRecoveryModalOpen, confirmNewScanOpen])

  const promoteSyncedCloudReport = (syncRes) => {
    const syncedResults = syncRes?.syncedResults || []
    if (syncedResults.length === 0) return
    const latestCloud = syncedResults[syncedResults.length - 1]?.cloudResponse
    if (!latestCloud) return
    const resolvedId =
      latestCloud.patient_id ||
      latestCloud.patientIdentifier ||
      latestCloud.patient_record?.id
    if (resolvedId) {
      sessionStorage.setItem('heal6_web_patient_id', resolvedId)
      setReportMetadata(prev => ({ ...prev, id: resolvedId }))
    }
    setAiReport(prev => (prev?.isOfflineEdge ? { ...latestCloud, isOfflineEdge: false } : prev))
  }

  // --- INITIALIZE OFFLINE SYNC & LISTENERS (Edge AI is strictly lazy-loaded only when offline) ---
  useEffect(() => {
    purgeSyncedOfflineRecords().catch(() => {})
    getPendingSyncCount(activeOwnerKeyRef.current).then(setPendingSyncCount).catch(console.warn)

    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    const unregisterAutoSync = registerAutoSync(
      submitPatientDiagnostic,
      (syncRes) => {
        promoteSyncedCloudReport(syncRes)
        getPendingSyncCount(activeOwnerKeyRef.current).then(setPendingSyncCount)
      },
      () => activeOwnerKeyRef.current
    )

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      unregisterAutoSync()
    }
  }, [])

  const handleManualSync = async () => {
    if (!isOnline) {
      showNotice('error', 'Cannot sync while offline. Reconnect to mobile data or Wi-Fi and retry.')
      return
    }
    setIsSyncing(true)
    try {
      const res = await syncPendingAssessmentsToCloud(submitPatientDiagnostic, activeOwnerKeyRef.current)
      promoteSyncedCloudReport(res)
      const remaining = await getPendingSyncCount(activeOwnerKeyRef.current)
      setPendingSyncCount(remaining)
      showNotice('success', `Cloud sync complete: ${res.synced} of ${res.count} screening(s) transmitted.`)
    } catch (err) {
      showNotice('error', `Sync failed: ${err.message}`)
    } finally {
      setIsSyncing(false)
    }
  }

  // Download/Open Official PDF cleanly without spawning orphaned about:blank tabs or navigating away
  const handleDownloadOfficialPdf = async () => {
    if (patientData.isOfflineEdge) {
      window.print()
      return
    }
    const repNum = aiReport?.reportNumber || aiReport?.report_number
    const fallbackSigned = aiReport?.pdfUrl || aiReport?.pdf_url
    const popup = window.open('about:blank', '_blank')
    if (popup) {
      try { popup.opener = null } catch { }
    }
    try {
      let targetUrl = null
      if (repNum) {
        targetUrl = await fetchFreshPdfLink(repNum).catch(() => null)
      }
      if (!targetUrl && fallbackSigned && fallbackSigned.includes('token=')) {
        targetUrl = fallbackSigned
      }
      if (targetUrl) {
        if (popup && !popup.closed) {
          popup.location.replace(targetUrl)
        } else {
          const a = document.createElement('a')
          a.href = targetUrl
          a.target = '_blank'
          a.rel = 'noopener noreferrer'
          a.download = `Heal6_Report_${repNum || 'Clinical'}.pdf`
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
        }
        return
      }
      if (popup && !popup.closed) popup.close()
      showNotice('error', 'Official PDF link unavailable — please verify your session or use Print.')
    } catch {
      if (popup && !popup.closed) popup.close()
      showNotice('error', 'Could not open Official PDF — please verify your session and retry.')
    }
  }

  const openRecoveredReport = (reportObj) => {
    if (!reportObj) return
    const pid = reportObj.patient_id || reportObj.patientIdentifier || reportObj.patient_record?.id || ''
    if (pid) {
      sessionStorage.setItem('heal6_web_patient_id', pid)
    }
    const prof = reportObj.profile || {}
    setFormData((prev) => ({
      ...prev,
      name: prof.name || prev.name || 'Patient',
      age: prof.age ?? prev.age ?? '',
      gender: prof.gender || prev.gender || 'Not recorded',
      diabetesType: prof.diabetesType || prev.diabetesType || 'Not recorded',
    }))
    setAiReport(reportObj)
    setImagePreview(reportObj.originalImage || null)
    const genDate = reportObj.generatedAt ? new Date(reportObj.generatedAt) : new Date()
    setReportMetadata({
      id: pid,
      date: (Number.isNaN(genDate.getTime()) ? new Date() : genDate).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }),
    })
    setIsRecoveryModalOpen(false)
    setAppState('report')
  }

  const openAccountReportDetail = async (summaryRep) => {
    if (!summaryRep) return
    const repNum = summaryRep.reportNumber || summaryRep.report_number
    if (!repNum) {
      openRecoveredReport(summaryRep)
      return
    }
    setLoadingReportDetail(true)
    setRecoveryError('')
    try {
      const full = await fetchAuthenticatedReportDetail(repNum)
      openRecoveredReport(full || summaryRep)
    } catch {
      openRecoveredReport(summaryRep)
    } finally {
      setLoadingReportDetail(false)
    }
  }

  const handleLookupWalkinReport = async (e) => {
    e.preventDefault()
    setRecoveryError('')
    setRecoveryInfo('')
    if (!lookupReportNo.trim() || !lookupCodeInput.trim()) {
      setRecoveryError('Please enter both your Report Number (e.g. H6-...) and 6-character Access Code.')
      return
    }
    setRecoveryBusy(true)
    try {
      const recovered = await lookupWalkinReport(lookupReportNo, lookupCodeInput)
      await clearOfflineAssessmentsForOtherOwners('walkin')
      activeOwnerKeyRef.current = 'walkin'
      setPendingSyncCount(await getPendingSyncCount('walkin').catch(() => 0))
      // Walk-in recovery mints a walk-in token; clear stale registered account banner so tokens never desync
      setWebAccountUser(null)
      setAccountReports([])
      setSavedWebPatientUser(null)
      openRecoveredReport(recovered)
      showNotice('success', `Report ${recovered.reportNumber} restored with live physician status.`)
    } catch (err) {
      setRecoveryError(err?.message || 'Report number or access code did not match.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  const handleWebPatientSignIn = async (e) => {
    e.preventDefault()
    setRecoveryError('')
    setRecoveryInfo('')
    if (!loginEmail.trim() || !loginPassword) {
      setRecoveryError('Please enter your Heal6 patient email and password.')
      return
    }
    setRecoveryBusy(true)
    try {
      const authRes = await loginPatientAccount(loginEmail, loginPassword)
      const nextOwner = authRes.user?.id ? `user:${authRes.user.id}` : 'walkin'
      await clearOfflineAssessmentsForOtherOwners(nextOwner)
      activeOwnerKeyRef.current = nextOwner
      setPendingSyncCount(await getPendingSyncCount(nextOwner).catch(() => 0))
      // Clear any previous walk-in tab ID so signed-in account never hits 403 claim mismatch
      sessionStorage.removeItem('heal6_web_patient_id')
      setWebAccountUser(authRes.user || null)
      setLoginPassword('')
      fetchPatientProfile().then(applyProfilePrefill).catch(() => {})
      const reports = await fetchAuthenticatedReports()
      setAccountReports(reports)
      if (reports.length === 0) {
        setRecoveryInfo('Signed in! No past screening reports yet — close this dialog to submit a new foot screening.')
      }
    } catch (err) {
      setRecoveryError(err?.message || 'Invalid email or password.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  const handleWebPatientSignUp = async (e) => {
    e.preventDefault()
    setRecoveryError('')
    setRecoveryInfo('')
    if (!signupName.trim() || !signupEmail.trim() || !signupPassword) {
      setRecoveryError('Please fill in your full name, email, and password.')
      return
    }
    if (signupPassword.length < 8) {
      setRecoveryError('Password must be at least 8 characters long.')
      return
    }
    if (signupPassword !== signupConfirm) {
      setRecoveryError('Passwords do not match.')
      return
    }
    if (!signupConsent) {
      setRecoveryError('Please confirm the Privacy & Screening Consent checkbox to create an account.')
      return
    }
    setRecoveryBusy(true)
    try {
      const authRes = await registerPatientAccount({
        name: signupName,
        email: signupEmail,
        password: signupPassword,
        consentAccepted: signupConsent,
      })
      const nextOwner = authRes.user?.id ? `user:${authRes.user.id}` : 'walkin'
      await clearOfflineAssessmentsForOtherOwners(nextOwner)
      activeOwnerKeyRef.current = nextOwner
      setPendingSyncCount(await getPendingSyncCount(nextOwner).catch(() => 0))
      sessionStorage.removeItem('heal6_web_patient_id')
      setWebAccountUser(authRes.user || null)
      setSignupPassword('')
      setSignupConfirm('')
      setAccountReports([])
      setFormData((prev) => ({ ...prev, name: signupName.trim() }))
      setAccountAuthMode('signin')
      setRecoveryInfo('Account created! Close this dialog to submit your first foot screening.')
    } catch (err) {
      setRecoveryError(err?.message || 'Could not create patient account.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  const handleWebRequestPasswordReset = async (e) => {
    e.preventDefault()
    setRecoveryError('')
    setRecoveryInfo('')
    if (!resetEmail.trim() || !resetEmail.includes('@')) {
      setRecoveryError('Please enter your registered email address.')
      return
    }
    setRecoveryBusy(true)
    try {
      const res = await requestPatientPasswordReset(resetEmail)
      if (res?.emailDelivered === false && !res?.devResetCode) {
        setRecoveryError(
          res?.message ||
            'Email delivery is not yet configured on this server. Please contact your clinic administrator for password recovery.'
        )
        setResetStep('request')
        return
      }
      const hint = res?.devResetCode ? ` (Dev code: ${res.devResetCode})` : ''
      setRecoveryInfo((res?.message || 'Verification code sent if the account exists.') + hint)
      setResetStep('confirm')
    } catch (err) {
      setRecoveryError(err?.message || 'Could not initiate password reset.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  const handleWebConfirmPasswordReset = async (e) => {
    e.preventDefault()
    setRecoveryError('')
    setRecoveryInfo('')
    if (!resetCode.trim() || resetNewPass.length < 8) {
      setRecoveryError('Enter your 6-digit verification code and a new password (min 8 characters).')
      return
    }
    setRecoveryBusy(true)
    try {
      await confirmPatientPasswordReset(resetEmail, resetCode, resetNewPass)
      setLoginEmail(resetEmail.trim())
      setResetCode('')
      setResetNewPass('')
      setResetStep('request')
      setAccountAuthMode('signin')
      setRecoveryInfo('Password updated! Please sign in with your new password.')
    } catch (err) {
      setRecoveryError(err?.message || 'Invalid or expired reset code.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  const handleWebAccountSignOut = async () => {
    await logoutPatientWebSession()
    await clearAllOfflineAssessments()
    sessionStorage.removeItem('heal6_web_patient_id')
    setSavedWebPatientUser(null)
    setWebAccountUser(null)
    setAccountReports([])
    setAiReport(null)
    setVascularReferrals([])
    setAppointmentsList([])
    setConfirmedAppointment(null)
    setImageFile(null)
    setOriginalImageSrc(null)
    setCropData(null)
    setImagePreview(null)
    setReportMetadata({ id: '', date: '' })
    setFormData({
      name: "",
      age: "",
      gender: "Male",
      diabetesType: "Type 2 Diabetes",
      hba1c: "",
      isHindfoot: false,
      hasIschemia: false,
      hasNeuropathy: false,
      hasInfection: false,
      isDeep: false,
    })
    setConsentAccepted(false)
    setPendingSyncCount(0)
    setIsScannerOpen(false)
    setIsScheduleOpen(false)
    setIsAppointmentOpen(false)
    setIsRxOpen(false)
    setIsCareOpen(false)
    setIsReverifyOpen(false)
    setIsToolkitOpen(false)
    setConfirmNewScanOpen(false)
    setAppState('intake')
    showNotice('info', 'Signed out, revoked your active session, and cleared local screening data.')
  }

  const applyDoctorReviewSnapshot = (prev, review) => {
    if (!prev || !review) return prev
    if (!review.verifiedByDoctor) {
      return {
        ...prev,
        verifiedByDoctor: false,
        reverificationRequested: Boolean(review.reverificationRequested),
        reviewingPhysician: review.reverificationRequested ? 'Re-Verification Requested' : 'Pending Physician Review',
        reviewStatus: review.reviewStatus || (review.reverificationRequested ? 'Re-Verification Requested' : 'Awaiting Doctor Review'),
        followUpDate: null,
        precautions: [],
        clinicalProtocol: {
          ...(prev?.clinicalProtocol || {}),
          doctorFeedback: '',
          medications: [],
        },
        clinical_protocol: {
          ...(prev?.clinical_protocol || {}),
          doctor_feedback: '',
          medications: [],
        },
      }
    }

    const nextScore = typeof review.finalScore === 'number'
      ? review.finalScore
      : (prev?.calculatedSinbad ?? prev?.sinbadBreakdown?.totalScore ?? 0)
    const reviewTierUpper = String(review.triageLevel || '').toUpperCase()
    const isHighVerified =
      review.triageCategory === 'URGENT_ATTENTION' ||
      nextScore >= 4 ||
      /CRITICAL|URGENT|HIGH/.test(reviewTierUpper)
    const isModVerified =
      !isHighVerified && (
        review.triageCategory === 'ATTENTION_RECOMMENDED' ||
        nextScore >= 2 ||
        reviewTierUpper.includes('MODERATE')
      )
    const nextCategory = isHighVerified
      ? 'URGENT_ATTENTION'
      : isModVerified
        ? 'ATTENTION_RECOMMENDED'
        : 'LOW_CONCERN'
    const nextRecommendation = isHighVerified
      ? 'Urgent physician-verified diabetic foot escalation. Arrange immediate specialist / vascular evaluation per your care directives.'
      : isModVerified
        ? 'Physician-verified moderate foot risk. Follow prescribed dressings, strict offloading, and attend scheduled podiatry follow-up.'
        : 'Physician-verified low current foot risk. Continue preventive foot hygiene, protective footwear, and routine glycemic monitoring.'
    const nextDeadline =
      review.followUpDate
        ? `Scheduled clinical follow-up on ${review.followUpDate} (follow physician directives below).`
        : isHighVerified
          ? 'Urgent Specialist / Vascular Evaluation Required (24-48 Hours).'
          : isModVerified
            ? 'Follow-Up Podiatry Consultation Recommended within 7 Days.'
            : 'Continue Preventive Self-Care & Routine Diabetic Check-Ups.'
    const nextPrescriptions = Array.isArray(review.prescriptions) ? review.prescriptions : []
    const nextNotes = typeof review.doctorNotes === 'string' ? review.doctorNotes.trim() : ''
    const prevAiDiag = prev?.aiDiagnostics || prev?.ai_diagnostics || {}
    const clearedUlcer = Boolean(review.doctorClearedUlcer)
    const confirmedOverride = Boolean(review.doctorConfirmedUlcerOverride)
    const nextAiDiag = {
      ...prevAiDiag,
      doctorVerified: true,
      doctorClearedUlcer: clearedUlcer,
      doctorConfirmedUlcerOverride: confirmedOverride,
      ...(review.doctorOverrideSummary ? { doctorOverrideSummary: review.doctorOverrideSummary } : {}),
      ...(review.task1Classification ? { task1Classification: review.task1Classification } : {}),
      ...(clearedUlcer
        ? {
            woundDetected: false,
            calculatedAreaCm2: 0,
            woundAreaCm2: 0,
            maskImageBase64: '',
            croppedImageBase64: '',
            croppedMaskBase64: '',
            tissueBreakdown: { granulation: 0, slough: 0, necrotic: 0 },
          }
        : confirmedOverride
          ? { woundDetected: true }
          : (typeof review.woundDetected === 'boolean' ? { woundDetected: review.woundDetected } : {})),
    }

    return {
      ...prev,
      verifiedByDoctor: true,
      reverificationRequested: false,
      calculatedSinbad: nextScore,
      triageCategory: nextCategory,
      triageLevel: review.triageLevel || prev?.triageLevel,
      riskLevel: review.triageLevel || prev?.riskLevel,
      triageColor: review.triageColor || prev?.triageColor,
      healingEstimateWeeks: review.healingEstimateWeeks || prev?.healingEstimateWeeks,
      ...(clearedUlcer
        ? {
            woundAreaCm2: 0,
            aiMaskImage: '',
            tissue_granulation_percent: 0,
            tissue_slough_percent: 0,
            tissue_necrotic_percent: 0,
          }
        : {}),
      aiDiagnostics: nextAiDiag,
      sinbadBreakdown: {
        ...(prev?.sinbadBreakdown || {}),
        totalScore: nextScore,
        category: nextCategory,
        ...(review.verifiedSite !== null && review.verifiedSite !== undefined ? { siteScore: review.verifiedSite ? 1 : 0 } : {}),
        ...(review.verifiedIschemia !== null && review.verifiedIschemia !== undefined ? { ischemiaScore: review.verifiedIschemia ? 1 : 0 } : {}),
        ...(review.verifiedNeuropathy !== null && review.verifiedNeuropathy !== undefined ? { neuropathyScore: review.verifiedNeuropathy ? 1 : 0 } : {}),
        ...(review.verifiedBacterial !== null && review.verifiedBacterial !== undefined ? { infectionScore: review.verifiedBacterial ? 1 : 0 } : {}),
        ...(review.verifiedArea !== null && review.verifiedArea !== undefined ? { areaScore: review.verifiedArea ? 1 : 0 } : {}),
        ...(review.verifiedDepth !== null && review.verifiedDepth !== undefined ? { depthScore: review.verifiedDepth ? 1 : 0 } : {}),
      },
      reviewingPhysician: review.physicianName || 'Attending Physician',
      reviewStatus: review.reviewStatus || 'Reviewed & Prescribed',
      followUpDate: review.followUpDate || null,
      precautions: Array.isArray(review.precautions) ? review.precautions : [],
      clinicalProtocol: {
        ...(prev?.clinicalProtocol || {}),
        recommendation: nextRecommendation,
        actionDeadline: nextDeadline,
        doctorFeedback: nextNotes,
        medications: nextPrescriptions,
      },
      clinical_protocol: {
        ...(prev?.clinical_protocol || {}),
        recommendation: nextRecommendation,
        action_deadline: nextDeadline,
        doctor_feedback: nextNotes,
        medications: nextPrescriptions,
      },
    }
  }

  const handleManualStatusRefresh = async () => {
    const activeId = reportMetadata.id || aiReport?.patient_id || aiReport?.patientIdentifier || aiReport?.patient_record?.id
    const activeReportNum = aiReport?.reportNumber || aiReport?.report_number || null
    if (!activeId || aiReport?.isOfflineEdge) return
    setIsRefreshingStatus(true)
    try {
      const [review, refs, appts] = await Promise.all([
        fetchPatientDoctorReview(activeId, activeReportNum),
        fetchPatientReferrals(activeId),
        fetchPatientAppointments(),
      ])
      if (Array.isArray(refs)) setVascularReferrals(refs)
      if (Array.isArray(appts)) {
        setAppointmentsList(appts.map((a) => ({
          rawId: a.id,
          id: `APPT-${a.id}`,
          title: a.reason,
          provider: 'Diabetic Foot & Wound Care Clinic',
          preferredDate: a.preferredDate,
          preferredTime: a.preferredTime,
          timeText: `${a.preferredDate || 'TBD'}${a.preferredTime ? ` at ${a.preferredTime}` : ''}`,
          status: a.status || 'REQUESTED',
        })))
      }
      if (review) {
        setAiReport((prev) => applyDoctorReviewSnapshot(prev, review))
      }
      if (review && review.verifiedByDoctor) {
        showNotice('success', 'Latest physician review & directives synced.')
      } else if (review && review.reverificationRequested) {
        showNotice('info', 'Re-verification requested — awaiting updated physician review.')
      } else {
        showNotice('info', 'Status checked — your report is currently in the physician review queue.')
      }
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        showNotice('error', 'Your 24-hour session expired. Click Recover / Sign In to refresh your report access.')
        setRecoveryTab(webAccountUser ? 'account' : 'code')
        setIsRecoveryModalOpen(true)
      } else {
        showNotice('error', 'Could not reach the clinic server right now. Will retry automatically.')
      }
    } finally {
      setIsRefreshingStatus(false)
    }
  }

  const handleCancelPatientAppointment = async (rawId) => {
    await cancelPatientAppointment(rawId)
    setAppointmentsList(prev => prev.map(a => (a.id === rawId || a.rawId === rawId ? { ...a, status: 'CANCELLED' } : a)))
    setConfirmedAppointment(prev => (prev && (prev.rawId === rawId || prev.id === `APPT-${rawId}`) ? { ...prev, status: 'CANCELLED' } : prev))
  }

  const handleReschedulePatientAppointment = async (rawId, { preferredDate, preferredTime, notes }) => {
    const updated = await reschedulePatientAppointment(rawId, { preferredDate, preferredTime, notes })
    const nextDate = updated?.preferredDate || preferredDate
    const nextTime = updated?.preferredTime || preferredTime
    const nextStatus = updated?.status || 'RESCHEDULED'
    const nextTimeText = `${nextDate || 'TBD'}${nextTime ? ` at ${nextTime}` : ''}`
    setAppointmentsList((prev) =>
      prev.map((a) =>
        a.id === rawId || a.rawId === rawId
          ? { ...a, preferredDate: nextDate, preferredTime: nextTime, timeText: nextTimeText, notes: updated?.notes ?? (notes !== undefined ? notes : a.notes), status: nextStatus }
          : a
      )
    )
    setConfirmedAppointment((prev) =>
      prev && (prev.rawId === rawId || prev.id === `APPT-${rawId}`)
        ? { ...prev, preferredDate: nextDate, preferredTime: nextTime, timeText: nextTimeText, status: nextStatus }
        : prev
    )
  }

  // --- HANDLERS ---
  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }))
  }

  const handleCardToggle = (name) => {
    setFormData(prev => ({ ...prev, [name]: !prev[name] }))
  }

  const loadSelectedImageFile = (file) => {
    if (!file || !file.type?.startsWith('image/')) return
    setImageFile(file)
    setCropData(null)
    const reader = new FileReader()
    reader.onload = (ev) => {
      setOriginalImageSrc(ev.target.result)
      setImagePreview(ev.target.result)
    }
    reader.readAsDataURL(file)
  }

  const handleImageUpload = (e) => {
    if (e.target.files && e.target.files[0]) {
      loadSelectedImageFile(e.target.files[0])
      e.target.value = ''
    }
  }

  const handleImageDragOver = (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (!isDragOver) setIsDragOver(true)
  }

  const handleImageDragLeave = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(false)
  }

  const handleImageDrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(false)
    const droppedFile = e.dataTransfer?.files?.[0]
    if (droppedFile) {
      loadSelectedImageFile(droppedFile)
    }
  }

  const handleRemovePhoto = () => {
    setImageFile(null)
    setOriginalImageSrc(null)
    setCropData(null)
    setImagePreview(null)
  }

  const handleExportFhir = async () => {
    if (aiReport?.queuedWithoutEdgeAi) {
      showNotice('info', 'FHIR R4 export is available once your queued screening syncs with the cloud AI.')
      return
    }
    const escapeXml = (str) =>
      String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
    const normalizeFhirGender = (raw) => {
      const g = String(raw || '').trim().toLowerCase()
      if (g === 'male' || g === 'm') return 'male'
      if (g === 'female' || g === 'f') return 'female'
      if (g === 'other' || g === 'non-binary' || g === 'nonbinary') return 'other'
      return 'unknown'
    }

    const currentId = reportMetadata.id || aiReport?.patient_id || aiReport?.patientIdentifier || `DFU-${Math.floor(1000 + Math.random() * 9000)}`
    const downloadBundle = (bundleObj) => {
      const blob = new Blob([JSON.stringify(bundleObj, null, 2)], { type: 'application/fhir+json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Heal6_FHIR_R4_${currentId}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    }

    if (isOnline && !patientData.isOfflineEdge) {
      try {
        const lookupId = aiReport?.reportNumber || aiReport?.report_number || reportMetadata.id || aiReport?.patient_id
        const serverBundle = lookupId ? await fetchServerFhirBundle(lookupId) : null
        if (serverBundle && serverBundle.resourceType === 'Bundle') {
          downloadBundle(serverBundle)
          return
        }
      } catch {
        // Fall through to client synthesis if server unreachable
      }
    }

    const currentArea = parseFloat(aiReport?.woundAreaCm2 ?? aiReport?.aiDiagnostics?.calculatedAreaCm2 ?? aiReport?.ai_diagnostics?.calculated_area_cm2 ?? 0.0)
    const sinbadScore = aiReport?.sinbadBreakdown?.totalScore ?? aiReport?.calculatedSinbad ?? 0
    const triageLabel = aiReport?.triageLevel ?? aiReport?.riskLevel ?? aiReport?.triageCategory ?? "LOW RISK"
    const isVerified = Boolean(aiReport?.verifiedByDoctor)
    const fhirStatus = isVerified ? "final" : "preliminary"
    const nowIso = new Date().toISOString()
    const makeUrn = () => `urn:uuid:${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(16)}-4000-8000-000000000000`}`
    const compUrn = makeUrn()
    const patientUrn = makeUrn()
    const authorUrn = makeUrn()
    const areaUrn = makeUrn()
    const sinbadUrn = makeUrn()
    const reportUrn = makeUrn()
    const condUrn = makeUrn()

    const authorDisplay = isVerified
      ? (aiReport?.reviewingPhysician || "Attending Physician")
      : "Heal6 Automated Diabetic Foot Screening Service (Pending Physician Sign-Off)"

    const authorEntry = isVerified
      ? {
          fullUrl: authorUrn,
          resource: {
            resourceType: "Practitioner",
            id: `prac-${currentId}`,
            active: true,
            name: [{ use: "official", text: authorDisplay }]
          }
        }
      : {
          fullUrl: authorUrn,
          resource: {
            resourceType: "Organization",
            id: "org-heal6-screening",
            active: true,
            name: authorDisplay
          }
        }

    const isHindfootBool = Boolean(formData.isHindfoot)
    const isIschemiaBool = Boolean(formData.hasIschemia)
    const isNeuropathyBool = Boolean(formData.hasNeuropathy)
    const isInfectionBool = Boolean(formData.hasInfection)
    const isDeepBool = Boolean(formData.isDeep)
    const rawSb = aiReport?.sinbadBreakdown || {}
    const hasVerifiedUlcer = currentArea > 0 || (isVerified && (
      Number(rawSb.areaScore || 0) === 1 ||
      Number(rawSb.depthScore || 0) === 1 ||
      Number(rawSb.siteScore || 0) === 1 ||
      Number(rawSb.infectionScore || 0) === 1
    ))

    const sectionRefs = [
      { reference: reportUrn, display: "DiagnosticReport" },
      { reference: areaUrn, display: "Wound Area" },
      { reference: sinbadUrn, display: "SINBAD Total Score" }
    ]
    if (hasVerifiedUlcer) {
      sectionRefs.push({ reference: condUrn, display: "Diabetic Foot Ulcer Condition" })
    }

    const dmTypeClean = String(formData.diabetesType || '').trim()
    const dmExt = dmTypeClean && !['not recorded', 'none', 'unknown', 'n/a'].includes(dmTypeClean.toLowerCase())
      ? [{ url: "https://heal6.health/identifiers/diabetes-type", valueString: dmTypeClean }]
      : []
    const hba1cClean = String(formData.hba1c || aiReport?.profile?.hba1c || '').trim()
    const hba1cExt = hba1cClean && !['not recorded', 'none', 'unknown', 'n/a'].includes(hba1cClean.toLowerCase())
      ? [{ url: "https://heal6.health/identifiers/hba1c", valueString: hba1cClean }]
      : []
    const patientExtensions = [...dmExt, ...hba1cExt]

    const entries = [
      {
        fullUrl: compUrn,
        resource: {
          resourceType: "Composition",
          id: `comp-${currentId}`,
          status: fhirStatus,
          type: {
            coding: [{ system: "http://loinc.org", code: "39135-9", display: "Wound assessment" }]
          },
          subject: { reference: patientUrn },
          date: nowIso,
          author: [{ reference: authorUrn, display: authorDisplay }],
          title: "Heal6 Diabetic Foot Screening Summary",
          section: [
            {
              title: "Wound Measurements & Clinical Summary",
              text: { status: "generated", div: `<div xmlns="http://www.w3.org/1999/xhtml">${escapeXml(triageLabel)}</div>` },
              entry: sectionRefs
            }
          ]
        }
      },
      {
        fullUrl: patientUrn,
        resource: {
          resourceType: "Patient",
          id: currentId,
          name: [{ text: formData.name || "Walk-In Patient" }],
          gender: normalizeFhirGender(formData.gender),
          ...(patientExtensions.length > 0 ? { extension: patientExtensions } : {})
        }
      },
      authorEntry
    ]

    if (hasVerifiedUlcer) {
      entries.push({
        fullUrl: condUrn,
        resource: {
          resourceType: "Condition",
          id: `cond-${currentId}`,
          clinicalStatus: {
            coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-clinical", code: "active" }]
          },
          verificationStatus: {
            coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-ver-status", code: isVerified ? "confirmed" : "provisional" }]
          },
          category: [{
            coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-category", code: "encounter-diagnosis", display: "Encounter Diagnosis" }]
          }],
          code: {
            coding: [{ system: "http://snomed.info/sct", code: "371087003", display: "Ulcer of foot due to diabetes mellitus" }]
          },
          subject: { reference: patientUrn }
        }
      })
    }

    const examCategory = [{
      coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "exam", display: "Exam" }]
    }]

    const sinbadComponents = [
      { code: { text: "Site (Hindfoot=1, Forefoot=0)" }, valueInteger: Number(rawSb.siteScore ?? (hasVerifiedUlcer && isHindfootBool ? 1 : 0)) },
      { code: { text: "Ischemia (Reduced=1, Normal=0)" }, valueInteger: Number(rawSb.ischemiaScore ?? (isIschemiaBool ? 1 : 0)) },
      { code: { text: "Neuropathy (Loss=1, Intact=0)" }, valueInteger: Number(rawSb.neuropathyScore ?? (isNeuropathyBool ? 1 : 0)) },
      { code: { text: "Bacterial Infection (Present=1, None=0)" }, valueInteger: Number(rawSb.infectionScore ?? (isInfectionBool ? 1 : 0)) },
      { code: { text: "Area >= 1cm2 (Yes=1, No=0)" }, valueInteger: Number(rawSb.areaScore ?? (!patientData.areaIsUncalibrated && currentArea >= 1.0 ? 1 : 0)) },
      { code: { text: "Depth to Bone/Capsule (Yes=1, No=0)" }, valueInteger: Number(rawSb.depthScore ?? (hasVerifiedUlcer && isDeepBool ? 1 : 0)) },
    ]

    entries.push(
      {
        fullUrl: areaUrn,
        resource: {
          resourceType: "Observation",
          id: `obs-area-${currentId}`,
          status: fhirStatus,
          category: examCategory,
          code: {
            coding: [{ system: "http://loinc.org", code: "89260-4", display: "Area of wound" }]
          },
          subject: { reference: patientUrn },
          effectiveDateTime: nowIso,
          valueQuantity: {
            value: currentArea,
            unit: "cm2",
            system: "http://unitsofmeasure.org",
            code: "cm2"
          },
          note: patientData.areaIsUncalibrated
            ? [{ text: "Uncalibrated visual estimate (no 25mm ArUco marker detected)." }]
            : undefined
        }
      },
      {
        fullUrl: sinbadUrn,
        resource: {
          resourceType: "Observation",
          id: `obs-sinbad-${currentId}`,
          status: fhirStatus,
          category: examCategory,
          code: {
            coding: [
              { system: "http://loinc.org", code: "39135-9", display: "Wound assessment (IWGDF SINBAD composite score)" },
              { system: "https://heal6.health/fhir/CodeSystem/wound-metrics", code: "IWGDF-SINBAD-TOTAL", display: "IWGDF SINBAD 6-Factor Clinical Score (0-6)" }
            ]
          },
          subject: { reference: patientUrn },
          effectiveDateTime: nowIso,
          valueInteger: sinbadScore,
          component: sinbadComponents
        }
      },
      {
        fullUrl: reportUrn,
        resource: {
          resourceType: "DiagnosticReport",
          id: `report-${currentId}`,
          status: fhirStatus,
          category: [{
            coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0074", code: "OTH", display: "Other (Clinical Wound Assessment)" }]
          }],
          code: {
            coding: [{ system: "http://loinc.org", code: "39135-9", display: "Wound assessment" }]
          },
          subject: { reference: patientUrn },
          effectiveDateTime: nowIso,
          issued: nowIso,
          performer: [{ reference: authorUrn, display: authorDisplay }],
          result: [{ reference: areaUrn }, { reference: sinbadUrn }],
          conclusion: `${triageLabel}${isVerified ? '' : ' (Preliminary AI Screening — Pending Physician Sign-Off; Not a Standalone Medical Diagnosis)'}`
        }
      }
    )

    const fhirBundle = {
      resourceType: "Bundle",
      id: `heal6-bundle-${currentId}`,
      identifier: {
        system: "https://heal6.health/identifiers/bundles",
        value: `heal6-doc-${currentId}`
      },
      type: "document",
      timestamp: nowIso,
      entry: entries
    }

    downloadBundle(fhirBundle)
  }

  const runOfflineEdgeScreening = async () => {
    if (!imageFile) return
    setCloudUploadError('')
    setAppState('analyzing')
    setAnalyzingStatus("Running on-device preliminary screening & queueing for clinic sync...")
    const generatedPatientId = resolvePatientScanId()
    try {
      const edgeResult = await runEdgeInference({
        imageSource: imageFile,
        cropData,
        isHindfoot: formData.isHindfoot,
        hasIschemia: formData.hasIschemia,
        hasNeuropathy: formData.hasNeuropathy,
        hasInfection: formData.hasInfection,
        isDeep: formData.isDeep,
        patientName: formData.name,
        patientAge: formData.age,
        patientGender: formData.gender,
        diabetesType: formData.diabetesType,
        hba1c: formData.hba1c || '',
        patientId: generatedPatientId,
        onProgress: (msg) => setAnalyzingStatus(typeof msg === 'string' ? msg : (msg?.message || 'Running on-device screening...'))
      })
      await saveOfflineAssessment(edgeResult, imageFile, cropData, activeOwnerKeyRef.current)
      const updatedCount = await getPendingSyncCount(activeOwnerKeyRef.current)
      setPendingSyncCount(updatedCount)
      setAiReport(edgeResult)
      setReportMetadata({
        id: edgeResult.id,
        date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
      })
      setAppState('report')
    } catch (edgeError) {
      // Never lose the patient's photo when ONNX models aren't cached offline — queue it safely in IndexedDB for automatic cloud sync!
      console.warn("Edge Inference unavailable offline — queueing photo for cloud sync:", edgeError)
      try {
        const queuedChecklistScore =
          (formData.isHindfoot ? 1 : 0) +
          (formData.hasIschemia ? 1 : 0) +
          (formData.hasNeuropathy ? 1 : 0) +
          (formData.hasInfection ? 1 : 0) +
          (formData.isDeep ? 1 : 0)
        const queuedRecord = {
          isOfflineEdge: true,
          queuedWithoutEdgeAi: true,
          id: generatedPatientId,
          patient_id: generatedPatientId,
          patientName: formData.name,
          patientAge: Number(formData.age) || 0,
          patientGender: formData.gender,
          diabetesType: formData.diabetesType,
          hba1c: formData.hba1c || 'Not recorded',
          hasInfection: Boolean(formData.hasInfection),
          consentAccepted: Boolean(consentAccepted),
          locationLabel: formData.isHindfoot ? 'Right Plantar Hindfoot / Heel' : 'Forefoot / Plantar',
          siteScore: formData.isHindfoot ? 1 : 0,
          ischemiaScore: formData.hasIschemia ? 1 : 0,
          neuropathyScore: formData.hasNeuropathy ? 1 : 0,
          infectionScore: formData.hasInfection ? 1 : 0,
          bacterialScore: formData.hasInfection ? 1 : 0,
          depthScore: formData.isDeep ? 1 : 0,
          calculatedSinbad: queuedChecklistScore,
          woundAreaCm2: 0.0,
          areaIsUncalibrated: true,
          triageLevel: queuedChecklistScore >= 3 ? 'ATTENTION RECOMMENDED (QUEUED)' : 'QUEUED FOR CLOUD AI',
          triageColor: queuedChecklistScore >= 3 ? '#f59e0b' : '#0d9488',
          triageBg: '#f0fdfa',
          healingEstimateWeeks: 'Pending Cloud AI & Physician Review',
          cropData,
          clinicalProtocol: {
            recommendation: 'Photo saved securely offline. Full AI wound planimetry and physician review will run automatically as soon as internet reconnects.',
            actionDeadline: 'Auto-syncs on reconnect',
            doctorFeedback: edgeError?.message || 'Offline photo queued safely on your device for cloud screening.',
            medications: []
          }
        }
        await saveOfflineAssessment(queuedRecord, imageFile, cropData, activeOwnerKeyRef.current)
        const updatedCount = await getPendingSyncCount(activeOwnerKeyRef.current)
        setPendingSyncCount(updatedCount)
        setAiReport(queuedRecord)
        setReportMetadata({
          id: generatedPatientId,
          date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
        })
        showNotice('info', 'Offline photo saved safely on this device. It will upload automatically once internet returns.')
        setAppState('report')
      } catch (queueErr) {
        showNotice('error', `Could not queue offline screening: ${queueErr?.message || edgeError?.message}`)
        setAppState('intake')
      }
    }
  }

  const handleSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault()
    setCloudUploadError('')
    if (!formData.name || !formData.age) {
      showNotice('error', 'Please enter your full name and age before submitting.')
      return
    }
    if (!imageFile) {
      showNotice('error', 'Please upload or capture a clear foot photograph before submitting.')
      return
    }
    if (!consentAccepted) {
      showNotice('error', 'Please confirm the Clinical Screening & Privacy Consent checkbox before submitting.')
      return
    }

    setAppState('analyzing')

    // Canonical ID for signed-in users; per-tab sessionStorage ID for anonymous walk-in kiosks
    const generatedPatientId = resolvePatientScanId()
    const shouldUseEdge = !isOnline

    if (shouldUseEdge) {
      await runOfflineEdgeScreening()
      return
    }

    // 2. Cloud Inference — on transient 4G failure, let the user Retry Cloud Upload FIRST instead of blindly downloading 143 MB ONNX weights
    setAnalyzingStatus("Submitting your screening securely to Heal6 Clinic AI...")
    const abortCtrl = new AbortController()
    submitAbortRef.current = abortCtrl
    const idempotencyKey =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    try {
      const clinicalDataPayload = {
        id: generatedPatientId,
        patientId: generatedPatientId,
        name: formData.name,
        age: formData.age,
        gender: formData.gender,
        diabetesType: formData.diabetesType,
        hba1c: formData.hba1c || "Not recorded",
        isHindfoot: formData.isHindfoot,
        hasIschemia: formData.hasIschemia,
        hasNeuropathy: formData.hasNeuropathy,
        hasInfection: formData.hasInfection,
        isDeep: formData.isDeep,
        consentAccepted: Boolean(consentAccepted),
        consentVersion: '2026-12-v1',
        cropData
      }

      const response = await submitPatientDiagnostic(imageFile, clinicalDataPayload, {
        signal: abortCtrl.signal,
        idempotencyKey,
      })
      setAiReport(response)

      const resolvedId =
        response.patient_id ||
        response.patientIdentifier ||
        response.patient_record?.id ||
        generatedPatientId

      if (resolvedId) {
        sessionStorage.setItem('heal6_web_patient_id', resolvedId)
      }

      setReportMetadata({
        id: resolvedId,
        date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
      })

      setAppState('report')
    } catch (cloudError) {
      if (cloudError?.isCancelled || cloudError?.name === 'AbortError') {
        showNotice('info', 'Upload cancelled. You can retry whenever ready.')
        setAppState('intake')
        return
      }
      // NEVER fall back to Edge AI when the server explicitly rejected the image (HTTP 400/413/422 quality/validation failure)
      const status = cloudError?.status
      if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        showNotice('error', cloudError.message || "Your photo did not pass clinical image quality checks. Please retake a well-lit, focused photo of the foot.")
        setAppState('intake')
        return
      }
      console.warn("Cloud Pipeline Error:", cloudError)
      setCloudUploadError(
        cloudError?.message ||
        'Could not reach the Heal6 cloud server right now. Check your 4G/Wi-Fi signal to retry, or run a preliminary offline screening.'
      )
      setAppState('intake')
    } finally {
      submitAbortRef.current = null
    }
  }

  // --- VISIBILITY-AWARE DOCTOR REVIEW POLLING (Adaptive Backoff: 10s -> 15s -> 25s -> 30s; stays gently polling every 30s post-verification so doctor amendments & discontinued meds sync live) ---
  const verifiedPollRef = useRef(false)
  useEffect(() => {
    verifiedPollRef.current = Boolean(aiReport?.verifiedByDoctor)
  }, [aiReport?.verifiedByDoctor])

  useEffect(() => {
    const activeId = reportMetadata.id || aiReport?.patient_id || aiReport?.patientIdentifier || aiReport?.patient_record?.id
    const activeReportNum = aiReport?.reportNumber || aiReport?.report_number || null
    if (appState !== 'report' || !activeId || aiReport?.isOfflineEdge) return
    let isSubscribed = true
    let timerId = null
    let pollAttempts = 0
    const MAX_POLL_ATTEMPTS = 120
    let currentlyVerified = verifiedPollRef.current

    const scheduleNext = () => {
      if (!isSubscribed || pollAttempts >= MAX_POLL_ATTEMPTS) return
      if (typeof document !== 'undefined' && document.hidden) return
      const delayMs = currentlyVerified
        ? 30000
        : (pollAttempts < 4 ? 10000 : pollAttempts < 12 ? 15000 : pollAttempts < 24 ? 25000 : 30000)
      timerId = setTimeout(checkDoctorReview, delayMs)
    }

    const checkDoctorReview = async () => {
      if (!isSubscribed) return
      if (typeof document !== 'undefined' && document.hidden) return
      pollAttempts += 1
      try {
        const [review, refs, appts] = await Promise.all([
          fetchPatientDoctorReview(activeId, activeReportNum),
          fetchPatientReferrals(activeId),
          fetchPatientAppointments(),
        ])
        if (isSubscribed && Array.isArray(refs)) {
          setVascularReferrals(refs)
        }
        if (isSubscribed && Array.isArray(appts)) {
          setAppointmentsList(appts.map((a) => ({
            rawId: a.id,
            id: `APPT-${a.id}`,
            title: a.reason,
            provider: 'Diabetic Foot & Wound Care Clinic',
            preferredDate: a.preferredDate,
            preferredTime: a.preferredTime,
            timeText: `${a.preferredDate || 'TBD'}${a.preferredTime ? ` at ${a.preferredTime}` : ''}`,
            status: a.status || 'REQUESTED',
          })))
        }
        if (isSubscribed && review) {
          currentlyVerified = Boolean(review.verifiedByDoctor)
          setAiReport(prev => applyDoctorReviewSnapshot(prev, review))
        }
      } catch (err) {
        if (isSubscribed && (err?.status === 401 || err?.status === 403)) {
          isSubscribed = false
          return
        }
      }
      scheduleNext()
    }

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden && isSubscribed) {
        if (timerId) clearTimeout(timerId)
        checkDoctorReview()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    checkDoctorReview()
    return () => {
      isSubscribed = false
      if (timerId) clearTimeout(timerId)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [appState, reportMetadata.id, aiReport?.patient_id, aiReport?.patientIdentifier, aiReport?.patient_record?.id, aiReport?.reportNumber, aiReport?.isOfflineEdge])

  // --- DYNAMIC REPORT DATA MAPPING ---
  const resolvedSinbadScore = Number(
    aiReport?.calculatedSinbad ??
    aiReport?.sinbadBreakdown?.totalScore ??
    aiReport?.sinbadScore ??
    0
  )

  const patientData = {
    name: formData.name,
    id: reportMetadata.id || aiReport?.patient_id || aiReport?.patientIdentifier || 'PAT-LIVE',
    age: formData.age,
    gender: formData.gender,
    diabetesType: formData.diabetesType,
    sinbadScore: resolvedSinbadScore,
    lookupCode: aiReport?.lookupCode || '',

    reportId: aiReport?.reportNumber || aiReport?.report_number || reportMetadata.id || 'REP-LIVE',
    reportDate: reportMetadata.date,
    originalImage: aiReport?.isOfflineEdge ? (imagePreview || aiReport?.originalImage || null) : (aiReport?.originalImage || imagePreview || null),
    isOfflineEdge: aiReport?.isOfflineEdge || false,
    queuedWithoutEdgeAi: Boolean(aiReport?.queuedWithoutEdgeAi),

    aiMaskImage: (() => {
      const rawMask =
        aiReport?.aiMaskImage ??
        aiReport?.aiDiagnostics?.maskImageBase64 ??
        aiReport?.ai_diagnostics?.mask_image_base64 ??
        aiReport?.patient_record?.maskImage ??
        aiReport?.patient_record?.aiMaskImage
      if (!rawMask) return null
      if (rawMask.startsWith("data:")) return rawMask
      return `data:image/png;base64,${rawMask}`
    })(),

    doctorFeedback: aiReport?.verifiedByDoctor
      ? String(aiReport?.clinicalProtocol?.doctorFeedback ?? aiReport?.clinical_protocol?.doctor_feedback ?? '').trim()
      : (aiReport?.clinicalProtocol?.doctorFeedback ||
          aiReport?.clinical_protocol?.doctor_feedback ||
          (aiReport?.isOfflineEdge
            ? "On-device preliminary screening completed (uncalibrated area estimate) and queued for hospital synchronization and physician review."
            : "Preliminary AI screening complete. Awaiting attending physician review and in-person clinical correlation. Not a standalone medical diagnosis.")),
    actionDeadline:
      aiReport?.clinicalProtocol?.actionDeadline ||
      aiReport?.clinical_protocol?.action_deadline ||
      ((aiReport?.calculatedSinbad ?? aiReport?.sinbadBreakdown?.totalScore ?? aiReport?.sinbadScore ?? 0) >= 4
        ? "Seek Specialist Care within 24-48 Hours."
        : "Schedule Clinical Consultation within 7-14 Days."),
    medications: aiReport?.verifiedByDoctor
      ? (Array.isArray(aiReport?.clinicalProtocol?.medications)
          ? aiReport.clinicalProtocol.medications
          : (Array.isArray(aiReport?.clinical_protocol?.medications) ? aiReport.clinical_protocol.medications : []))
      : [],
    reviewingPhysician: aiReport?.verifiedByDoctor
      ? (aiReport?.reviewingPhysician || "Attending Physician")
      : (aiReport?.isOfflineEdge
        ? "Pending Sync & Physician Review"
        : "Pending Physician Review"),
    reviewStatus: aiReport?.verifiedByDoctor
      ? (aiReport?.reviewStatus || "Verified by Physician")
      : (aiReport?.queuedWithoutEdgeAi
        ? "Photo Queued Offline (Pending Cloud AI)"
        : (aiReport?.isOfflineEdge ? "Edge Calculated (Offline Queue)" : "Pending Physician Review")),

    arucoDetected: Boolean(
      aiReport?.arucoDetected ??
      aiReport?.aiDiagnostics?.arucoDetected ??
      aiReport?.ai_diagnostics?.aruco_detected ??
      false
    ),
    areaIsUncalibrated: Boolean(
      aiReport?.areaIsUncalibrated ??
      aiReport?.aiDiagnostics?.areaIsUncalibrated ??
      aiReport?.ai_diagnostics?.area_is_uncalibrated ??
      !(aiReport?.arucoDetected ?? aiReport?.aiDiagnostics?.arucoDetected ?? aiReport?.ai_diagnostics?.aruco_detected)
    ),

    ulcerProbabilityPercent: aiReport
      ? (aiReport.ulcerProbabilityPercent ?? aiReport.aiDiagnostics?.ulcerProbabilityPercent ?? aiReport.ai_diagnostics?.ulcer_probability_percent ?? 0)
      : 0,
    ulcerationRisk: aiReport
      ? (aiReport.infectionRiskPercent ?? aiReport.aiDiagnostics?.infectionRiskPercent ?? aiReport.ai_diagnostics?.infection_risk_percent ?? 0)
      : 0,
    biofilmSignalPercent: aiReport
      ? (aiReport.biofilmSignalPercent ?? aiReport.aiDiagnostics?.biofilmSignalPercent ?? aiReport.aiDiagnostics?.infectionRiskPercent ?? 0)
      : 0,
    clinicalInfectionReported: Boolean(
      aiReport?.clinicalInfectionReported ??
      aiReport?.aiDiagnostics?.clinicalInfectionReported ??
      aiReport?.ai_diagnostics?.clinical_infection_reported ??
      (aiReport?.sinbadBreakdown?.infectionScore === 1)
    ),
    doctorClearedUlcer: Boolean(
      aiReport?.doctorClearedUlcer ??
      aiReport?.aiDiagnostics?.doctorClearedUlcer ??
      false
    ),
    doctorConfirmedUlcerOverride: Boolean(
      aiReport?.doctorConfirmedUlcerOverride ??
      aiReport?.aiDiagnostics?.doctorConfirmedUlcerOverride ??
      false
    ),
    doctorOverrideSummary:
      aiReport?.doctorOverrideSummary ||
      aiReport?.aiDiagnostics?.doctorOverrideSummary ||
      '',
    modelWarnings: Array.isArray(aiReport?.aiDiagnostics?.modelWarnings)
      ? aiReport.aiDiagnostics.modelWarnings
      : (Array.isArray(aiReport?.modelWarnings) ? aiReport.modelWarnings : []),
    depthVisualAlert: Boolean(
      aiReport?.depthVisualAlert ??
      aiReport?.aiDiagnostics?.depthVisualAlert ??
      false
    ),
    majorAxisCm: Number(
      aiReport?.majorAxisCm ??
      aiReport?.aiDiagnostics?.majorAxisCm ??
      aiReport?.aiDiagnostics?.volumetric?.major_axis_cm ??
      0
    ),
    minorAxisCm: Number(
      aiReport?.minorAxisCm ??
      aiReport?.aiDiagnostics?.minorAxisCm ??
      aiReport?.aiDiagnostics?.volumetric?.minor_axis_cm ??
      0
    ),
    infectionSpread: aiReport
      ? (aiReport.tissue_slough_percent ?? aiReport.aiDiagnostics?.tissueBreakdown?.slough ?? aiReport.ai_diagnostics?.tissue_breakdown?.slough ?? 0.0)
      : 0.0,
    tissueDamage: aiReport
      ? (aiReport.tissue_necrotic_percent ?? aiReport.aiDiagnostics?.tissueBreakdown?.necrotic ?? aiReport.ai_diagnostics?.tissue_breakdown?.necrotic ?? 0.0)
      : 0.0,
    granulationTissue: aiReport
      ? (aiReport.tissue_granulation_percent ?? aiReport.aiDiagnostics?.tissueBreakdown?.granulation ?? aiReport.ai_diagnostics?.tissue_breakdown?.granulation ?? 0.0)
      : 0.0,
    healingEstimate: aiReport
      ? (aiReport.healingEstimateWeeks ?? aiReport.healing_time ?? "Pending Assessment")
      : "Pending Assessment",
    currentArea: aiReport
      ? (aiReport.woundAreaCm2 ?? aiReport.aiDiagnostics?.calculatedAreaCm2 ?? aiReport.ai_diagnostics?.calculated_area_cm2 ?? 0.0)
      : 0.0,
    currentPhase: aiReport
      ? (aiReport.riskLevel ?? aiReport.triageLevel ?? aiReport.triageCategory ?? aiReport.severity_tier ?? "Assessed")
      : "Pending",
    triageLabel: aiReport
      ? (aiReport.triageLevel ?? aiReport.riskLevel ?? aiReport.triageCategory ?? aiReport.triage_label ?? "LOW RISK")
      : "PENDING",
    triageColor: (() => {
      if (!aiReport) return "#059669"
      const lbl = String(aiReport.triageLevel ?? aiReport.riskLevel ?? aiReport.triageCategory ?? aiReport.triage_label ?? '').toUpperCase()
      const isHighOrCritical =
        resolvedSinbadScore >= 4 ||
        lbl.includes('CRITICAL') ||
        lbl.includes('EMERGENCY') ||
        lbl.includes('SURGICAL') ||
        lbl.includes('HIGH') ||
        lbl.includes('URGENT')
      if (isHighOrCritical) return '#e11d48'
      if (resolvedSinbadScore >= 2 || lbl.includes('MODERATE') || lbl.includes('ATTENTION')) return '#d97706'
      return aiReport.triageColor ?? aiReport.triage_color ?? '#059669'
    })(),

    verifiedByDoctor: Boolean(aiReport?.verifiedByDoctor),
    verificationStatus: aiReport?.verifiedByDoctor
      ? (aiReport.reviewStatus || "Verified by Physician")
      : (aiReport?.queuedWithoutEdgeAi
        ? "Photo Queued Offline (Pending Cloud AI)"
        : (aiReport?.isOfflineEdge ? "Edge Calculated (Offline Queue)" : "Pending Physician Review")),
    followUpDate: aiReport?.followUpDate,
    precautions: aiReport?.precautions || []
  }

  const handleLegalDataDeleted = async ({ type, reportNumber } = {}) => {
    const activeRepNum = aiReport?.reportNumber || aiReport?.report_number || ''
    if (
      type === 'account' ||
      !reportNumber ||
      (activeRepNum && String(activeRepNum).toUpperCase() === String(reportNumber).toUpperCase())
    ) {
      clearActiveWebReportState()
      sessionStorage.removeItem('heal6_web_patient_id')
      setAiReport(null)
      setVascularReferrals([])
      setAppointmentsList([])
      setConfirmedAppointment(null)
      setReportMetadata({ id: '', date: '' })
      setImageFile(null)
      setOriginalImageSrc(null)
      setCropData(null)
      setImagePreview(null)
      setAppState('intake')
    }
    if (type === 'account') {
      await clearAllOfflineAssessments().catch(() => {})
      prefilledAccountRef.current = null
      setPatientSessionToken(null)
      setSavedWebPatientUser(null)
      setWebAccountUser(null)
      setAccountReports([])
      setPendingSyncCount(0)
      setConsentAccepted(false)
      setFormData({
        name: "",
        age: "",
        gender: "Male",
        diabetesType: "Type 2 Diabetes",
        hba1c: "",
        isHindfoot: false,
        hasIschemia: false,
        hasNeuropathy: false,
        hasInfection: false,
        isDeep: false,
      })
    }
  }

  const handleOpenMyReports = () => {
    setRecoveryTab('account')
    setRecoveryError('')
    setIsRecoveryModalOpen(true)
    if (!webAccountUser) return
    fetchAuthenticatedReports()
      .then(setAccountReports)
      .catch((err) => {
        if (err?.status === 401 || err?.status === 403) {
          setWebAccountUser(null)
          setAccountReports([])
          setPatientSessionToken(null)
          setSavedWebPatientUser(null)
          setRecoveryError('Your session expired. Please sign in again to view your saved reports.')
        }
      })
  }

  const recoveryModal = (
    <FluidModal
      isOpen={Boolean(isRecoveryModalOpen)}
      onClose={() => setIsRecoveryModalOpen(false)}
      maxWidthClass="max-w-md"
      ariaLabel="Access Your Screening Reports"
      backdropClassName="no-print"
      panelClassName="rounded-[28px] bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] max-h-[92vh] flex flex-col text-slate-900"
    >
      {/* Deep Teal Signature Header (matched to Doctor Portal screenshots) */}
      <div className="bg-[#12464e] px-6 py-4 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/12 border border-white/15 text-[#aceba7] flex items-center justify-center shrink-0">
              <Key weight="bold" className="text-xl" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-[15.5px] text-white tracking-[-0.015em] leading-snug">Access Your Screening Reports</h3>
              <p className="text-[12px] text-[#cfe5e2]/85 font-medium mt-0.5">Walk-in access code or registered patient account</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsRecoveryModalOpen(false)}
            aria-label="Close modal"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors text-white/85 hover:text-white fluid-pressable cursor-pointer shrink-0"
          >
            <X weight="bold" className="text-base" />
          </button>
        </div>

        <FluidTabs
          layoutId="patient-recovery-tabs"
          tone="mint-dark"
          size="sm"
          fullWidth
          className="w-full"
          ariaLabel="Report recovery mode"
          activeId={recoveryTab}
          onChange={(nextTab) => { setRecoveryTab(nextTab); setRecoveryError('') }}
          tabs={[
            { id: 'code', label: 'Walk-In Code', icon: Key },
            { id: 'account', label: 'Patient Account', icon: SignIn }
          ]}
        />
      </div>

      <div className="p-6 overflow-y-auto space-y-4 bg-gradient-to-b from-[#f8fcfb] via-[#fbfefd] to-white">
        {recoveryError && (
          <div className="p-3.5 rounded-2xl bg-rose-50/95 border border-rose-200 text-rose-800 text-xs font-semibold">
            {recoveryError}
          </div>
        )}
        {recoveryInfo && (
          <div className="p-3.5 rounded-2xl bg-emerald-50/95 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            {recoveryInfo}
          </div>
        )}

        {recoveryTab === 'code' ? (
          <form onSubmit={handleLookupWalkinReport} className="space-y-3.5">
            <p className="text-xs text-slate-600 leading-relaxed">
              Enter the <strong className="text-[#0f3d44]">Report Number</strong> and <strong className="text-[#0f3d44]">6-character Access Code</strong> shown after your screening to view doctor updates and download your PDF.
            </p>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Report Number</label>
              <input
                type="text"
                required
                value={lookupReportNo}
                onChange={(e) => setLookupReportNo(e.target.value)}
                placeholder="H6-20261128-AB12CD"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-mono font-bold text-slate-800 uppercase transition-all"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Access Code</label>
              <input
                type="text"
                required
                value={lookupCodeInput}
                onChange={(e) => setLookupCodeInput(e.target.value)}
                placeholder="XXX-XXX"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-mono font-bold text-slate-800 uppercase tracking-widest transition-all"
              />
            </div>
            <button
              type="submit"
              disabled={recoveryBusy}
              className="w-full py-3 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white text-xs font-bold shadow-[0_12px_28px_-10px_rgba(18,70,78,0.5),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable transition-all disabled:opacity-50 cursor-pointer"
            >
              {recoveryBusy ? 'Looking up report...' : 'Recover My Screening Report'}
            </button>
          </form>
        ) : webAccountUser ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs bg-[#edf7f6]/90 border border-[#12464e]/15 p-3.5 rounded-2xl gap-2">
              <span className="font-bold text-[#0f3d44] truncate">Signed in as {webAccountUser.email}</span>
              <button type="button" onClick={handleWebAccountSignOut} className="text-rose-600 hover:text-rose-700 font-bold cursor-pointer fluid-pressable shrink-0">
                Sign Out
              </button>
            </div>
            {accountReports.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">No screening reports on file yet.</p>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                {accountReports.map((rep) => (
                  <button
                    key={rep.reportNumber || rep.assessmentId}
                    type="button"
                    disabled={loadingReportDetail}
                    onClick={() => openAccountReportDetail(rep)}
                    className="spotlight-card w-full text-left p-3.5 rounded-2xl bg-white border border-[#12464e]/12 hover:border-[#12464e]/40 hover:shadow-[0_10px_24px_-14px_rgba(18,70,78,0.24)] disabled:opacity-60 transition-all cursor-pointer flex items-center justify-between gap-2 fluid-pressable"
                  >
                    <div className="relative z-10 min-w-0">
                      <div className="text-xs font-mono font-bold text-[#0f3d44] fluid-metric">{rep.reportNumber}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 fluid-metric">
                        {rep.generatedAt ? new Date(rep.generatedAt).toLocaleDateString() : ''} · {rep.riskLevel || rep.triageLevel}
                      </div>
                    </div>
                    <span className="relative z-10 text-[11px] font-bold text-[#12464e] shrink-0">{loadingReportDetail ? 'Loading…' : 'Open →'}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            <FluidTabs
              layoutId="patient-account-subtabs"
              tone="teal"
              size="sm"
              fullWidth
              className="w-full"
              ariaLabel="Account authentication action"
              activeId={accountAuthMode}
              onChange={(nextMode) => {
                setAccountAuthMode(nextMode)
                if (nextMode === 'reset') setResetStep('request')
                setRecoveryError('')
                setRecoveryInfo('')
              }}
              tabs={[
                { id: 'signin', label: 'Sign In' },
                { id: 'signup', label: 'Create Account' },
                { id: 'reset', label: 'Reset' }
              ]}
            />

            {accountAuthMode === 'signin' && (
              <form onSubmit={handleWebPatientSignIn} className="space-y-3">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Sign in with your Heal6 patient email and password to view all saved foot screenings, doctor prescriptions, and appointments.
                </p>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Email Address</label>
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="patient@example.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-semibold text-slate-800 transition-all"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">Password</label>
                    <button
                      type="button"
                      onClick={() => { setResetEmail(loginEmail.trim()); setResetStep('request'); setAccountAuthMode('reset'); setRecoveryError(''); setRecoveryInfo('') }}
                      className="text-[11px] font-bold text-[#12464e] hover:underline cursor-pointer"
                    >
                      Forgot Password?
                    </button>
                  </div>
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-semibold text-slate-800 transition-all"
                  />
                </div>
                <button
                  type="submit"
                  disabled={recoveryBusy}
                  className="w-full py-3 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white text-xs font-bold shadow-[0_12px_28px_-10px_rgba(18,70,78,0.5),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable transition-all disabled:opacity-50 cursor-pointer"
                >
                  {recoveryBusy ? 'Signing in...' : 'Sign In & Load Reports'}
                </button>
              </form>
            )}

            {accountAuthMode === 'signup' && (
              <form onSubmit={handleWebPatientSignUp} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={signupName}
                    onChange={(e) => setSignupName(e.target.value)}
                    placeholder="Your full name"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-semibold text-slate-800 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    placeholder="patient@example.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-semibold text-slate-800 transition-all"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">Password</label>
                    <input
                      type="password"
                      required
                      value={signupPassword}
                      onChange={(e) => setSignupPassword(e.target.value)}
                      placeholder="Min 8 chars"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-semibold text-slate-800 transition-all"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">Confirm</label>
                    <input
                      type="password"
                      required
                      value={signupConfirm}
                      onChange={(e) => setSignupConfirm(e.target.value)}
                      placeholder="Repeat"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-semibold text-slate-800 transition-all"
                    />
                  </div>
                </div>
                <label className="flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={signupConsent}
                    onChange={(e) => setSignupConsent(e.target.checked)}
                    className="mt-0.5 rounded accent-[#12464e]"
                  />
                  <span>I consent to Heal6 clinical screening terms and secure medical data storage.</span>
                </label>
                <button
                  type="submit"
                  disabled={recoveryBusy}
                  className="w-full py-3 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white text-xs font-bold shadow-[0_12px_28px_-10px_rgba(18,70,78,0.5),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable transition-all disabled:opacity-50 cursor-pointer"
                >
                  {recoveryBusy ? 'Creating Account...' : 'Create Patient Account'}
                </button>
              </form>
            )}

            {accountAuthMode === 'reset' && (
              <form onSubmit={resetStep === 'request' ? handleWebRequestPasswordReset : handleWebConfirmPasswordReset} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">Registered Email</label>
                  <input
                    type="email"
                    required
                    disabled={resetStep === 'confirm'}
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="patient@example.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-semibold text-slate-800 transition-all disabled:opacity-65"
                  />
                </div>
                {resetStep === 'confirm' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">6-Digit Reset Code</label>
                      <input
                        type="text"
                        required
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        placeholder="Enter 6-digit code"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-mono font-bold tracking-widest text-slate-800 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">New Password (Min 8 chars)</label>
                      <input
                        type="password"
                        required
                        value={resetNewPass}
                        onChange={(e) => setResetNewPass(e.target.value)}
                        placeholder="New password"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 focus:bg-white focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 outline-none text-xs font-semibold text-slate-800 transition-all"
                      />
                    </div>
                  </>
                )}
                <button
                  type="submit"
                  disabled={recoveryBusy}
                  className="w-full py-3 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white text-xs font-bold shadow-[0_12px_28px_-10px_rgba(18,70,78,0.5),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable transition-all disabled:opacity-50 cursor-pointer"
                >
                  {recoveryBusy ? 'Submitting...' : (resetStep === 'request' ? 'Send Reset Code' : 'Update Password')}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </FluidModal>
  )

  // ==========================================
  // PUBLIC LEGAL & DATA DELETION ROUTES (/privacy, /terms, /disclaimer, /account-deletion)
  // ==========================================
  if (legalPath) {
    return (
      <>
        <CustomCursor />
        <LegalPagesView
          pathname={legalPath}
          onNavigate={openLegalPage}
          onBack={closeLegalPage}
          onDataDeleted={handleLegalDataDeleted}
        />
      </>
    )
  }

  // ==========================================
  // VIEW 1: UNIFIED INTAKE DASHBOARD
  // ==========================================
  if (appState === 'intake') {
    return (
      <div className="min-h-screen fluid-canvas relative overflow-x-hidden flex flex-col items-center py-10 sm:py-12 px-4 sm:px-6 lg:px-8 font-sans">
        <CustomCursor />
        <div className="ambient-light-ray" aria-hidden="true" />
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={FLUID_SPRING}
          className="relative z-10 max-w-4xl w-full glass-panel-luxury spotlight-card rounded-[28px] overflow-hidden"
        >

          {/* HEADER */}
          <div className="relative z-10 bg-gradient-to-b from-[#edf7f6]/90 via-white/80 to-white/70 backdrop-blur-xl px-6 sm:px-10 py-6 sm:py-8 border-b border-[#12464e]/[0.08] flex flex-wrap justify-between items-center gap-4">
            <div className="flex items-center gap-4">
              <img src="/Heal6_LOGO.jpeg" alt="Heal6 Logo" className="h-14 object-contain" />
              <div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0f3d44] tracking-[-0.025em]">Clinical Intake Portal</h2>
                <p className="text-slate-500 text-xs sm:text-sm mt-0.5 font-medium">Heal6 Diabetic Foot Screening &amp; Physician Review</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {webAccountUser ? (
                <div className="flex items-center gap-2.5 bg-[#edf7f6]/90 border border-[#12464e]/15 px-3.5 py-2 rounded-full text-xs shadow-[0_2px_10px_-4px_rgba(18,70,78,0.16)]">
                  <span className="font-bold text-[#0f3d44]">{webAccountUser.name || webAccountUser.email}</span>
                  <button
                    type="button"
                    onClick={handleOpenMyReports}
                    className="text-[#12464e] underline font-bold cursor-pointer fluid-pressable"
                  >
                    My Reports
                  </button>
                  <button
                    type="button"
                    onClick={handleWebAccountSignOut}
                    className="text-rose-600 hover:text-rose-700 font-bold cursor-pointer ml-1 fluid-pressable"
                  >
                    Sign Out
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryTab('code')
                    setRecoveryError('')
                    setIsRecoveryModalOpen(true)
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white text-xs font-bold shadow-[0_10px_24px_-10px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] transition-all cursor-pointer"
                >
                  <Key weight="bold" className="text-[#aceba7] text-sm" />
                  <span>Recover Report / Sign In</span>
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="relative z-10 p-6 sm:p-10">
            {/* Inline Validation / Sync Notification Banner */}
            {inlineNotice && (
              <div className={`mb-5 p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 ${
                inlineNotice.type === 'error'
                  ? 'bg-rose-50 border-rose-300 text-rose-800'
                  : inlineNotice.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-sky-50 border-sky-300 text-sky-900'
              }`}>
                <span>{inlineNotice.text}</span>
                <button type="button" onClick={() => setInlineNotice(null)} className="p-1 cursor-pointer fluid-pressable">
                  <X weight="bold" />
                </button>
              </div>
            )}

            {/* Cloud Retry vs Offline Edge Choice Banner (prevents forced 143MB download on transient 4G glitches) */}
            {cloudUploadError && (
              <div className="mb-6 p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-950 text-xs space-y-3">
                <div>
                  <strong className="font-extrabold block text-sm text-rose-900">Cloud Upload Interrupted</strong>
                  <p className="mt-1 leading-relaxed">{cloudUploadError}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleSubmit()}
                    className="px-4 py-2 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white font-bold cursor-pointer fluid-pressable"
                  >
                    Retry Cloud Upload
                  </button>
                  <button
                    type="button"
                    onClick={runOfflineEdgeScreening}
                    className="px-4 py-2 rounded-full bg-white border border-rose-300 hover:bg-rose-100 text-rose-800 font-bold cursor-pointer fluid-pressable"
                  >
                    Run Offline Preliminary Screening Instead
                  </button>
                </div>
              </div>
            )}
            {/* CLINICAL SCREENING DISCLAIMER BANNER */}
            <div className="mb-6 p-4 rounded-2xl bg-amber-50/90 border border-amber-200/90 text-amber-950 text-xs leading-relaxed">
              <strong className="font-extrabold uppercase tracking-wider text-amber-900 block mb-1">
                Screening Aid Only — Not a Medical Diagnosis
              </strong>
              Heal6 provides automated visual triage support to help prioritize clinical review. It cannot diagnose infections,
              replace an in-person foot examination, or prescribe medications. If you have fever, chills, spreading redness,
              or sudden severe pain, seek emergency medical care immediately.
            </div>

            {/* Quiet Offline / Pending Sync Notice — only shown if offline or scans are queued */}
            {(!isOnline || pendingSyncCount > 0) && (
              <div className="bg-amber-50/90 border border-amber-200/90 rounded-2xl p-4 mb-6 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-amber-950">
                  <strong className="font-bold block">
                    {!isOnline ? 'You appear to be offline' : `${pendingSyncCount} screening(s) waiting to sync to your clinic`}
                  </strong>
                  <span className="text-[11px] text-amber-800">
                    {!isOnline
                      ? 'You can still capture a preliminary screening now; it will transmit to your doctor once connectivity returns.'
                      : 'Tap Sync Now to transmit saved screenings to your doctor.'}
                  </span>
                </div>
                {pendingSyncCount > 0 && isOnline && (
                  <button
                    type="button"
                    onClick={handleManualSync}
                    disabled={isSyncing}
                    className="px-4 py-2 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 fluid-pressable"
                  >
                    <CloudArrowUp weight="bold" />
                    <span>{isSyncing ? 'Syncing...' : `Sync Now (${pendingSyncCount})`}</span>
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">

              {/* COLUMN 1: PATIENT DEMOGRAPHICS */}
              <div className="space-y-6">
                <h3 className="text-xs font-extrabold text-[#12464e] uppercase tracking-[0.14em] mb-4">1. Patient Profile</h3>

                <div className="space-y-5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Full Legal Name</label>
                    <input type="text" name="name" required value={formData.name} onChange={handleInputChange} className="w-full px-4 py-3.5 bg-white/90 border border-slate-200/90 rounded-xl focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 focus:bg-white transition-all outline-none font-medium text-slate-800" placeholder="e.g. Arjun Sharma" />
                  </div>

                  <div className="grid grid-cols-2 gap-5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Age</label>
                      <input type="number" name="age" min="1" max="120" required value={formData.age} onChange={handleInputChange} className="w-full px-4 py-3.5 bg-white/90 border border-slate-200/90 rounded-xl focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 focus:bg-white transition-all outline-none font-medium text-slate-800 fluid-metric [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" placeholder="Years" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Gender</label>
                      <ClinicalSelect
                        size="md"
                        value={formData.gender}
                        onChange={(val) => handleInputChange({ target: { name: 'gender', value: val } })}
                        options={['Male', 'Female', 'Other']}
                        ariaLabel="Gender"
                        buttonClassName="px-4 py-3.5 bg-white/90 border-slate-200/90 rounded-xl font-medium text-slate-800 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Diabetes History</label>
                      <ClinicalSelect
                        size="md"
                        value={formData.diabetesType}
                        onChange={(val) => handleInputChange({ target: { name: 'diabetesType', value: val } })}
                        options={[
                          'Type 2 Diabetes',
                          'Type 1 Diabetes',
                          'Gestational Diabetes',
                          'Prediabetes',
                          'None / Not Sure'
                        ]}
                        ariaLabel="Diabetes History"
                        buttonClassName="px-4 py-3.5 bg-white/90 border-slate-200/90 rounded-xl font-medium text-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Latest HbA1c (%)</label>
                      <input
                        type="text"
                        name="hba1c"
                        maxLength={20}
                        value={formData.hba1c || ''}
                        onChange={handleInputChange}
                        className="w-full px-4 py-3.5 bg-white/90 border border-slate-200/90 rounded-xl focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 focus:bg-white transition-all outline-none font-medium text-slate-800 fluid-metric"
                        placeholder="e.g. 7.4% (Optional)"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* COLUMN 2: CLINICAL CAPTURE & AUTO-CENTER SCANNER */}
              <div className="space-y-6">
                <h3 className="text-xs font-extrabold text-[#12464e] uppercase tracking-[0.14em] mb-4">2. Clinical Diagnostics</h3>

                <div>
                  <div
                    onDragOver={handleImageDragOver}
                    onDragLeave={handleImageDragLeave}
                    onDrop={handleImageDrop}
                    className={`spotlight-card relative border-2 border-dashed rounded-2xl overflow-hidden group transition-all min-h-[170px] flex items-center justify-center ${
                      isDragOver
                        ? 'border-[#12464e] bg-[#edf7f6]/90 ring-2 ring-[#aceba7]/60'
                        : 'border-[#12464e]/25 bg-white/80 hover:border-[#12464e]/55 hover:bg-[#edf7f6]/40'
                    }`}
                  >
                    {imagePreview ? (
                      <div className="relative z-10 w-full h-full min-h-[170px] p-2 flex flex-col items-center justify-center">
                        <img src={imagePreview} alt="Ulcer preview" className="w-full max-h-52 object-contain rounded-xl shadow-xs" />
                        <div className="absolute top-3 right-3 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setIsScannerOpen(true)}
                            className="bg-[#12464e]/95 backdrop-blur-md text-[#aceba7] hover:bg-[#0f3d44] text-xs font-bold px-3 py-1.5 rounded-full shadow-sm border border-[#aceba7]/35 fluid-pressable transition-all cursor-pointer flex items-center gap-1.5"
                          >
                            <Crop weight="bold" />
                            <span>Frame & Auto-Center</span>
                          </button>
                          <label className="bg-white/95 backdrop-blur-md text-slate-700 hover:text-[#12464e] hover:bg-white text-xs font-bold px-3 py-1.5 rounded-full shadow-sm border border-slate-200 fluid-pressable transition-all cursor-pointer flex items-center gap-1.5">
                            <span>Change</span>
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleImageUpload}
                              className="sr-only"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={handleRemovePhoto}
                            className="bg-white/95 backdrop-blur-md text-rose-600 hover:text-rose-700 hover:bg-white text-xs font-bold px-2.5 py-1.5 rounded-full shadow-sm border border-slate-200 fluid-pressable transition-all cursor-pointer flex items-center gap-1"
                          >
                            <span>✕</span>
                          </button>
                        </div>
                        <div className="absolute bottom-3 left-3 bg-[#0f3d44]/90 backdrop-blur-md text-[#aceba7] text-[11px] font-bold px-3 py-1 rounded-full border border-[#aceba7]/35 flex items-center gap-1.5 shadow-sm">
                          <span className="w-2 h-2 rounded-full bg-[#aceba7] animate-pulse"></span>
                          <span>Clinical Photo Attached</span>
                        </div>
                      </div>
                    ) : (
                      <label className="relative z-10 w-full h-full min-h-[170px] flex flex-col items-center justify-center p-6 text-center cursor-pointer">
                        <div className="w-14 h-14 bg-[#edf7f6] rounded-2xl shadow-sm border border-[#12464e]/15 flex items-center justify-center mx-auto mb-3 text-[#12464e] group-hover:bg-[#12464e] group-hover:text-[#aceba7] transition-all">
                          <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                            <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                          </svg>
                        </div>
                        <div className="text-sm text-[#0f3d44] font-bold group-hover:text-[#12464e] transition-colors">
                          Upload Clinical Foot / Wound Photo
                        </div>
                        <div className="text-xs text-slate-500 mt-1 font-medium">
                          Click to select image or drag &amp; drop (JPG, PNG)
                        </div>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleImageUpload}
                          className="sr-only"
                        />
                      </label>
                    )}
                  </div>

                  {/* Live Camera & Native Rear-Camera Fallback */}
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setIsScannerOpen(true)}
                      className="w-full py-2.5 px-4 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_10px_22px_-10px_rgba(18,70,78,0.5),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px]"
                    >
                      <Camera weight="bold" className="text-base text-[#aceba7]" />
                      <span>{imagePreview ? 'Adjust Target Frame & Auto-Center' : 'Open Live Camera Scanner'}</span>
                    </button>
                    <label className="w-full py-2.5 px-4 rounded-full bg-white/95 hover:bg-white text-[#0f3d44] border border-slate-200/90 hover:border-[#12464e]/35 font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_4px_12px_-6px_rgba(15,42,54,0.12)] fluid-pressable hover:-translate-y-[1px]">
                      <Camera weight="bold" className="text-base text-[#12464e]" />
                      <span>Use Phone Camera (Native)</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handleImageUpload}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  {/* Printable 25mm ArUco Spatial Calibration Marker Guide (Optional) */}
                  <div className="spotlight-card mt-3 p-3.5 rounded-2xl bg-[#edf7f6]/75 border border-[#12464e]/15 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                    <div className="relative z-10 min-w-0 flex-1">
                      <p className="font-bold text-[#0f3d44]">Optional: 25mm ArUco Scale Marker</p>
                      <p className="text-[11px] text-slate-600 leading-snug mt-0.5">
                        Place a printed 25mm marker flat beside your foot for calibrated cm² area. No printer? You can still submit an uncalibrated photo.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const w = window.open('', '_blank')
                        if (!w) {
                          showNotice('info', 'Allow pop-ups to print the 25mm ArUco calibration sheet at 100% scale.')
                          return
                        }
                        // Verified OpenCV DICT_4X4_50 ID 0 6x6 bit matrix rendered as SVG rects (prints solid black even without background-graphics!)
                        const ARUCO_4X4_50_ID0 = [
                          [1, 1, 1, 1, 1, 1],
                          [1, 0, 1, 0, 0, 1],
                          [1, 1, 0, 1, 0, 1],
                          [1, 1, 1, 0, 0, 1],
                          [1, 1, 1, 0, 1, 1],
                          [1, 1, 1, 1, 1, 1],
                        ]
                        const rects = ARUCO_4X4_50_ID0.flatMap((row, r) =>
                          row.map((cell, c) =>
                            cell ? `<rect x="${c}" y="${r}" width="1" height="1" fill="#000000" />` : ''
                          )
                        ).join('')
                        w.document.open()
                        w.document.write(`<!doctype html><html><head><title>Heal6 25mm ArUco Marker</title><style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact} body{font-family:system-ui,sans-serif;padding:24px;color:#0f172a} .card{border:1px dashed #64748b;padding:18px;display:inline-flex;flex-direction:column;align-items:center;gap:10px;background:#fff} @media print{.no-print{display:none}}</style></head><body><h2>Heal6 25mm ArUco Calibration Marker (DICT_4X4_50 &middot; ID 0)</h2><p>Print at <strong>100% / Actual Size</strong> (do not &ldquo;Fit to Page&rdquo;) and confirm each side measures <strong>25 mm (2.5 cm)</strong> with a ruler before placing flat next to the foot.</p><div class="card"><svg width="25mm" height="25mm" viewBox="0 0 6 6" shape-rendering="crispEdges"><rect width="6" height="6" fill="#ffffff"/>${rects}</svg><small><strong>25mm &times; 25mm</strong> &middot; DICT_4X4_50 ID 0 &middot; Place flat next to foot</small></div><div class="no-print" style="margin-top:18px"><button id="heal6-print-aruco-btn" type="button" style="padding:10px 18px;background:#0d9488;color:#fff;border:0;border-radius:8px;font-weight:700;cursor:pointer">Print 25mm Marker (100% Scale)</button></div></body></html>`)
                        w.document.close()
                        const printBtn = w.document.getElementById('heal6-print-aruco-btn')
                        if (printBtn) {
                          printBtn.addEventListener('click', () => w.print())
                        }
                        try { w.opener = null } catch { }
                      }}
                      className="relative z-10 shrink-0 px-3.5 py-2 rounded-full bg-white hover:bg-[#12464e] hover:text-white text-[#12464e] border border-[#12464e]/25 font-bold text-[11px] cursor-pointer transition-all fluid-pressable"
                    >
                      Print 25mm Marker
                    </button>
                  </div>
                </div>

                {/* TOUCH CARDS FOR EXPERT TRIAGE */}
                <div className="grid grid-cols-1 gap-3">
                  <motion.div
                    whileTap={FLUID_TAP_SUBTLE}
                    transition={FLUID_SPRING}
                    onClick={() => handleCardToggle('isHindfoot')}
                    className={`spotlight-card p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-start gap-4 hover:-translate-y-[1px] ${formData.isHindfoot ? 'border-[#12464e]/55 bg-[#edf7f6]/90 shadow-[0_10px_22px_-14px_rgba(18,70,78,0.28)]' : 'border-slate-200/80 bg-white/90 hover:border-[#12464e]/30'}`}
                  >
                    <input type="checkbox" readOnly checked={formData.isHindfoot} className="relative z-10 mt-1 w-5 h-5 accent-[#12464e] rounded pointer-events-none" />
                    <div className="relative z-10">
                      <p className="text-sm font-bold text-[#0f3d44]">Heel/Midfoot Location</p>
                      <p className="text-xs text-slate-500 mt-0.5">Is the wound on the heel or middle arch of your foot? (Leave unchecked if on the toes or front ball of the foot)</p>
                    </div>
                  </motion.div>

                  <motion.div
                    whileTap={FLUID_TAP_SUBTLE}
                    transition={FLUID_SPRING}
                    onClick={() => handleCardToggle('hasIschemia')}
                    className={`spotlight-card p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-start gap-4 hover:-translate-y-[1px] ${formData.hasIschemia ? 'border-[#12464e]/55 bg-[#edf7f6]/90 shadow-[0_10px_22px_-14px_rgba(18,70,78,0.28)]' : 'border-slate-200/80 bg-white/90 hover:border-[#12464e]/30'}`}
                  >
                    <input type="checkbox" readOnly checked={formData.hasIschemia} className="relative z-10 mt-1 w-5 h-5 accent-[#12464e] rounded pointer-events-none" />
                    <div className="relative z-10">
                      <p className="text-sm font-bold text-[#0f3d44]">Foot Circulation Symptoms</p>
                      <p className="text-xs text-slate-500 mt-0.5">Do your feet often feel unusually cold, pale, or ache when walking?</p>
                    </div>
                  </motion.div>

                  <motion.div
                    whileTap={FLUID_TAP_SUBTLE}
                    transition={FLUID_SPRING}
                    onClick={() => handleCardToggle('hasNeuropathy')}
                    className={`spotlight-card p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-start gap-4 hover:-translate-y-[1px] ${formData.hasNeuropathy ? 'border-[#12464e]/55 bg-[#edf7f6]/90 shadow-[0_10px_22px_-14px_rgba(18,70,78,0.28)]' : 'border-slate-200/80 bg-white/90 hover:border-[#12464e]/30'}`}
                  >
                    <input type="checkbox" readOnly checked={formData.hasNeuropathy} className="relative z-10 mt-1 w-5 h-5 accent-[#12464e] rounded pointer-events-none" />
                    <div className="relative z-10">
                      <p className="text-sm font-bold text-[#0f3d44]">Reduced Feeling / Numbness</p>
                      <p className="text-xs text-slate-500 mt-0.5">Have you noticed numbness, tingling, or reduced feeling in your feet or toes?</p>
                    </div>
                  </motion.div>

                  <motion.div
                    whileTap={FLUID_TAP_SUBTLE}
                    transition={FLUID_SPRING}
                    onClick={() => handleCardToggle('hasInfection')}
                    className={`spotlight-card p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-start gap-4 hover:-translate-y-[1px] ${formData.hasInfection ? 'border-amber-500 bg-amber-50/90 shadow-[0_10px_22px_-14px_rgba(217,119,6,0.24)]' : 'border-slate-200/80 bg-white/90 hover:border-amber-300'}`}
                  >
                    <input type="checkbox" readOnly checked={Boolean(formData.hasInfection)} className="relative z-10 mt-1 w-5 h-5 accent-amber-600 rounded pointer-events-none" />
                    <div className="relative z-10">
                      <p className="text-sm font-bold text-[#0f3d44]">Signs of Infection (Redness, Warmth, Swelling, or Pus/Odor)</p>
                      <p className="text-xs text-slate-500 mt-0.5">Select if the foot is noticeably red, swollen, warm to touch, or draining pus.</p>
                    </div>
                  </motion.div>

                  <motion.div
                    whileTap={FLUID_TAP_SUBTLE}
                    transition={FLUID_SPRING}
                    onClick={() => handleCardToggle('isDeep')}
                    className={`spotlight-card p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-start gap-4 hover:-translate-y-[1px] ${formData.isDeep ? 'border-rose-500 bg-rose-50/90 shadow-[0_10px_22px_-14px_rgba(225,29,72,0.24)]' : 'border-slate-200/80 bg-white/90 hover:border-rose-300'}`}
                  >
                    <input type="checkbox" readOnly checked={formData.isDeep} className="relative z-10 mt-1 w-5 h-5 accent-rose-600 rounded pointer-events-none" />
                    <div className="relative z-10">
                      <p className="text-sm font-bold text-[#0f3d44]">Deep Tissue / Tendon Exposure</p>
                      <p className="text-xs text-slate-500 mt-0.5">Does the wound appear deep into muscle, tendon, or bone?</p>
                    </div>
                  </motion.div>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-6 border-t border-[#12464e]/[0.08] space-y-4">
              <label className="spotlight-card flex items-start gap-3 p-4 rounded-2xl bg-[#edf7f6]/75 border border-[#12464e]/15 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="relative z-10 mt-0.5 w-5 h-5 accent-[#12464e] rounded shrink-0"
                />
                <span className="relative z-10 text-xs text-slate-700 leading-relaxed font-medium">
                  <strong className="text-[#0f3d44]">Patient Consent &amp; Privacy Notice:</strong> I understand this tool is an AI visual screening aid (not a medical diagnosis) and consent to secure transmission of my foot photograph and clinical intake details to authorized Heal6 clinicians for review.
                </span>
              </label>

              <button
                type="submit"
                disabled={!consentAccepted}
                className="w-full bg-[#12464e] hover:bg-[#0e373e] disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed text-white font-bold py-4.5 rounded-full shadow-[0_16px_36px_-12px_rgba(18,70,78,0.48),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] transition-all text-[15.5px] tracking-wide flex justify-center items-center gap-3 cursor-pointer"
              >
                <ShieldCheck weight="fill" className={`w-6 h-6 ${consentAccepted ? 'text-[#aceba7]' : 'text-slate-500'}`} />
                {!isOnline ? 'RUN PRELIMINARY OFFLINE SCREENING' : 'SUBMIT FOOT SCREENING FOR REVIEW'}
              </button>

              <div className="pt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] font-semibold text-slate-500">
                <a href="/privacy" onClick={(e) => { e.preventDefault(); openLegalPage('/privacy') }} className="hover:text-[#12464e] underline-offset-2 hover:underline fluid-pressable">Privacy Policy</a>
                <span>•</span>
                <a href="/terms" onClick={(e) => { e.preventDefault(); openLegalPage('/terms') }} className="hover:text-[#12464e] underline-offset-2 hover:underline fluid-pressable">Terms of Use</a>
                <span>•</span>
                <a href="/disclaimer" onClick={(e) => { e.preventDefault(); openLegalPage('/disclaimer') }} className="hover:text-[#12464e] underline-offset-2 hover:underline fluid-pressable">Medical Disclaimer</a>
                <span>•</span>
                <a href="/account-deletion" onClick={(e) => { e.preventDefault(); openLegalPage('/account-deletion') }} className="text-rose-600 hover:text-rose-700 underline-offset-2 hover:underline fluid-pressable">Delete My Data</a>
              </div>
            </div>
          </form>
        </motion.div>

        {/* Live WebRTC Camera & Auto-Centering Wound Cropper Modal (always mounted for exit animation) */}
        <ScannerCropperModal
          isOpen={isScannerOpen}
          onClose={() => setIsScannerOpen(false)}
          initialImageSrc={originalImageSrc || imagePreview}
          initialFile={imageFile}
          onConfirmCrop={({ file, originalDataUrl, dataUrl, previewDataUrl, cropData: nextCropData }) => {
            setImageFile(file)
            setOriginalImageSrc(originalDataUrl || dataUrl)
            setCropData(nextCropData || null)
            setImagePreview(previewDataUrl || dataUrl)
          }}
        />

        {/* Recover Walk-In Report / Registered Patient Sign-In Modal */}
        {recoveryModal}
      </div>
    )
  }

  // ==========================================
  // VIEW 2: PROCESSING
  // ==========================================
  if (appState === 'analyzing') {
    return (
      <div className="min-h-screen fluid-canvas relative overflow-hidden flex flex-col items-center justify-center p-6 text-center">
        <CustomCursor />
        <div className="ambient-light-ray" aria-hidden="true" />
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={FLUID_SPRING}
          className="relative z-10 glass-panel-luxury spotlight-card rounded-[28px] p-10 max-w-md w-full flex flex-col items-center"
        >
          <div className="relative w-20 h-20 mb-6 flex items-center justify-center">
            <div className="absolute inset-0 rounded-full border-2 border-[#12464e]/15 border-t-[#12464e] animate-orbit-slow" />
            <div className="absolute inset-2.5 rounded-full border-2 border-[#aceba7]/35 border-b-[#aceba7] animate-orbit-reverse" />
            <div className="w-8 h-8 rounded-full bg-[#12464e] text-[#aceba7] flex items-center justify-center shadow-[0_6px_18px_-6px_rgba(18,70,78,0.55)]">
              <ShieldCheck weight="fill" className="text-lg" />
            </div>
          </div>
          <h2 className="text-xl font-extrabold text-[#0f3d44] tracking-[-0.02em]">Analyzing Your Foot Photo...</h2>
          <p className="mt-3 px-3.5 py-1.5 rounded-full bg-[#edf7f6] border border-[#12464e]/12 text-[#12464e] text-xs font-mono font-semibold max-w-sm">
            {analyzingStatus}
          </p>
          {isOnline && (
            <button
              type="button"
              onClick={() => {
                if (submitAbortRef.current) {
                  submitAbortRef.current.abort()
                } else {
                  setAppState('intake')
                }
              }}
              className="mt-6 px-5 py-2.5 rounded-full bg-white/95 hover:bg-white border border-slate-200/90 text-slate-700 hover:text-[#0f3d44] text-xs font-bold shadow-[0_4px_12px_-6px_rgba(15,42,54,0.14)] fluid-pressable transition-all cursor-pointer"
            >
              Cancel Upload
            </button>
          )}
        </motion.div>
      </div>
    )
  }

  // ==========================================
  // VIEW 3: DYNAMIC REPORT
  // ==========================================
  return (
    <div className="relative overflow-x-hidden min-h-screen">
      <CustomCursor />
      <div className="ambient-light-ray no-print" aria-hidden="true" />
      <TopActionBar
        onOpenReverify={() => setIsReverifyOpen(true)}
        onRefreshStatus={handleManualStatusRefresh}
        isRefreshing={isRefreshingStatus}
        onNewScan={() => setConfirmNewScanOpen(true)}
        isOfflineEdge={patientData.isOfflineEdge}
        pendingSyncCount={pendingSyncCount}
        onSyncNow={handleManualSync}
        onExportFhir={!aiReport?.queuedWithoutEdgeAi ? handleExportFhir : undefined}
        pdfUrl={aiReport?.pdfUrl || aiReport?.pdf_url}
        onDownloadPdf={handleDownloadOfficialPdf}
        webAccountUser={webAccountUser}
        onOpenMyReports={handleOpenMyReports}
        onOpenRecover={() => {
          setRecoveryTab('code')
          setRecoveryError('')
          setIsRecoveryModalOpen(true)
        }}
        onSignOut={handleWebAccountSignOut}
      />

      {inlineNotice && (
        <div className="relative z-10 max-w-5xl mx-auto px-4 pt-4 no-print">
          <div className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 ${
            inlineNotice.type === 'error'
              ? 'bg-rose-50 border-rose-300 text-rose-800'
              : inlineNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
              : 'bg-sky-50 border-sky-300 text-sky-900'
          }`}>
            <span>{inlineNotice.text}</span>
            <button type="button" onClick={() => setInlineNotice(null)} className="p-1 cursor-pointer fluid-pressable">
              <X weight="bold" />
            </button>
          </div>
        </div>
      )}

      {/* Save Your Walk-In Report Access Code Banner */}
      {patientData.lookupCode && !patientData.isOfflineEdge && (
        <div className="relative z-10 max-w-5xl mx-auto px-4 pt-4 no-print">
          <div className="spotlight-card p-4 rounded-[24px] bg-[#edf7f6]/90 backdrop-blur-xl border border-[#12464e]/18 shadow-[0_12px_28px_-16px_rgba(18,70,78,0.24)] flex flex-wrap items-center justify-between gap-3">
            <div className="relative z-10 flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#12464e] text-[#aceba7] flex items-center justify-center shrink-0 shadow-[0_6px_14px_-6px_rgba(18,70,78,0.5)]">
                <Key weight="bold" className="text-lg" />
              </div>
              <div className="text-xs text-[#0f3d44]">
                <strong className="font-extrabold block text-sm">Save Your Report Recovery Code</strong>
                <span className="text-slate-600">
                  Use Report <strong className="font-mono text-[#0f3d44] fluid-metric">{patientData.reportId}</strong> and Access Code{' '}
                  <strong className="font-mono bg-white px-2 py-0.5 rounded-lg border border-[#12464e]/25 text-[#12464e] tracking-widest fluid-metric">{patientData.lookupCode}</strong>{' '}
                  anytime to check doctor review updates or re-download your PDF.
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const txt = `Heal6 Report: ${patientData.reportId} | Access Code: ${patientData.lookupCode}`
                navigator.clipboard?.writeText(txt).catch(() => {})
                setCopiedCode(true)
                setTimeout(() => setCopiedCode(false), 2500)
              }}
              className="relative z-10 px-4 py-2.5 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 fluid-pressable shadow-[0_8px_18px_-8px_rgba(18,70,78,0.45)] transition-all"
            >
              {copiedCode ? <Check weight="bold" className="text-[#aceba7]" /> : <Copy weight="bold" className="text-[#aceba7]" />}
              <span>{copiedCode ? 'Copied!' : 'Copy Details'}</span>
            </button>
          </div>
        </div>
      )}

      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={FLUID_SPRING}
        className="report-paper relative z-10 mx-3 md:mx-6 xl:mx-auto"
      >
        <div className="top-accent" style={{ backgroundColor: patientData.triageColor }}></div>

        <PatientHeader data={patientData} />

        {/* Live Vascular / Specialist Directives Banner from Attending Physician */}
        {vascularReferrals.length > 0 && (
          <div className="px-4 sm:px-8 md:px-10 pb-6">
            {vascularReferrals.slice(0, 2).map((ref) => {
              const isStat = String(ref.priority || '').toLowerCase() === 'stat'
              return (
                <div
                  key={ref.referralCode || ref.id}
                  className={`spotlight-card p-4.5 rounded-[24px] border flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-3 shadow-[0_12px_28px_-16px_rgba(15,42,54,0.2)] ${
                    isStat ? 'bg-rose-50/95 border-rose-300 text-rose-950' : 'bg-amber-50/95 border-amber-300 text-amber-950'
                  }`}
                >
                  <div className="relative z-10 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <MetricBadge tone={isStat ? 'critical' : 'moderate'} dot pulse={isStat}>
                        Specialist Directive · {String(ref.priority || 'EXPEDITED').toUpperCase()}
                      </MetricBadge>
                      <span className="text-[11px] font-mono font-bold opacity-75 fluid-metric">{ref.referralCode}</span>
                    </div>
                    <p className="text-sm font-extrabold">{ref.departmentLabel}</p>
                    <p className="text-xs opacity-80">
                      Ordered by {ref.physicianName || 'Attending Physician'} · {ref.createdAt ? new Date(ref.createdAt).toLocaleString() : ''}
                    </p>
                    {ref.clinicalNotes && <p className="text-xs leading-relaxed pt-1">{ref.clinicalNotes}</p>}
                  </div>
                  <button
                    onClick={() => setIsScheduleOpen(true)}
                    className={`relative z-10 shrink-0 px-4 py-2.5 rounded-full text-xs font-extrabold text-white shadow cursor-pointer fluid-pressable transition-all ${
                      isStat ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
                    }`}
                  >
                    Request Priority Consultation
                  </button>
                </div>
              )
            })}
          </div>
        )}

        <div className="px-4 sm:px-8 md:px-10 grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-10 pb-8 sm:pb-10">
          <div className="col-span-1 md:col-span-7 space-y-6 sm:space-y-8">
            <DiagnosticVisuals
              data={patientData}
              onOpenToolkit={() => setIsToolkitOpen(true)}
            />
          </div>

          <div className="col-span-1 md:col-span-5 space-y-6">
            <EmergencyAlert
              onOpenSchedule={() => setIsScheduleOpen(true)}
              onOpenRx={() => setIsRxOpen(true)}
              onOpenCare={() => setIsCareOpen(true)}
              onOpenAppt={() => setIsAppointmentOpen(true)}
              data={patientData}
              recommendation={aiReport?.clinicalProtocol?.recommendation || aiReport?.clinical_protocol?.recommendation}
              hasActiveConsult={appointmentsList.some((a) => String(a.status || '').toUpperCase() !== 'CANCELLED')}
            />
          </div>
        </div>

        <div className="px-4 sm:px-8 md:px-10 pb-8 sm:pb-10">
          <HealingTracker
            currentArea={patientData.currentArea}
            healingEstimateText={patientData.healingEstimate}
            status={patientData.currentPhase}
            queuedWithoutEdgeAi={patientData.queuedWithoutEdgeAi}
          />
        </div>

        <ReportFooter data={patientData} onOpenLegal={openLegalPage} />
      </motion.div>

      <ScheduleModal
        isOpen={isScheduleOpen}
        onClose={() => setIsScheduleOpen(false)}
        onConfirm={(newAppt) => {
          setConfirmedAppointment(newAppt)
          setAppointmentsList(prev => [newAppt, ...prev.filter(a => a.id !== newAppt.id)])
          setIsScheduleOpen(false)
          setIsAppointmentOpen(true)
        }}
        data={patientData}
      />
      <RxModal isOpen={isRxOpen} onClose={() => setIsRxOpen(false)} data={patientData} />
      <CareModal isOpen={isCareOpen} onClose={() => setIsCareOpen(false)} data={patientData} />
      <AppointmentModal
        isOpen={isAppointmentOpen}
        onClose={() => setIsAppointmentOpen(false)}
        data={patientData}
        appointment={confirmedAppointment}
        appointments={appointmentsList}
        onCancelAppointment={handleCancelPatientAppointment}
        onRescheduleAppointment={handleReschedulePatientAppointment}
      />
      <ReverifyModal
        isOpen={isReverifyOpen}
        onClose={() => setIsReverifyOpen(false)}
        onSubmitted={() => {
          setAiReport(prev => (
            prev
              ? {
                  ...prev,
                  verifiedByDoctor: false,
                  reverificationRequested: true,
                  reviewStatus: 'Pending Re-Verification',
                  followUpDate: null,
                  precautions: [],
                  clinicalProtocol: {
                    ...(prev.clinicalProtocol || {}),
                    doctorFeedback: 'Re-verification requested — awaiting updated physician review.',
                    medications: [],
                  },
                  clinical_protocol: {
                    ...(prev.clinical_protocol || {}),
                    doctor_feedback: 'Re-verification requested — awaiting updated physician review.',
                    medications: [],
                  },
                }
              : prev
          ))
        }}
        patientId={patientData.id}
        reportNumber={patientData.reportId}
      />
      <ToolkitModal isOpen={isToolkitOpen} onClose={() => setIsToolkitOpen(false)} data={patientData} />
      {recoveryModal}

      {/* Confirmation before wiping active screening report */}
      <FluidModal
        isOpen={Boolean(confirmNewScanOpen)}
        onClose={() => setConfirmNewScanOpen(false)}
        maxWidthClass="max-w-md"
        ariaLabel="Start a New Foot Screening"
        backdropClassName="no-print"
        panelClassName="rounded-[28px] bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900"
      >
        {/* Deep Teal Signature Header (matched to Doctor Portal screenshots) */}
        <div className="bg-[#12464e] px-6 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-white/12 border border-white/15 text-[#aceba7] flex items-center justify-center shrink-0">
              <ShieldCheck weight="fill" className="text-lg" />
            </div>
            <h3 className="text-[15.5px] font-extrabold text-white tracking-[-0.015em]">Start a New Foot Screening?</h3>
          </div>
          <button
            type="button"
            onClick={() => setConfirmNewScanOpen(false)}
            aria-label="Close modal"
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/85 hover:text-white fluid-pressable cursor-pointer shrink-0"
          >
            <X weight="bold" className="text-sm" />
          </button>
        </div>

        <div className="p-6 space-y-5 bg-gradient-to-b from-[#f8fcfb] via-[#fbfefd] to-white">
          <p className="text-xs text-slate-600 leading-relaxed">
            Returning to the Intake Portal will close this report view.
            {patientData.lookupCode ? (
              <>
                {' '}Make sure you saved Report <strong className="font-mono text-[#0f3d44] fluid-metric">{patientData.reportId}</strong> and Access Code{' '}
                <strong className="font-mono text-[#12464e] fluid-metric">{patientData.lookupCode}</strong> so you can reopen it later.
              </>
            ) : null}
          </p>
          <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setConfirmNewScanOpen(false)}
              className="px-4 py-2.5 rounded-full bg-white hover:bg-slate-50 border border-slate-200/90 text-slate-700 text-xs font-bold fluid-pressable transition-all cursor-pointer"
            >
              Stay on Report
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmNewScanOpen(false)
                clearActiveWebReportState()
                sessionStorage.removeItem('heal6_web_patient_id')
                if (!webAccountUser) {
                  setPatientSessionToken(null)
                }
                setAiReport(null)
                setVascularReferrals([])
                setAppointmentsList([])
                setConfirmedAppointment(null)
                setReportMetadata({ id: '', date: '' })
                setFormData({
                  name: "",
                  age: "",
                  gender: "Male",
                  diabetesType: "Type 2 Diabetes",
                  hba1c: "",
                  isHindfoot: false,
                  hasIschemia: false,
                  hasNeuropathy: false,
                  hasInfection: false,
                  isDeep: false,
                })
                if (webAccountUser) {
                  prefilledAccountRef.current = null
                }
                setConsentAccepted(false)
                setAppState('intake')
                setImageFile(null)
                setOriginalImageSrc(null)
                setCropData(null)
                setImagePreview(null)
              }}
              className="px-5 py-2.5 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white text-xs font-bold shadow-[0_10px_22px_-10px_rgba(18,70,78,0.5)] fluid-pressable transition-all cursor-pointer"
            >
              Start New Screening
            </button>
          </div>
        </div>
      </FluidModal>
    </div>
  )
}