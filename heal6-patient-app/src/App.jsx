import React, { useState, useEffect, useRef } from 'react'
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
import { CloudArrowUp, Camera, Crop } from '@phosphor-icons/react'

import {
  submitPatientDiagnostic,
  fetchPatientDoctorReview,
  fetchPatientReferrals,
  fetchFreshPdfLink,
  fetchPatientAppointments,
  cancelPatientAppointment,
  setPatientSessionToken
} from "./services/api"
import { runEdgeInference } from "./services/edgeInference"
import {
  saveOfflineAssessment,
  getPendingSyncCount,
  syncPendingAssessmentsToCloud,
  registerAutoSync
} from "./services/offlineStorage"

export default function App() {
  // --- CORE ROUTING STATE ---
  const [appState, setAppState] = useState('intake')
  const [aiReport, setAiReport] = useState(null)

  // --- NETWORK & OFFLINE SYNC STATE (automatic fallback; zero developer toggles exposed to patients) ---
  const [isOnline, setIsOnline] = useState(navigator.onLine)
  const [pendingSyncCount, setPendingSyncCount] = useState(0)
  const [isSyncing, setIsSyncing] = useState(false)
  const [analyzingStatus, setAnalyzingStatus] = useState("Running Deep Inference...")

  // --- UNIFIED FORM DATA ---
  const [formData, setFormData] = useState({
    name: "",
    age: "",
    gender: "Male",
    diabetesType: "Type 2 Diabetes",
    isHindfoot: false,
    hasIschemia: false,
    hasNeuropathy: false,
    isDeep: false
  })

  const [imageFile, setImageFile] = useState(null)
  const [imagePreview, setImagePreview] = useState(null)
  const [isDragOver, setIsDragOver] = useState(false)
  const [consentAccepted, setConsentAccepted] = useState(false)
  const [reportMetadata, setReportMetadata] = useState({ id: '', date: '' })

  // --- MODAL STATES ---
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
    getPendingSyncCount().then(setPendingSyncCount).catch(console.warn)

    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    const unregisterAutoSync = registerAutoSync(submitPatientDiagnostic, (syncRes) => {
      promoteSyncedCloudReport(syncRes)
      getPendingSyncCount().then(setPendingSyncCount)
    })

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      unregisterAutoSync()
    }
  }, [])

  const handleManualSync = async () => {
    if (!isOnline) {
      alert("Cannot sync: device is currently offline.")
      return
    }
    setIsSyncing(true)
    try {
      const res = await syncPendingAssessmentsToCloud(submitPatientDiagnostic)
      promoteSyncedCloudReport(res)
      const remaining = await getPendingSyncCount()
      setPendingSyncCount(remaining)
      alert(`Cloud Synchronization Complete: ${res.synced} of ${res.count} records synced.`)
    } catch (err) {
      alert(`Sync failed: ${err.message}`)
    } finally {
      setIsSyncing(false)
    }
  }

  const handleDownloadOfficialPdf = async () => {
    if (patientData.isOfflineEdge) {
      window.print()
      return
    }
    const repNum = aiReport?.reportNumber || aiReport?.report_number
    if (repNum) {
      const freshUrl = await fetchFreshPdfLink(repNum).catch(() => null)
      if (freshUrl) {
        window.open(freshUrl, '_blank', 'noopener,noreferrer')
        return
      }
    }
    const fallbackSigned = aiReport?.pdfUrl || aiReport?.pdf_url
    if (fallbackSigned && fallbackSigned.includes('token=')) {
      window.open(fallbackSigned, '_blank', 'noopener,noreferrer')
      return
    }
    window.print()
  }

  const handleCancelPatientAppointment = async (rawId) => {
    await cancelPatientAppointment(rawId)
    setAppointmentsList(prev => prev.map(a => (a.id === rawId || a.rawId === rawId ? { ...a, status: 'CANCELLED' } : a)))
    setConfirmedAppointment(prev => (prev && (prev.rawId === rawId || prev.id === `APPT-${rawId}`) ? { ...prev, status: 'CANCELLED' } : prev))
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
    const reader = new FileReader()
    reader.onload = (ev) => {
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
    setImagePreview(null)
  }

  const handleExportFhir = () => {
    const currentArea = parseFloat(aiReport?.woundAreaCm2 ?? aiReport?.aiDiagnostics?.calculatedAreaCm2 ?? aiReport?.ai_diagnostics?.calculated_area_cm2 ?? 0.0)
    const sinbadScore = aiReport?.sinbadBreakdown?.totalScore ?? aiReport?.calculatedSinbad ?? 0
    const triageLabel = aiReport?.triageLevel ?? aiReport?.riskLevel ?? aiReport?.triageCategory ?? "LOW RISK"
    const currentId = reportMetadata.id || `DFU-${Math.floor(1000 + Math.random() * 9000)}`
    const isVerified = Boolean(aiReport?.verifiedByDoctor)
    const fhirStatus = isVerified ? "final" : "preliminary"
    const patientRef = `Patient/${currentId}`

    const entries = [
      {
        resource: {
          resourceType: "Composition",
          id: `comp-${currentId}`,
          status: fhirStatus,
          type: {
            coding: [{ system: "http://loinc.org", code: "39135-9", display: "Wound assessment" }]
          },
          subject: { reference: patientRef },
          date: new Date().toISOString(),
          title: "Heal6 Diabetic Foot Screening Summary",
          section: [
            {
              title: "Wound Measurements & Clinical Summary",
              text: { status: "generated", div: `<div>${triageLabel}</div>` }
            }
          ]
        }
      },
      {
        resource: {
          resourceType: "Patient",
          id: currentId,
          name: [{ text: formData.name || "Walk-In Patient" }],
          gender: (formData.gender || "unknown").toLowerCase(),
          extension: [{ url: "https://heal6.health/fhir/StructureDefinition/diabetes-type", valueString: formData.diabetesType }]
        }
      }
    ]

    if (currentArea > 0) {
      entries.push({
        resource: {
          resourceType: "Condition",
          clinicalStatus: {
            coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-clinical", code: "active" }]
          },
          verificationStatus: {
            coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-ver-status", code: isVerified ? "confirmed" : "provisional" }]
          },
          code: {
            coding: [{ system: "http://snomed.info/sct", code: "280137004", display: "Diabetic foot ulceration" }]
          },
          subject: { reference: patientRef }
        }
      })
    }

    entries.push(
      {
        resource: {
          resourceType: "Observation",
          status: fhirStatus,
          code: {
            coding: [{ system: "http://loinc.org", code: "89260-4", display: "Area of wound" }]
          },
          subject: { reference: patientRef },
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
        resource: {
          resourceType: "Observation",
          status: fhirStatus,
          code: {
            coding: [{ system: "https://heal6.health/fhir/CodeSystem/wound-metrics", code: "sinbad-total-score", display: "SINBAD Total Score" }]
          },
          subject: { reference: patientRef },
          valueInteger: sinbadScore
        }
      },
      {
        resource: {
          resourceType: "DiagnosticReport",
          status: fhirStatus,
          code: {
            coding: [{ system: "http://loinc.org", code: "39135-9", display: "Wound assessment" }]
          },
          subject: { reference: patientRef },
          conclusion: `${triageLabel}${isVerified ? '' : ' (Preliminary AI Screening — Pending Physician Sign-Off; Not a Standalone Medical Diagnosis)'}`
        }
      }
    )

    const fhirBundle = {
      resourceType: "Bundle",
      id: `heal6-bundle-${currentId}`,
      type: "document",
      timestamp: new Date().toISOString(),
      entry: entries
    }

    const blob = new Blob([JSON.stringify(fhirBundle, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Heal6_FHIR_R4_${currentId}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!formData.name || !formData.age) {
      alert("Please provide patient demographics.")
      return
    }
    if (!imageFile) {
      alert("A clinical image capture is required.")
      return
    }
    if (!consentAccepted) {
      alert("Please confirm the Clinical Screening & Privacy Consent checkbox before submitting.")
      return
    }

    setAppState('analyzing')

    // Per-tab sessionStorage ID (prevents shared clinic kiosks from merging Patient A & Patient B!)
    let generatedPatientId = sessionStorage.getItem('heal6_web_patient_id')
    if (!generatedPatientId) {
      const randHex =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
          : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(-8).toUpperCase()
      generatedPatientId = `PAT-${randHex}`
      sessionStorage.setItem('heal6_web_patient_id', generatedPatientId)
    }
    const shouldUseEdge = !isOnline

    if (shouldUseEdge) {
      setAnalyzingStatus("Device offline — running temporary local screening & queueing for clinic sync...")
      try {
        const edgeResult = await runEdgeInference({
          imageSource: imageFile,
          isHindfoot: formData.isHindfoot,
          hasIschemia: formData.hasIschemia,
          hasNeuropathy: formData.hasNeuropathy,
          isDeep: formData.isDeep,
          patientName: formData.name,
          patientAge: formData.age,
          patientGender: formData.gender,
          diabetesType: formData.diabetesType,
          patientId: generatedPatientId
        })

        await saveOfflineAssessment(edgeResult, imageFile)
        const updatedCount = await getPendingSyncCount()
        setPendingSyncCount(updatedCount)

        setAiReport(edgeResult)
        setReportMetadata({
          id: edgeResult.id,
          date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
        })

        setAppState('report')
        return
      } catch (edgeError) {
        console.error("Edge Inference Error:", edgeError)
        alert("Edge Inference Failed: " + edgeError.message)
        setAppState('intake')
        return
      }
    }

    // 2. Normal Cloud Inference with Graceful Offline Fallback
    setAnalyzingStatus("Submitting your screening securely to Heal6 Clinic AI...")
    try {
      const clinicalDataPayload = {
        id: generatedPatientId,
        patientId: generatedPatientId,
        name: formData.name,
        age: formData.age,
        gender: formData.gender,
        diabetesType: formData.diabetesType,
        isHindfoot: formData.isHindfoot,
        hasIschemia: formData.hasIschemia,
        hasNeuropathy: formData.hasNeuropathy,
        isDeep: formData.isDeep
      }

      const response = await submitPatientDiagnostic(imageFile, clinicalDataPayload)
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
      // NEVER fall back to Edge AI when the server explicitly rejected the image (HTTP 400/413/422 quality/validation failure)
      const status = cloudError?.status
      if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        alert(cloudError.message || "Your photo did not pass clinical image quality checks. Please retake a well-lit, focused photo of the foot.")
        setAppState('intake')
        return
      }
      console.warn("Cloud Pipeline Error, falling back to On-Device Edge Inference:", cloudError)
      setAnalyzingStatus("⚠️ Cloud unreachable. Activating On-Device ONNX Edge Engine...")
      try {
        const fallbackEdge = await runEdgeInference({
          imageSource: imageFile,
          isHindfoot: formData.isHindfoot,
          hasIschemia: formData.hasIschemia,
          hasNeuropathy: formData.hasNeuropathy,
          isDeep: formData.isDeep,
          patientName: formData.name,
          patientAge: formData.age,
          patientGender: formData.gender,
          diabetesType: formData.diabetesType,
          patientId: generatedPatientId
        })

        await saveOfflineAssessment(fallbackEdge, imageFile)
        const updatedCount = await getPendingSyncCount()
        setPendingSyncCount(updatedCount)

        setAiReport(fallbackEdge)
        setReportMetadata({
          id: fallbackEdge.id,
          date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
        })
        setAppState('report')
      } catch (fallbackError) {
        alert("Diagnostic Pipeline Error: " + fallbackError.message)
        setAppState('intake')
      }
    }
  }

  // --- VISIBILITY-AWARE DOCTOR REVIEW POLLING (Adaptive Backoff: 10s -> 15s -> 25s -> 30s; stays gently polling every 30s post-verification so doctor amendments & discontinued meds sync live) ---
  const verifiedPollRef = useRef(false)
  useEffect(() => {
    verifiedPollRef.current = Boolean(aiReport?.verifiedByDoctor)
  }, [aiReport?.verifiedByDoctor])

  useEffect(() => {
    const activeId = reportMetadata.id || aiReport?.patient_id || aiReport?.patientIdentifier || aiReport?.patient_record?.id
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
          fetchPatientDoctorReview(activeId),
          fetchPatientReferrals(activeId),
          fetchPatientAppointments(),
        ])
        if (isSubscribed && Array.isArray(refs)) {
          setVascularReferrals(refs)
        }
        if (isSubscribed && Array.isArray(appts) && appts.length > 0) {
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
        if (isSubscribed && review && review.verifiedByDoctor) {
          currentlyVerified = true
          setAiReport(prev => {
            const nextScore = typeof review.finalScore === 'number'
              ? review.finalScore
              : (prev?.calculatedSinbad ?? prev?.sinbadBreakdown?.totalScore ?? 0)
            const nextCategory =
              nextScore >= 4
                ? 'URGENT_ATTENTION'
                : nextScore >= 2
                  ? 'ATTENTION_RECOMMENDED'
                  : 'LOW_CONCERN'
            const nextRecommendation =
              nextScore >= 4
                ? 'Urgent physician-verified diabetic foot escalation. Arrange immediate specialist / vascular evaluation per your care directives.'
                : nextScore >= 2
                  ? 'Physician-verified moderate foot risk. Follow prescribed dressings, strict offloading, and attend scheduled podiatry follow-up.'
                  : 'Physician-verified low current foot risk. Continue preventive foot hygiene, protective footwear, and routine glycemic monitoring.'
            const nextDeadline =
              review.followUpDate
                ? `Scheduled clinical follow-up on ${review.followUpDate} (follow physician directives below).`
                : nextScore >= 4
                  ? 'Urgent Specialist / Vascular Evaluation Required (24-48 Hours).'
                  : nextScore >= 2
                    ? 'Follow-Up Podiatry Consultation Recommended within 7 Days.'
                    : 'Continue Preventive Self-Care & Routine Diabetic Check-Ups.'
            const nextPrescriptions = Array.isArray(review.prescriptions) ? review.prescriptions : []
            const nextNotes = typeof review.doctorNotes === 'string' ? review.doctorNotes.trim() : ''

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
              sinbadBreakdown: prev?.sinbadBreakdown
                ? {
                    ...prev.sinbadBreakdown,
                    totalScore: nextScore,
                    category: nextCategory,
                  }
                : prev?.sinbadBreakdown,
              reviewingPhysician: review.physicianName || "Attending Physician",
              reviewStatus: review.reviewStatus || "Reviewed & Prescribed",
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
              }
            }
          })
        }
      } catch {
        // Silently catch polling errors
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
  }, [appState, reportMetadata.id, aiReport?.patient_id, aiReport?.patientIdentifier, aiReport?.patient_record?.id, aiReport?.isOfflineEdge])

  // --- DYNAMIC REPORT DATA MAPPING ---
  const patientData = {
    name: formData.name,
    id: reportMetadata.id || aiReport?.patient_id || aiReport?.patientIdentifier || 'PAT-LIVE',
    age: formData.age,
    gender: formData.gender,
    diabetesType: formData.diabetesType,

    reportId: aiReport?.reportNumber || aiReport?.report_number || reportMetadata.id || 'REP-LIVE',
    reportDate: reportMetadata.date,
    originalImage: imagePreview,
    isOfflineEdge: aiReport?.isOfflineEdge || false,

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
      : (aiReport?.isOfflineEdge ? "Edge Calculated (Offline Queue)" : "Pending Physician Review"),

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

    ulcerationRisk: aiReport
      ? (aiReport.infectionRiskPercent ?? aiReport.aiDiagnostics?.infectionRiskPercent ?? aiReport.ai_diagnostics?.infection_risk_percent ?? 0)
      : 0,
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
    triageColor: aiReport
      ? (aiReport.triageColor ?? aiReport.triage_color ?? ((aiReport.calculatedSinbad ?? aiReport.sinbadBreakdown?.totalScore ?? aiReport.sinbadScore ?? 0) >= 4 ? '#f43f5e' : (aiReport.calculatedSinbad ?? aiReport.sinbadBreakdown?.totalScore ?? aiReport.sinbadScore ?? 0) >= 2 ? '#f59e0b' : '#10b981'))
      : "#10b981",
    triageLabel: aiReport
      ? (aiReport.triageLevel ?? aiReport.riskLevel ?? aiReport.triageCategory ?? aiReport.triage_label ?? "LOW RISK")
      : "PENDING",

    verifiedByDoctor: Boolean(aiReport?.verifiedByDoctor),
    verificationStatus: aiReport?.verifiedByDoctor
      ? (aiReport.reviewStatus || "Verified by Physician")
      : (aiReport?.isOfflineEdge ? "Edge Calculated (Offline Queue)" : "Pending Physician Review"),
    followUpDate: aiReport?.followUpDate,
    precautions: aiReport?.precautions || []
  }

  // ==========================================
  // VIEW 1: UNIFIED INTAKE DASHBOARD
  // ==========================================
  if (appState === 'intake') {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col items-center py-12 px-4 sm:px-6 lg:px-8 font-sans">
        <div className="max-w-4xl w-full bg-white rounded-3xl shadow-xl overflow-hidden border border-slate-200">

          {/* HEADER */}
          <div className="bg-white px-10 py-8 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Clinical Intake Portal</h2>
              <p className="text-slate-500 text-sm mt-1 font-medium">Heal6 Edge Telemetry & Diagnostics</p>
            </div>
            <img src="/Heal6_LOGO.jpeg" alt="Heal6 Logo" className="h-16 object-contain" />
          </div>

          <form onSubmit={handleSubmit} className="p-10">
            {/* CLINICAL SCREENING DISCLAIMER BANNER */}
            <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs leading-relaxed">
              <strong className="font-extrabold uppercase tracking-wider text-amber-900 block mb-1">
                Screening Aid Only — Not a Medical Diagnosis
              </strong>
              Heal6 provides automated visual triage support to help prioritize clinical review. It cannot diagnose infections,
              replace an in-person foot examination, or prescribe medications. If you have fever, chills, spreading redness,
              or sudden severe pain, seek emergency medical care immediately.
            </div>

            {/* Quiet Offline / Pending Sync Notice — only shown if offline or scans are queued */}
            {(!isOnline || pendingSyncCount > 0) && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-6 flex flex-wrap items-center justify-between gap-3">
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
                    className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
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
                <h3 className="text-sm font-black text-slate-400 uppercase tracking-widest mb-4">1. Patient Profile</h3>

                <div className="space-y-5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 uppercase mb-2">Full Legal Name</label>
                    <input type="text" name="name" required value={formData.name} onChange={handleInputChange} className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-teal-500 focus:bg-white transition-all outline-none font-medium text-slate-800" placeholder="e.g. Arjun Sharma" />
                  </div>

                  <div className="grid grid-cols-2 gap-5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase mb-2">Age</label>
                      <input type="number" name="age" min="1" max="120" required value={formData.age} onChange={handleInputChange} className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-teal-500 focus:bg-white transition-all outline-none font-medium text-slate-800 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" placeholder="Years" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase mb-2">Gender</label>
                      <select name="gender" value={formData.gender} onChange={handleInputChange} className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-teal-500 focus:bg-white transition-all outline-none font-medium text-slate-800 cursor-pointer">
                        <option>Male</option><option>Female</option><option>Other</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 uppercase mb-2">Diabetes History</label>
                    <select name="diabetesType" value={formData.diabetesType} onChange={handleInputChange} className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-teal-500 focus:bg-white transition-all outline-none font-medium text-slate-800 cursor-pointer">
                      <option value="Type 2 Diabetes">Type 2 Diabetes</option>
                      <option value="Type 1 Diabetes">Type 1 Diabetes</option>
                      <option value="Gestational Diabetes">Gestational Diabetes</option>
                      <option value="Prediabetes">Prediabetes</option>
                      <option value="None / Not Sure">None / Not Sure</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* COLUMN 2: CLINICAL CAPTURE & AUTO-CENTER SCANNER */}
              <div className="space-y-6">
                <h3 className="text-sm font-black text-slate-400 uppercase tracking-widest mb-4">2. Clinical Diagnostics</h3>

                <div>
                  <div
                    onDragOver={handleImageDragOver}
                    onDragLeave={handleImageDragLeave}
                    onDrop={handleImageDrop}
                    className={`relative border-2 border-dashed rounded-2xl overflow-hidden group transition-all min-h-[170px] flex items-center justify-center ${
                      isDragOver
                        ? 'border-teal-500 bg-teal-50/80 ring-2 ring-teal-300/60'
                        : 'border-slate-300 bg-slate-50 hover:border-teal-500 hover:bg-slate-100/70'
                    }`}
                  >
                    {imagePreview ? (
                      <div className="relative w-full h-full min-h-[170px] p-2 flex flex-col items-center justify-center">
                        <img src={imagePreview} alt="Ulcer preview" className="w-full max-h-52 object-contain rounded-xl shadow-xs" />
                        <div className="absolute top-3 right-3 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setIsScannerOpen(true)}
                            className="bg-slate-900/90 backdrop-blur-md text-teal-300 hover:bg-slate-900 text-xs font-bold px-3 py-1.5 rounded-lg shadow-sm border border-teal-500/40 transition-all cursor-pointer flex items-center gap-1.5"
                          >
                            <Crop weight="bold" />
                            <span>Frame & Auto-Center</span>
                          </button>
                          <label className="bg-white/95 backdrop-blur-md text-slate-700 hover:text-teal-700 hover:bg-white text-xs font-bold px-3 py-1.5 rounded-lg shadow-sm border border-slate-200 transition-all cursor-pointer flex items-center gap-1.5">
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
                            className="bg-white/95 backdrop-blur-md text-rose-600 hover:text-rose-700 hover:bg-white text-xs font-bold px-2.5 py-1.5 rounded-lg shadow-sm border border-slate-200 transition-all cursor-pointer flex items-center gap-1"
                          >
                            <span>✕</span>
                          </button>
                        </div>
                        <div className="absolute bottom-3 left-3 bg-emerald-950/80 backdrop-blur-md text-emerald-300 text-[11px] font-bold px-3 py-1 rounded-lg border border-emerald-500/30 flex items-center gap-1.5 shadow-sm">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                          <span>Clinical Photo Attached</span>
                        </div>
                      </div>
                    ) : (
                      <label className="w-full h-full min-h-[170px] flex flex-col items-center justify-center p-6 text-center cursor-pointer">
                        <div className="w-14 h-14 bg-white rounded-2xl shadow-sm border border-slate-200 flex items-center justify-center mx-auto mb-3 text-slate-400 group-hover:text-teal-600 group-hover:border-teal-300 transition-all">
                          <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                            <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                          </svg>
                        </div>
                        <div className="text-sm text-slate-800 font-bold group-hover:text-teal-700 transition-colors">
                          Upload Clinical Foot / Wound Photo
                        </div>
                        <div className="text-xs text-slate-400 mt-1 font-medium">
                          Click to select image or drag & drop (JPG, PNG)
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

                  {/* Live Camera & Auto-Center Reticle Scanner Launcher */}
                  <button
                    type="button"
                    onClick={() => setIsScannerOpen(true)}
                    className="mt-2.5 w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-teal-300 border border-teal-500/30 font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs"
                  >
                    <Camera weight="bold" className="text-base text-teal-400" />
                    <span>{imagePreview ? 'Adjust Target Frame & Auto-Center Wound' : 'Open Live Camera & Auto-Center Wound Scanner'}</span>
                  </button>
                </div>

                {/* TOUCH CARDS FOR EXPERT TRIAGE */}
                <div className="grid grid-cols-1 gap-3">
                  <div onClick={() => handleCardToggle('isHindfoot')} className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex items-start gap-4 ${formData.isHindfoot ? 'border-teal-500 bg-teal-50' : 'border-slate-100 bg-white hover:border-slate-300'}`}>
                    <input type="checkbox" readOnly checked={formData.isHindfoot} className="mt-1 w-5 h-5 text-teal-600 rounded pointer-events-none" />
                    <div>
                      <p className="text-sm font-bold text-slate-900">Heel/Midfoot Location</p>
                      <p className="text-xs text-slate-500 mt-0.5">Is the wound on the bottom or back of foot?</p>
                    </div>
                  </div>

                  <div onClick={() => handleCardToggle('hasIschemia')} className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex items-start gap-4 ${formData.hasIschemia ? 'border-teal-500 bg-teal-50' : 'border-slate-100 bg-white hover:border-slate-300'}`}>
                    <input type="checkbox" readOnly checked={formData.hasIschemia} className="mt-1 w-5 h-5 text-teal-600 rounded pointer-events-none" />
                    <div>
                      <p className="text-sm font-bold text-slate-900">Foot Circulation Symptoms</p>
                      <p className="text-xs text-slate-500 mt-0.5">Do your feet often feel unusually cold, pale, or ache when walking?</p>
                    </div>
                  </div>

                  <div onClick={() => handleCardToggle('hasNeuropathy')} className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex items-start gap-4 ${formData.hasNeuropathy ? 'border-teal-500 bg-teal-50' : 'border-slate-100 bg-white hover:border-slate-300'}`}>
                    <input type="checkbox" readOnly checked={formData.hasNeuropathy} className="mt-1 w-5 h-5 text-teal-600 rounded pointer-events-none" />
                    <div>
                      <p className="text-sm font-bold text-slate-900">Reduced Feeling / Numbness</p>
                      <p className="text-xs text-slate-500 mt-0.5">Have you noticed numbness, tingling, or reduced feeling in your feet or toes?</p>
                    </div>
                  </div>

                  <div onClick={() => handleCardToggle('isDeep')} className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex items-start gap-4 ${formData.isDeep ? 'border-rose-500 bg-rose-50' : 'border-slate-100 bg-white hover:border-slate-300'}`}>
                    <input type="checkbox" readOnly checked={formData.isDeep} className="mt-1 w-5 h-5 text-rose-600 rounded pointer-events-none" />
                    <div>
                      <p className="text-sm font-bold text-slate-900">Deep Tissue / Tendon Exposure</p>
                      <p className="text-xs text-slate-500 mt-0.5">Does the wound appear deep into muscle, tendon, or bone?</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-6 border-t border-slate-100 space-y-4">
              <label className="flex items-start gap-3 p-4 rounded-2xl bg-teal-50/70 border border-teal-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="mt-0.5 w-5 h-5 text-teal-600 rounded focus:ring-teal-500 shrink-0"
                />
                <span className="text-xs text-slate-700 leading-relaxed font-medium">
                  <strong className="text-slate-900">Patient Consent &amp; Privacy Notice:</strong> I understand this tool is an AI visual screening aid (not a medical diagnosis) and consent to secure transmission of my foot photograph and clinical intake details to authorized Heal6 clinicians for review.
                </span>
              </label>

              <button
                type="submit"
                disabled={!consentAccepted}
                className="w-full bg-teal-600 disabled:bg-slate-300 disabled:shadow-none disabled:cursor-not-allowed text-white font-bold py-5 rounded-2xl shadow-[0_10px_30px_rgba(13,148,136,0.25)] hover:bg-teal-500 hover:shadow-[0_15px_40px_rgba(13,148,136,0.35)] active:scale-[0.98] transition-all text-lg tracking-wide flex justify-center items-center gap-3 cursor-pointer"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.956 11.956 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                {!isOnline ? 'RUN PRELIMINARY OFFLINE SCREENING' : 'SUBMIT FOOT SCREENING FOR REVIEW'}
              </button>
            </div>
          </form>
        </div>

        {/* Live WebRTC Camera & Auto-Centering Wound Cropper Modal */}
        {isScannerOpen && (
          <ScannerCropperModal
            key={imagePreview ? 'crop-mode' : 'camera-mode'}
            isOpen={isScannerOpen}
            onClose={() => setIsScannerOpen(false)}
            initialImageSrc={imagePreview}
            onConfirmCrop={({ file, dataUrl }) => {
              setImageFile(file)
              setImagePreview(dataUrl)
            }}
          />
        )}
      </div>
    )
  }

  // ==========================================
  // VIEW 2: PROCESSING
  // ==========================================
  if (appState === 'analyzing') {
    return (
      <div className="min-h-screen bg-[#050507] flex flex-col items-center justify-center p-6 text-center">
        <div className="animate-spin rounded-full h-16 w-16 border-t-4 border-b-4 border-teal-500 mb-6 shadow-[0_0_20px_#14b8a6]"></div>
        <h2 className="text-2xl font-semibold text-white tracking-wide">Analyzing Telemetry...</h2>
        <p className="text-teal-400 mt-3 opacity-90 text-sm font-mono max-w-md">{analyzingStatus}</p>
      </div>
    )
  }

  // ==========================================
  // VIEW 3: DYNAMIC REPORT
  // ==========================================
  return (
    <>
      <TopActionBar
        onOpenReverify={() => setIsReverifyOpen(true)}
        onNewScan={() => {
          sessionStorage.removeItem('heal6_web_patient_id')
          localStorage.removeItem('heal6_web_patient_id')
          setPatientSessionToken(null)
          setAiReport(null)
          setVascularReferrals([])
          setAppointmentsList([])
          setConfirmedAppointment(null)
          setAppState('intake')
          setImageFile(null)
          setImagePreview(null)
        }}
        isOfflineEdge={patientData.isOfflineEdge}
        pendingSyncCount={pendingSyncCount}
        onSyncNow={handleManualSync}
        onExportFhir={handleExportFhir}
        pdfUrl={aiReport?.pdfUrl || aiReport?.pdf_url}
        onDownloadPdf={handleDownloadOfficialPdf}
      />

      <div className="report-paper animate-fade-in">
        <div className="top-accent" style={{ backgroundColor: patientData.triageColor }}></div>

        <PatientHeader data={patientData} />

        {/* Live Vascular / Specialist Directives Banner from Attending Physician */}
        {vascularReferrals.length > 0 && (
          <div className="px-10 pb-6">
            {vascularReferrals.slice(0, 2).map((ref) => {
              const isStat = String(ref.priority || '').toLowerCase() === 'stat'
              return (
                <div
                  key={ref.referralCode || ref.id}
                  className={`p-4 rounded-2xl border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-3 ${
                    isStat ? 'bg-rose-50 border-rose-400 text-rose-950' : 'bg-amber-50 border-amber-400 text-amber-950'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${isStat ? 'bg-rose-600 text-white' : 'bg-amber-600 text-white'}`}>
                        Specialist Directive · {String(ref.priority || 'EXPEDITED').toUpperCase()}
                      </span>
                      <span className="text-[11px] font-mono font-bold opacity-75">{ref.referralCode}</span>
                    </div>
                    <p className="text-sm font-extrabold">{ref.departmentLabel}</p>
                    <p className="text-xs opacity-80">
                      Ordered by {ref.physicianName || 'Attending Physician'} · {ref.createdAt ? new Date(ref.createdAt).toLocaleString() : ''}
                    </p>
                    {ref.clinicalNotes && <p className="text-xs leading-relaxed pt-1">{ref.clinicalNotes}</p>}
                  </div>
                  <button
                    onClick={() => setIsScheduleOpen(true)}
                    className={`shrink-0 px-4 py-2.5 rounded-xl text-xs font-extrabold text-white shadow cursor-pointer ${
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

        <div className="px-10 grid grid-cols-1 md:grid-cols-12 gap-10 pb-10">
          <div className="col-span-1 md:col-span-7 space-y-8">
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
            />
          </div>
        </div>

        <div className="px-10 pb-10">
          <HealingTracker
            currentArea={patientData.currentArea}
            healingEstimateText={patientData.healingEstimate}
            status={patientData.currentPhase}
          />
        </div>

        <ReportFooter data={patientData} />
      </div>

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
      />
      <ReverifyModal
        isOpen={isReverifyOpen}
        onClose={() => setIsReverifyOpen(false)}
        onSubmitted={() => {
          setAiReport(prev => (prev ? { ...prev, verifiedByDoctor: false, reverificationRequested: true } : prev))
        }}
        patientId={patientData.id}
        reportNumber={patientData.reportId}
      />
      <ToolkitModal isOpen={isToolkitOpen} onClose={() => setIsToolkitOpen(false)} data={patientData} />
    </>
  )
}