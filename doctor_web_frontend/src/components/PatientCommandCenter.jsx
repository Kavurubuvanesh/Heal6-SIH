import React, { useState, useEffect, useRef, Suspense } from 'react'
import { createPortal } from 'react-dom'
import {
  Activity,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Siren,
  Sliders,
  Maximize2,
  Layers,
  Sparkles,
  ShieldCheck,
  CheckSquare,
  Square,
  Scan,
  ShieldAlert,
  ArrowRight,
  User,
  Eye,
  Crosshair,
  Check,
  FileCode,
  Database,
  Flame,
  Box,
  BookOpen,
  Pill,
  Calendar,
  Plus,
  Trash2,
  ClipboardList,
  Stethoscope,
  Clock,
  Pencil
} from 'lucide-react'
import CraterCrossSectionProfile from './CraterCrossSectionProfile'
import ClinicalSelect from './ClinicalSelect'
import ClinicalDatePicker from './ClinicalDatePicker'
import {
  fetchPatientHistory,
  fetchFullReportImageLink,
  fetchReverifyPhotoBlobUrl
} from '../services/api'

const INTACT_SKIN_PRECAUTIONS = [
  'Inspect both feet daily (including plantar surface and between toes) using a mirror if needed',
  'Apply emollient moisturizer to dry skin daily; avoid moisture between toe webs',
  'Wear cushioned, seam-free protective footwear at all times; avoid walking barefoot',
  'Maintain glycemic control (fasting glucose < 130 mg/dL) and report any new redness or blister promptly'
]

const ACTIVE_ULCER_PRECAUTIONS = [
  'Daily sterile saline rinse; never soak foot in water',
  'Strict zero bare-foot walking at all times, even indoors',
  'Inspect contralateral foot daily for hotspots or erythema',
  'Maintain fasting blood glucose < 130 mg/dL'
]

// Lazy-load Three.js 3D viewer so it splits out of the main Doctor Portal bundle
const WoundDepthVisualizer3D = React.lazy(() => import('./WoundDepthVisualizer3D'))

export default function PatientCommandCenter({
  patient,
  loggedInDoctor,
  onOpenReportModal,
  onOpenReferralModal,
  onOpenFhirModal,
  onOpenScribeModal,
  onBackToQueue,
  onVerifyPatient,
  onUpdateDemographics,
  editDemoOpen = false,
  onCloseEditDemo = null,
  externalNotesOverride = null,
  onConsumeExternalNotes
}) {
  // Clinical validation factor state — ALL 6 SINBAD factors are clinician-verifiable (including Area & Bacterial!)
  const [probeToBoneDeep, setProbeToBoneDeep] = useState(patient?.depthScore === 1)
  const [pedalPulsesIschemia, setPedalPulsesIschemia] = useState(patient?.ischemiaScore === 1)
  const [siteHindfoot, setSiteHindfoot] = useState(patient?.siteScore === 1)
  const [patientAppNeuropathy, setPatientAppNeuropathy] = useState(patient?.neuropathyScore === 1)
  const [verifiedArea, setVerifiedArea] = useState(
    patient?.areaScore != null ? patient.areaScore === 1 : Number(patient?.woundAreaCm2 ?? 0) >= 1.0
  )
  const [verifiedBacterial, setVerifiedBacterial] = useState(
    patient?.bacterialScore != null
      ? patient.bacterialScore === 1
      : Number(patient?.infectionRiskPercent ?? 0) >= 60
  )

  // AI boundary overlay, diagnostic layer & view mode state
  const [showAiBoundary, setShowAiBoundary] = useState(true)
  const [maskOpacity, setMaskOpacity] = useState(65)
  const [diagnosticMode, setDiagnosticMode] = useState('gradcam') // 'unet' | 'gradcam'
  const [viewMode, setViewMode] = useState('split') // 'overlay' | 'split'
  const [isVerifying, setIsVerifying] = useState(false)
  const [verifySuccess, setVerifySuccess] = useState(false)
  const [verifyError, setVerifyError] = useState('')
  const [liveTransectProfile, setLiveTransectProfile] = useState([])
  const [scanHistory, setScanHistory] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [selectedHistoryVisit, setSelectedHistoryVisit] = useState(null)
  const [zoomedPhoto, setZoomedPhoto] = useState(null) // { title, src, isBlob? }

  // Attending Physician Directives & Prescriptions State
  const isIntactSkin = Boolean(patient) && Number(patient?.woundAreaCm2 ?? 0) <= 0
  const isFormDirtyRef = useRef(false)
  const doctorClinicRole = loggedInDoctor?.clinic_role || loggedInDoctor?.clinicRole || 'attending'
  const canEditDemographics = ['clinic_admin', 'attending'].includes(doctorClinicRole)
  const isTriageNurse = doctorClinicRole === 'triage_nurse'
  const [physicianName, setPhysicianName] = useState(loggedInDoctor?.name || 'Attending Physician')
  const [reviewStatus, setReviewStatus] = useState(
    patient?.reviewStatus && patient.reviewStatus !== 'Awaiting Doctor Review'
      ? patient.reviewStatus
      : 'Reviewed & Clinical Directives Issued'
  )
  const [doctorNotes, setDoctorNotes] = useState(patient?.doctorVerificationNotes || '')
  const [prescriptions, setPrescriptions] = useState(
    Array.isArray(patient?.prescriptions) && patient.prescriptions.length > 0 ? patient.prescriptions : []
  )
  const [precautions, setPrecautions] = useState(
    patient?.precautions && patient.precautions.length > 0
      ? patient.precautions
      : isIntactSkin
      ? INTACT_SKIN_PRECAUTIONS
      : ACTIVE_ULCER_PRECAUTIONS
  )
  const [newPrecautionText, setNewPrecautionText] = useState('')
  const [newPrescriptionText, setNewPrescriptionText] = useState('')
  const [internalEditDemoOpen, setInternalEditDemoOpen] = useState(false)
  const isEditDemoOpen = Boolean(editDemoOpen || internalEditDemoOpen)
  const closeEditDemo = () => {
    setInternalEditDemoOpen(false)
    onCloseEditDemo?.()
  }
  const [demoSaving, setDemoSaving] = useState(false)
  const [demoError, setDemoError] = useState('')
  const [demoForm, setDemoForm] = useState({
    name: patient?.name || '',
    age: patient?.age != null ? String(patient.age) : '',
    gender: patient?.gender || 'Male',
    diabetesType: patient?.diabetesType || 'Type 2 DM',
    hba1c: patient?.hba1c && patient.hba1c !== 'Not recorded' ? patient.hba1c : '',
    locationLabel: patient?.locationLabel || ''
  })
  const toLocalIsoDate = (dt = new Date()) => {
    const y = dt.getFullYear()
    const m = String(dt.getMonth() + 1).padStart(2, '0')
    const d = String(dt.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  const localTodayIso = toLocalIsoDate(new Date())
  const [followUpDate, setFollowUpDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + ((patient?.calculatedSinbad ?? 0) >= 4 ? 3 : 7))
    return toLocalIsoDate(d)
  })
  const [callBackDays, setCallBackDays] = useState((patient?.calculatedSinbad ?? 0) >= 4 ? 3 : 7)

  useEffect(() => {
    if (loggedInDoctor?.name) {
      setPhysicianName(loggedInDoctor.name)
    }
  }, [loggedInDoctor?.name])

  // Synchronize editable physician fields when switching patients/assessments OR on non-dirty live chart refreshes
  const lastPatientKeyRef = useRef('')
  useEffect(() => {
    if (!patient) return
    const nextKey = `${patient.id || ''}::${patient.assessmentId || ''}`
    const switchedCase = lastPatientKeyRef.current !== nextKey
    if (!switchedCase && isFormDirtyRef.current) return
    lastPatientKeyRef.current = nextKey
    if (switchedCase) {
      isFormDirtyRef.current = false
      setLiveTransectProfile([])
    }
    setVerifyError('')
    setVerifySuccess(false)
    setProbeToBoneDeep(patient.depthScore === 1)
    setPedalPulsesIschemia(patient.ischemiaScore === 1)
    setSiteHindfoot(patient.siteScore === 1)
    setPatientAppNeuropathy(patient.neuropathyScore === 1)
    setVerifiedArea(
      patient.areaScore != null ? patient.areaScore === 1 : Number(patient.woundAreaCm2 ?? 0) >= 1.0
    )
    setVerifiedBacterial(
      patient.bacterialScore != null
        ? patient.bacterialScore === 1
        : Number(patient.infectionRiskPercent ?? 0) >= 60
    )
    setReviewStatus(patient.reviewStatus && patient.reviewStatus !== 'Awaiting Doctor Review' ? patient.reviewStatus : 'Reviewed & Clinical Directives Issued')
    setDoctorNotes(patient.doctorVerificationNotes || '')
    setPrescriptions(Array.isArray(patient.prescriptions) && patient.prescriptions.length > 0 ? patient.prescriptions : [])
    setDemoForm({
      name: patient.name || '',
      age: patient.age != null ? String(patient.age) : '',
      gender: patient.gender || 'Male',
      diabetesType: patient.diabetesType || 'Type 2 DM',
      hba1c: patient.hba1c && patient.hba1c !== 'Not recorded' ? patient.hba1c : '',
      locationLabel: patient.locationLabel || ''
    })

    const defaultDays = (patient.calculatedSinbad ?? 0) >= 4 ? 3 : 7
    if (patient.followUpDate && /^\d{4}-\d{2}-\d{2}/.test(String(patient.followUpDate))) {
      const normalizedDate = String(patient.followUpDate).slice(0, 10)
      setFollowUpDate(normalizedDate)
      if (typeof patient.callBackDays === 'number' && !Number.isNaN(patient.callBackDays)) {
        setCallBackDays(patient.callBackDays)
      } else {
        const todayStart = new Date()
        todayStart.setHours(0, 0, 0, 0)
        const targetStart = new Date(`${normalizedDate}T00:00:00`)
        const diffDays = Math.max(0, Math.round((targetStart.getTime() - todayStart.getTime()) / 86400000))
        setCallBackDays(Number.isFinite(diffDays) ? diffDays : defaultDays)
      }
    } else {
      const d = new Date()
      d.setDate(d.getDate() + defaultDays)
      setFollowUpDate(toLocalIsoDate(d))
      setCallBackDays(typeof patient.callBackDays === 'number' && !Number.isNaN(patient.callBackDays) ? patient.callBackDays : defaultDays)
    }

    if (patient.precautions && patient.precautions.length > 0) {
      setPrecautions(patient.precautions)
    } else {
      const intact = Number(patient.woundAreaCm2 ?? 0) <= 0
      setPrecautions(intact ? INTACT_SKIN_PRECAUTIONS : ACTIVE_ULCER_PRECAUTIONS)
    }
  }, [patient?.id, patient?.assessmentId, patient?.verifiedByDoctor, patient?.verifiedAt, patient?.reverificationRequested])

  useEffect(() => {
    if (!isEditDemoOpen || !patient) return
    setDemoError('')
    setDemoForm({
      name: patient.name || '',
      age: patient.age != null ? String(patient.age) : '',
      gender: patient.gender || 'Male',
      diabetesType: patient.diabetesType || 'Type 2 DM',
      hba1c: patient.hba1c && patient.hba1c !== 'Not recorded' ? patient.hba1c : '',
      locationLabel: patient.locationLabel || ''
    })
  }, [isEditDemoOpen, patient?.id])

  useEffect(() => {
    if (!externalNotesOverride) return
    isFormDirtyRef.current = true
    setDoctorNotes((prev) => (prev && prev.trim() ? `${prev.trim()}\n\n${externalNotesOverride}` : externalNotesOverride))
    onConsumeExternalNotes?.()
  }, [externalNotesOverride, onConsumeExternalNotes])

  // Load multi-scan longitudinal history whenever the open patient changes
  useEffect(() => {
    if (!patient?.id) {
      setScanHistory([])
      setSelectedHistoryVisit(null)
      return
    }
    let cancelled = false
    setSelectedHistoryVisit(null)
    setZoomedPhoto((prev) => {
      if (prev?.isBlob && prev?.src) URL.revokeObjectURL(prev.src)
      return null
    })
    setLoadingHistory(true)
    fetchPatientHistory(patient.id, 25)
      .then((res) => {
        if (!cancelled && res.success) {
          setScanHistory(res.assessments || [])
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false)
      })
    return () => {
      cancelled = true
    }
  }, [patient?.id, patient?.assessmentId])

  // Close full-resolution image zoom lightbox on Escape
  useEffect(() => {
    if (!zoomedPhoto) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (zoomedPhoto?.isBlob && zoomedPhoto?.src) {
          URL.revokeObjectURL(zoomedPhoto.src)
        }
        setZoomedPhoto(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [zoomedPhoto])

  if (!patient) {
    return (
      <div className="p-8 max-w-4xl mx-auto text-center">
        <div className="p-10 rounded-3xl bg-white/90 dark:bg-[#141c17] border border-[#12464e]/15 dark:border-[#223229] shadow-sm space-y-3">
          <p className="text-base font-bold text-[#12464e] dark:text-white">No Patient Case Selected</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Select a patient from the Master Triage Queue to inspect wound findings and issue directives.
          </p>
          {onBackToQueue && (
            <button
              onClick={onBackToQueue}
              className="mt-2 px-4 py-2 rounded-xl bg-[#12464e] text-white text-xs font-bold cursor-pointer"
            >
              Return to Triage Queue
            </button>
          )}
        </div>
      </div>
    )
  }

  const closeZoomLightbox = () => {
    if (zoomedPhoto?.isBlob && zoomedPhoto?.src) {
      URL.revokeObjectURL(zoomedPhoto.src)
    }
    setZoomedPhoto(null)
  }

  const openFullScanLightbox = async (title, fallbackSrc, { fetchRawFullRes = false, overlaySrc = '' } = {}) => {
    if (!fallbackSrc) return
    setZoomedPhoto({ title, src: fallbackSrc, overlaySrc, isBlob: false, failed: false })
    if (fetchRawFullRes && patient?.reportNumber) {
      const fullUrl = await fetchFullReportImageLink(patient.reportNumber)
      if (fullUrl) {
        setZoomedPhoto((prev) =>
          prev && prev.title === title
            ? { ...prev, title: `${title} (Full Resolution)`, src: fullUrl, isBlob: false }
            : prev
        )
      }
    }
  }

  const openReverifyLightbox = async (ph, idx) => {
    const label = `Patient Re-Verification Photo (${ph.filename || `Angle #${idx + 1}`})`
    setZoomedPhoto({ title: label, src: ph.thumbnail || '', overlaySrc: '', isBlob: false, failed: false })
    if (patient?.id && ph.filename) {
      const blobUrl = await fetchReverifyPhotoBlobUrl(patient.id, ph.filename)
      if (blobUrl) {
        setZoomedPhoto((prev) => (prev && prev.title === label ? { title: `${label} — Full Resolution`, src: blobUrl, overlaySrc: '', isBlob: true, failed: false } : prev))
      } else if (!ph.thumbnail) {
        setZoomedPhoto((prev) => (prev && prev.title === label ? { ...prev, failed: true } : prev))
      }
    }
  }

  const handlePhysicianSignOff = async () => {
    setIsVerifying(true)
    setVerifyError('')
    try {
      if (onVerifyPatient) {
        await onVerifyPatient(patient.id, {
          assessmentId: patient.assessmentId || undefined,
          finalScore: calculatedScore,
          verifiedSite: siteHindfoot,
          verifiedIschemia: pedalPulsesIschemia,
          verifiedNeuropathy: patientAppNeuropathy,
          verifiedBacterial: verifiedBacterial,
          verifiedArea: verifiedArea,
          verifiedDepth: probeToBoneDeep,
          physicianName: physicianName || loggedInDoctor?.name || 'Attending Physician',
          doctorNotes: doctorNotes,
          reviewStatus: reviewStatus,
          prescriptions: prescriptions,
          precautions: precautions,
          followUpDate: followUpDate,
          callBackDays: callBackDays
        })
      }
      isFormDirtyRef.current = false
      setVerifySuccess(true)
      setTimeout(() => {
        setVerifySuccess(false)
      }, 4000)
    } catch (err) {
      setVerifyError(err?.message || 'Sign-off failed — could not save to server. Please retry.')
    } finally {
      setIsVerifying(false)
    }
  }

  const addPrescription = (item) => {
    if (!item || !item.trim()) return
    isFormDirtyRef.current = true
    if (!prescriptions.includes(item.trim())) {
      setPrescriptions([...prescriptions, item.trim()])
    }
    setNewPrescriptionText('')
  }

  const removePrescription = (index) => {
    isFormDirtyRef.current = true
    setPrescriptions(prescriptions.filter((_, i) => i !== index))
  }

  const addPrecaution = (item) => {
    if (!item || !item.trim()) return
    isFormDirtyRef.current = true
    const clean = item.trim()
    if (!precautions.includes(clean)) {
      setPrecautions([...precautions, clean])
    }
    setNewPrecautionText('')
  }

  const updatePrecaution = (index, nextText) => {
    isFormDirtyRef.current = true
    setPrecautions(precautions.map((p, i) => (i === index ? nextText : p)))
  }

  const removePrecaution = (index) => {
    isFormDirtyRef.current = true
    setPrecautions(precautions.filter((_, i) => i !== index))
  }

  const setFollowUpPreset = (days) => {
    isFormDirtyRef.current = true
    setCallBackDays(days)
    const d = new Date()
    d.setDate(d.getDate() + days)
    setFollowUpDate(toLocalIsoDate(d))
  }

  const handleSaveDemographics = async (e) => {
    e.preventDefault()
    if (!onUpdateDemographics || !patient?.id) return
    setDemoSaving(true)
    setDemoError('')
    try {
      await onUpdateDemographics(patient.id, {
        name: demoForm.name.trim(),
        age: demoForm.age ? Number(demoForm.age) : undefined,
        gender: demoForm.gender.trim(),
        diabetesType: demoForm.diabetesType.trim(),
        hba1c: demoForm.hba1c.trim(),
        locationLabel: demoForm.locationLabel.trim()
      })
      closeEditDemo()
    } catch (err) {
      setDemoError(err?.message || 'Failed to update patient demographics.')
    } finally {
      setDemoSaving(false)
    }
  }

  // All 6 SINBAD factors are clinician-verifiable overrides initialized from AI/patient telemetry
  const aiAreaDetected = verifiedArea
  const aiInfectionDetected = verifiedBacterial

  // Calculate live composite score (0 - 6)
  const calculatedScore =
    (aiAreaDetected ? 1 : 0) +
    (aiInfectionDetected ? 1 : 0) +
    (siteHindfoot ? 1 : 0) +
    (pedalPulsesIschemia ? 1 : 0) +
    (patientAppNeuropathy ? 1 : 0) +
    (probeToBoneDeep ? 1 : 0)

  const isCritical = calculatedScore >= 4

  const triageLabel =
    calculatedScore >= 4
      ? 'CRITICAL SURGICAL EMERGENCY'
      : calculatedScore >= 2
      ? 'MODERATE RISK'
      : 'LOW RISK'

  // Dynamic 6-Axis Radar Points
  const radarPoints = [
    { name: 'Sepsis', val: aiInfectionDetected ? 95 : 20, active: aiInfectionDetected, pt: aiInfectionDetected ? '1' : '0' },
    { name: 'Depth', val: probeToBoneDeep ? 90 : 20, active: probeToBoneDeep, pt: probeToBoneDeep ? '1' : '0' },
    { name: 'Area', val: aiAreaDetected ? 85 : 20, active: aiAreaDetected, pt: aiAreaDetected ? '1' : '0' },
    { name: 'Ischemia', val: pedalPulsesIschemia ? 90 : 20, active: pedalPulsesIschemia, pt: pedalPulsesIschemia ? '1' : '0' },
    { name: 'Site', val: siteHindfoot ? 85 : 20, active: siteHindfoot, pt: siteHindfoot ? '1' : '0' },
    { name: 'Neuro', val: patientAppNeuropathy ? 95 : 20, active: patientAppNeuropathy, pt: patientAppNeuropathy ? '1' : '0' },
  ]

  // Resolve strictly real patient scan images (NEVER substitute cartoon canvas wounds!)
  const rawImageSrc = patient.originalImage || patient.image || patient.raw_image_base64 || patient.imageSrc || ''
  const maskImageSrc = isIntactSkin ? '' : (patient.maskImage || patient.aiMaskImage || patient.mask_image_base64 || '')
  const gradcamSrc = patient.gradcamOverlay || patient.gradcamHeatmap || ''
  const isPreBlendedGradcam = Boolean(patient.gradcamOverlay)
  const hasRealHotspot = Boolean(
    gradcamSrc &&
    patient.gradcamHotspot &&
    typeof patient.gradcamHotspot.normalized_x === 'number' &&
    typeof patient.gradcamHotspot.normalized_y === 'number'
  )
  const gradcamHotspot = hasRealHotspot ? patient.gradcamHotspot : null
  const gradcamPeak = patient.gradcamPeakIntensity != null
    ? Math.round(patient.gradcamPeakIntensity * 100)
    : Math.round(patient.infectionRiskPercent ?? 0)

  const hasTissueData = Boolean(
    patient.tissueBreakdown &&
    (Number(patient.tissueBreakdown.granulation || 0) > 0 ||
      Number(patient.tissueBreakdown.slough || 0) > 0 ||
      Number(patient.tissueBreakdown.necrotic || 0) > 0 ||
      Number(patient.tissueBreakdown.intact_epithelium || 0) > 0 ||
      Number(patient.tissueBreakdown.intact || 0) > 0)
  )
  const tissueBreakdown = patient.tissueBreakdown || {
    granulation: 0.0,
    slough: 0.0,
    necrotic: 0.0,
    intact_epithelium: isIntactSkin ? 100.0 : 0.0
  }

  // Resolve 3D Volumetric Depth Metrology parameters cleanly (never conflate 2D shading with Probe-to-Bone!)
  const areaVal = Number(patient.woundAreaCm2 ?? 0)
  const isDeepWound = !isIntactSkin && (probeToBoneDeep || Boolean(patient.depthScore === 1))

  const maxDepthMm = isIntactSkin
    ? 0.0
    : (patient.maxDepthMm != null ? Number(patient.maxDepthMm) : 0.0)

  const meanDepthMm = isIntactSkin
    ? 0.0
    : (patient.meanDepthMm != null ? Number(patient.meanDepthMm) : 0.0)

  const woundVolumeCm3 = isIntactSkin
    ? 0.0
    : (patient.woundVolumeCm3 != null ? Number(patient.woundVolumeCm3) : 0.0)

  const depthVisualAlert = Boolean(!isIntactSkin && !isDeepWound && (patient.depthVisualAlert || maxDepthMm >= 4.0))

  const depthClassification = isIntactSkin
    ? 'Intact Epithelium (0.0mm)'
    : (patient.depthClassification ||
        (isDeepWound
          ? 'Probe-to-Bone / Deep Fascia (Clinically Flagged)'
          : depthVisualAlert
          ? 'Visual Deep Crater Alert (>=4mm 2D Shading — Confirm Probe-to-Bone)'
          : 'Superficial Dermal Ulcer (2D Heuristic)'))

  const crossSectionProfile = patient.crossSectionProfile || []
  const mesh3d = patient.mesh3d || null

  // High-Tech Concentric Orbital Gauge Component (Inspired by Arounda 82% gauge, Screenshot 3)
  const CircularProgressGauge = ({ value = 0, color, label, subtitle }) => {
    const radius = 28
    const circumference = 2 * Math.PI * radius
    const safeVal = Math.min(Math.max(Number(value) || 0, 0), 100)
    const strokeDashoffset = circumference - (safeVal / 100) * circumference

    return (
      <div className="p-3.5 rounded-2xl bg-white/80 dark:bg-[#141c17] border border-[#12464e]/10 dark:border-[#223229] flex flex-col items-center justify-center text-center shadow-xs hover:border-[#aceba7]/40 transition-all group">
        <div className="relative w-20 h-20 flex items-center justify-center mb-1.5">
          {/* Concentric Rotating Outer Dashed Orbital Ring */}
          <svg className="absolute inset-0 w-full h-full animate-orbit-slow pointer-events-none" viewBox="0 0 80 80">
            <circle
              cx="40"
              cy="40"
              r="37"
              stroke={color}
              strokeWidth="1.2"
              strokeDasharray="4 6"
              fill="none"
              opacity="0.45"
            />
          </svg>

          {/* Primary Metric Ring with radiant glow */}
          <svg className="w-16 h-16 transform -rotate-90" viewBox="0 0 70 70">
            <circle
              cx="35"
              cy="35"
              r={radius}
              stroke="#e2e8f0"
              className="dark:stroke-[#223229]"
              strokeWidth="5"
              fill="none"
            />
            <circle
              cx="35"
              cy="35"
              r={radius}
              stroke={color}
              strokeWidth="5"
              fill="none"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              className="transition-all duration-1000 ease-out"
              style={{ filter: `drop-shadow(0 0 5px ${color}80)` }}
            />
          </svg>
          <span className="text-xs font-black text-slate-900 dark:text-white absolute tracking-tight font-mono">
            {safeVal.toFixed(1)}%
          </span>
        </div>
        <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-800 dark:text-slate-200 block">
          {label}
        </span>
        {subtitle && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
            {subtitle}
          </span>
        )}
      </div>
    )
  }

  const reverifyPhotos = Array.isArray(patient.reverifyPhotos) ? patient.reverifyPhotos : []
  const reverifyNoteText = patient.reverifyNotes || patient.patientNotes || ''
  const showReverifyCard = Boolean(patient.reverificationRequested || reverifyPhotos.length > 0)
  const oldestVisit = scanHistory.length >= 2 ? scanHistory[scanHistory.length - 1] : null
  const latestVisit = scanHistory.length >= 1 ? scanHistory[0] : null
  const areaDeltaFromBaseline =
    oldestVisit && latestVisit
      ? Number((Number(latestVisit.woundAreaCm2 || 0) - Number(oldestVisit.woundAreaCm2 || 0)).toFixed(2))
      : null
  const sinbadDeltaFromBaseline =
    oldestVisit && latestVisit
      ? Number(latestVisit.calculatedSinbad || 0) - Number(oldestVisit.calculatedSinbad || 0)
      : null

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6 max-w-6xl mx-auto w-full">
      {isEditDemoOpen && canEditDemographics && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Patient Demographics"
          onClick={() => !demoSaving && closeEditDemo()}
          className="fixed inset-0 z-[100] fluid-modal-backdrop flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveDemographics}
            onClick={(e) => e.stopPropagation()}
            className="fluid-clinical-surface rounded-[24px] max-w-md w-full p-6 border border-white/70 shadow-[0_32px_80px_-18px_rgba(12,34,44,0.34)] space-y-3"
          >
            <h3 className="text-base font-extrabold text-[#12464e]">Edit Patient Demographics</h3>
            {demoError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                {demoError}
              </div>
            )}
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={demoForm.name}
                onChange={(e) => setDemoForm((p) => ({ ...p, name: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Age</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={demoForm.age}
                  onChange={(e) => setDemoForm((p) => ({ ...p, age: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Gender</label>
                <input
                  type="text"
                  value={demoForm.gender}
                  onChange={(e) => setDemoForm((p) => ({ ...p, gender: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Diabetes Type</label>
                <input
                  type="text"
                  value={demoForm.diabetesType}
                  onChange={(e) => setDemoForm((p) => ({ ...p, diabetesType: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">HbA1c %</label>
                <input
                  type="text"
                  value={demoForm.hba1c}
                  onChange={(e) => setDemoForm((p) => ({ ...p, hba1c: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Anatomical Site</label>
              <input
                type="text"
                value={demoForm.locationLabel}
                onChange={(e) => setDemoForm((p) => ({ ...p, locationLabel: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={demoSaving}
                onClick={closeEditDemo}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={demoSaving}
                className="px-4 py-2 rounded-xl bg-[#12464e] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {demoSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* ========================================================= */}
      {/* B.2: PATIENT RE-VERIFICATION REQUEST & EXTRA PHOTO ANGLES */}
      {/* ========================================================= */}
      {showReverifyCard && (
        <div className="w-full rounded-3xl p-4 md:p-5 bg-amber-50/95 dark:bg-amber-950/40 border-2 border-amber-300 dark:border-amber-700 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-amber-500 text-white">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-amber-950 dark:text-amber-100">
                  {patient.reverificationRequested
                    ? 'Patient Requested Manual Re-Verification'
                    : 'Patient-Submitted Additional Photo Angles'}
                </h3>
                <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                  {patient.reverificationRequested
                    ? 'Prior sign-off has been cleared. Review the patient notes/photos below and re-sign in Panel 2 to update their chart.'
                    : 'Archived extra clinical angles uploaded by the patient.'}
                </p>
              </div>
            </div>
            {patient.reverifyRequestedAt && (
              <span className="text-[10.5px] font-mono font-bold px-2.5 py-1 rounded-lg bg-amber-200/70 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200">
                Submitted {new Date(patient.reverifyRequestedAt).toLocaleString()}
              </span>
            )}
          </div>

          {reverifyNoteText && (
            <div className="p-3 rounded-2xl bg-white/90 dark:bg-[#141c17] border border-amber-200 dark:border-amber-800/60 text-xs text-slate-800 dark:text-slate-100 leading-relaxed">
              <span className="text-[10px] font-mono font-extrabold uppercase tracking-wider text-amber-700 dark:text-amber-400 block mb-1">
                Patient Clinical Note:
              </span>
              &ldquo;{reverifyNoteText}&rdquo;
            </div>
          )}

          {reverifyPhotos.length > 0 && (
            <div className="space-y-2">
              <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-amber-900 dark:text-amber-300 block">
                Additional Uploaded Angles ({reverifyPhotos.length}):
              </span>
              <div className="flex flex-wrap gap-2.5">
                {reverifyPhotos.map((ph, idx) => (
                  <button
                    key={ph.filename || idx}
                    type="button"
                    onClick={() => openReverifyLightbox(ph, idx)}
                    className="w-24 h-24 rounded-xl overflow-hidden border-2 border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 hover:scale-105 transition-transform cursor-pointer relative group"
                    title="Click to inspect full-resolution photo"
                  >
                    {ph.thumbnail ? (
                      <img src={ph.thumbnail} alt={`Re-verify angle ${idx + 1}`} className="w-full h-full object-contain bg-black" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-500 p-1 text-center">
                        Angle #{idx + 1}
                      </div>
                    )}
                    <span className="absolute bottom-1 right-1 text-[11px] font-bold px-1.5 py-0.5 rounded bg-black/75 text-white">
                      #{idx + 1}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Universal Full-Resolution Clinical Image Zoom Lightbox */}
      {zoomedPhoto && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={zoomedPhoto.title}
          className="fixed inset-0 z-[110] fluid-modal-backdrop-dark flex items-center justify-center p-4"
          onClick={closeZoomLightbox}
        >
          <div className="bg-white rounded-[24px] p-3.5 max-w-4xl w-full space-y-2.5 border border-white/80 shadow-[0_32px_80px_-18px_rgba(0,0,0,0.65)]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200 px-1">
              <span>{zoomedPhoto.title}</span>
              <button
                type="button"
                onClick={closeZoomLightbox}
                aria-label="Close full-resolution photo"
                className="px-3 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 cursor-pointer"
              >
                Close (Esc)
              </button>
            </div>
            {zoomedPhoto.src ? (
              <div className="relative w-full max-h-[78vh] rounded-xl bg-black flex items-center justify-center overflow-hidden">
                <img
                  src={zoomedPhoto.src}
                  alt={zoomedPhoto.title}
                  className="w-full max-h-[78vh] object-contain"
                />
                {zoomedPhoto.overlaySrc && (
                  <img
                    src={zoomedPhoto.overlaySrc}
                    alt={`${zoomedPhoto.title} overlay`}
                    className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                  />
                )}
              </div>
            ) : zoomedPhoto.failed ? (
              <div className="w-full h-64 rounded-xl bg-black flex items-center justify-center text-xs text-rose-400">
                Could not load full-resolution image. Please check your session and retry.
              </div>
            ) : (
              <div className="w-full h-64 rounded-xl bg-black flex items-center justify-center text-xs text-slate-400">
                Loading full-resolution image...
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* ========================================================= */}
      {/* B.1: LONGITUDINAL PATIENT SCAN HISTORY TIMELINE           */}
      {/* ========================================================= */}
      {(loadingHistory || scanHistory.length > 0) && (
        <div className="w-full spotlight-card glass-panel-luxury rounded-3xl p-4 md:p-5 shadow-xs flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
              <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#12464e] dark:text-white">
                Longitudinal Scan History ({scanHistory.length} {scanHistory.length === 1 ? 'Visit' : 'Visits'})
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono font-bold">
              {scanHistory.length >= 2 && !selectedHistoryVisit && (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-sans text-[10.5px]">
                  Click a prior visit to compare side-by-side
                </span>
              )}
              {areaDeltaFromBaseline !== null && (
                <span className={`px-2.5 py-0.5 rounded-full border ${
                  areaDeltaFromBaseline <= 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                }`}>
                  Area Δ vs Visit #1: {areaDeltaFromBaseline > 0 ? `+${areaDeltaFromBaseline}` : areaDeltaFromBaseline} cm²
                </span>
              )}
              {sinbadDeltaFromBaseline !== null && (
                <span className={`px-2.5 py-0.5 rounded-full border ${
                  sinbadDeltaFromBaseline <= 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                }`}>
                  SINBAD Δ: {sinbadDeltaFromBaseline > 0 ? `+${sinbadDeltaFromBaseline}` : sinbadDeltaFromBaseline}
                </span>
              )}
            </div>
          </div>

          {loadingHistory ? (
            <p className="text-xs text-slate-400">Loading scan history...</p>
          ) : (
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {scanHistory.map((visit, idx) => {
                const isSelected = selectedHistoryVisit
                  ? selectedHistoryVisit.assessmentId === visit.assessmentId
                  : idx === 0
                const vScore = Number(visit.calculatedSinbad ?? 0)
                const vArea = Number(visit.woundAreaCm2 ?? 0)
                return (
                  <button
                    key={visit.assessmentId || idx}
                    type="button"
                    onClick={() => setSelectedHistoryVisit(idx === 0 ? null : visit)}
                    className={`min-w-[180px] text-left p-3 rounded-2xl border transition-all cursor-pointer shrink-0 ${
                      isSelected
                        ? 'bg-[#12464e] text-white border-[#12464e] shadow-sm'
                        : 'bg-white/80 dark:bg-[#15221b] text-slate-800 dark:text-slate-100 border-[#12464e]/15 dark:border-[#223229] hover:border-[#12464e]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className={`text-[10px] font-mono font-extrabold uppercase ${isSelected ? 'text-[#aceba7]' : 'text-[#12464e] dark:text-[#aceba7]'}`}>
                        Visit #{visit.visitNumber || (scanHistory.length - idx)}{idx === 0 ? ' · Latest' : ''}
                      </span>
                      <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                        vScore >= 4
                          ? isSelected ? 'bg-rose-500/25 text-rose-200' : 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300'
                          : vScore >= 2
                          ? isSelected ? 'bg-amber-500/25 text-amber-200' : 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300'
                          : isSelected ? 'bg-emerald-500/25 text-emerald-200' : 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                      }`}>
                        {vScore}/6
                      </span>
                    </div>
                    <div className={`text-[11px] font-semibold ${isSelected ? 'text-white/90' : 'text-slate-600 dark:text-slate-300'}`}>
                      {visit.timestamp ? new Date(visit.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Recorded'}
                    </div>
                    <div className={`text-[11px] font-mono mt-1 ${isSelected ? 'text-white/80' : 'text-slate-500 dark:text-slate-400'}`}>
                      Area: {vArea.toFixed(2)} cm² · {visit.verifiedByDoctor ? 'MD Verified' : 'Pending'}
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          {selectedHistoryVisit && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#0e1612] border border-[#12464e]/20 dark:border-[#223229] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#12464e] dark:text-[#aceba7]">
                  Side-by-Side Wound Progression: Visit #{selectedHistoryVisit.visitNumber} vs Latest Scan
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedHistoryVisit(null)}
                  className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#12464e] text-white cursor-pointer"
                >
                  Close Comparison
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {/* Earlier Visit */}
                <div className="p-3 rounded-xl bg-white dark:bg-[#141c17] border border-slate-200 dark:border-[#223229] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-slate-700 dark:text-slate-200">
                      Visit #{selectedHistoryVisit.visitNumber}
                    </span>
                    <span className="text-[10.5px] font-mono text-slate-500">
                      {selectedHistoryVisit.timestamp ? new Date(selectedHistoryVisit.timestamp).toLocaleDateString() : 'Prior'}
                    </span>
                  </div>
                  {selectedHistoryVisit.originalImage && (
                    <img
                      src={selectedHistoryVisit.originalImage}
                      alt="Historical scan"
                      onClick={() => setZoomedPhoto({ title: `Visit #${selectedHistoryVisit.visitNumber} Scan`, src: selectedHistoryVisit.originalImage, isBlob: false })}
                      className="w-full h-44 rounded-xl object-contain bg-slate-950 border border-slate-200 dark:border-slate-700 cursor-zoom-in"
                    />
                  )}
                  <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                    <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-[#0e1612] text-center">
                      <div className="text-[11px] text-slate-500">SINBAD</div>
                      <strong>{selectedHistoryVisit.calculatedSinbad ?? 0}/6</strong>
                    </div>
                    <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-[#0e1612] text-center">
                      <div className="text-[11px] text-slate-500">AREA</div>
                      <strong>{Number(selectedHistoryVisit.woundAreaCm2 ?? 0).toFixed(2)} cm²</strong>
                    </div>
                    <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-[#0e1612] text-center">
                      <div className="text-[11px] text-slate-500">SIGNAL</div>
                      <strong>{Number(selectedHistoryVisit.infectionRiskPercent ?? 0).toFixed(0)}%</strong>
                    </div>
                  </div>
                  {selectedHistoryVisit.doctorVerificationNotes && (
                    <p className="text-slate-600 dark:text-slate-400 italic text-[11px]">
                      Note: &ldquo;{selectedHistoryVisit.doctorVerificationNotes}&rdquo;
                    </p>
                  )}
                </div>

                {/* Latest Scan */}
                <div className="p-3 rounded-xl bg-white dark:bg-[#141c17] border-2 border-[#12464e]/30 dark:border-[#aceba7]/35 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-[#12464e] dark:text-[#aceba7]">
                      Latest Visit (#{scanHistory.length})
                    </span>
                    <span className="text-[10.5px] font-mono text-slate-500">
                      {patient.timestamp ? new Date(patient.timestamp).toLocaleDateString() : 'Current'}
                    </span>
                  </div>
                  {rawImageSrc && (
                    <img
                      src={rawImageSrc}
                      alt="Latest scan"
                      onClick={() => openFullScanLightbox('Latest Patient Wound Scan', rawImageSrc, { fetchRawFullRes: true })}
                      className="w-full h-44 rounded-xl object-contain bg-slate-950 border border-slate-200 dark:border-slate-700 cursor-zoom-in"
                    />
                  )}
                  <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                    <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-[#0e1612] text-center">
                      <div className="text-[11px] text-slate-500">SINBAD</div>
                      <strong>{calculatedScore}/6</strong>
                    </div>
                    <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-[#0e1612] text-center">
                      <div className="text-[11px] text-slate-500">AREA</div>
                      <strong>{Number(patient.woundAreaCm2 ?? 0).toFixed(2)} cm²</strong>
                    </div>
                    <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-[#0e1612] text-center">
                      <div className="text-[11px] text-slate-500">SIGNAL</div>
                      <strong>{Number(patient.infectionRiskPercent ?? 0).toFixed(0)}%</strong>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono font-bold text-slate-600 dark:text-slate-300">
                    Area Change: {(Number(patient.woundAreaCm2 ?? 0) - Number(selectedHistoryVisit.woundAreaCm2 ?? 0)) > 0 ? '+' : ''}
                    {(Number(patient.woundAreaCm2 ?? 0) - Number(selectedHistoryVisit.woundAreaCm2 ?? 0)).toFixed(2)} cm²
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* PANEL 1: WOUND VISUALS & UNet++ SEGMENTATION INSPECTOR     */}
      {/* ========================================================= */}
      <div className="w-full spotlight-card glass-panel-luxury rounded-3xl p-5 md:p-6 shadow-xs flex flex-col gap-4">
        {/* Header with Mode Switcher (Single Line) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#12464e]/10 dark:border-[#223229] pb-3">
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/15 px-3 py-1 rounded-full border border-[#aceba7]/40">
              Panel 1
            </span>
            <h3 className="font-serif-luxury text-base md:text-lg font-normal text-[#12464e] dark:text-white">
              Wound Visuals, UNet++ Margins & ConvNeXt Grad-CAM
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 2-Way Diagnostic Layer Selector */}
            <div className="flex items-center bg-[#12464e]/5 dark:bg-[#15221b] p-1 rounded-2xl border border-[#12464e]/10 dark:border-[#223229]">
              <button
                onClick={() => setDiagnosticMode('gradcam')}
                className={`px-3 py-1 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer ${
                  diagnosticMode === 'gradcam'
                    ? 'bg-gradient-to-r from-rose-600 to-amber-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                }`}
              >
                <Flame className="w-3.5 h-3.5 text-amber-300" />
                <span>Grad-CAM</span>
              </button>
              <button
                onClick={() => setDiagnosticMode('unet')}
                className={`px-3 py-1 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer ${
                  diagnosticMode === 'unet'
                    ? 'bg-[#12464e] dark:bg-[#aceba7] text-white dark:text-[#0e120f] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                }`}
              >
                <Scan className="w-3.5 h-3.5" />
                <span>UNet++ Mask</span>
              </button>
            </div>

            {/* View Mode (Split vs Overlay) */}
            <div className="flex items-center bg-[#12464e]/5 dark:bg-[#15221b] p-1 rounded-2xl border border-[#12464e]/10 dark:border-[#223229]">
              <button
                onClick={() => setViewMode('split')}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-xl transition-all cursor-pointer ${
                  viewMode === 'split'
                    ? 'bg-slate-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Split
              </button>
              <button
                onClick={() => setViewMode('overlay')}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-xl transition-all cursor-pointer ${
                  viewMode === 'overlay'
                    ? 'bg-slate-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Overlay
              </button>
            </div>
          </div>
        </div>

        {/* Main Visuals + Controls Area */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Real Scanned Images & Overlay Visualizer */}
          <div className="lg:col-span-7 flex flex-col gap-3">
            {!rawImageSrc ? (
              <div className="w-full h-[260px] rounded-2xl bg-slate-100 dark:bg-[#111914] border border-dashed border-slate-300 dark:border-[#223229] flex flex-col items-center justify-center text-center p-6 gap-2">
                <Scan className="w-8 h-8 text-slate-400" />
                <p className="text-sm font-bold text-slate-700 dark:text-slate-200">No Clinical Photograph Attached</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                  This patient record does not contain a stored wound photograph. Upload a real clinical photo via Intake Assessment to run AI segmentation and Grad-CAM visualization.
                </p>
              </div>
            ) : diagnosticMode === 'gradcam' ? (
              /* GRAD-CAM SINGLE / SPLIT VIEW */
              viewMode === 'split' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {/* Clean Scan */}
                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 block text-center">
                      Original Macroscopic Scan
                    </span>
                    <div
                      onClick={() => openFullScanLightbox('Original Patient Wound Scan', rawImageSrc, { fetchRawFullRes: true })}
                      title="Click to zoom full resolution"
                      className="relative w-full aspect-square rounded-2xl bg-slate-950 overflow-hidden border border-slate-200 dark:border-[#223229] shadow-inner flex items-center justify-center group cursor-zoom-in"
                    >
                      <img
                        src={rawImageSrc}
                        alt="Original Patient Wound Scan"
                        className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                      <span className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/60 text-white opacity-80 group-hover:opacity-100">
                        <Maximize2 className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>

                  {/* ConvNeXt Grad-CAM Thermal Activation */}
                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-rose-600 dark:text-rose-400 block text-center">
                      Deep ConvNeXt-Tiny Heatmap
                    </span>
                    <div
                      onClick={() => openFullScanLightbox('Grad-CAM Activation Map', gradcamSrc || rawImageSrc)}
                      title="Click to zoom"
                      className="relative w-full aspect-square rounded-2xl bg-slate-950 overflow-hidden border-2 border-rose-500/50 shadow-lg shadow-rose-500/10 flex items-center justify-center group scanner-target cursor-zoom-in"
                    >
                      <img
                        src={rawImageSrc}
                        alt="Base Scan"
                        className="absolute inset-0 w-full h-full object-contain"
                      />
                      {showAiBoundary && gradcamSrc && (
                        <img
                          src={gradcamSrc}
                          alt="ConvNeXt Grad-CAM Overlay"
                          style={{ opacity: maskOpacity / 100 }}
                          className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-200 ${isPreBlendedGradcam ? '' : 'mix-blend-screen'}`}
                        />
                      )}

                      {/* Animated Hotspot Reticle — ONLY rendered when genuine backend coordinates exist */}
                      {showAiBoundary && hasRealHotspot && gradcamHotspot && (
                        <div
                          className="absolute pointer-events-none z-20 flex flex-col items-center justify-center transform -translate-x-1/2 -translate-y-1/2"
                          style={{
                            left: `${gradcamHotspot.normalized_x * 100}%`,
                            top: `${gradcamHotspot.normalized_y * 100}%`
                          }}
                        >
                          <span className="w-10 h-10 rounded-full border-2 border-rose-500 animate-ping absolute opacity-70" />
                          <span className="w-6 h-6 rounded-full border-2 border-amber-400 bg-rose-500/30 flex items-center justify-center shadow-lg">
                            <Crosshair className="w-3.5 h-3.5 text-white" />
                          </span>
                          <span className="mt-1 px-2 py-0.5 rounded-md bg-slate-950/95 text-[11px] font-mono font-bold text-amber-300 border border-amber-500/50 shadow-xl whitespace-nowrap">
                            Peak Focus: {gradcamPeak}% [{gradcamHotspot.x}, {gradcamHotspot.y}]
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                /* Grad-CAM Layered Single Inspector View (object-contain + click-to-zoom lightbox) */
                <div
                  onClick={() => openFullScanLightbox('Grad-CAM Activation Overlay', gradcamSrc || rawImageSrc)}
                  title="Click to inspect full resolution"
                  className="relative w-full h-[260px] md:h-[300px] rounded-2xl bg-slate-950 overflow-hidden border border-rose-500/40 shadow-inner flex items-center justify-center scanner-target cursor-zoom-in group"
                >
                  <img
                    src={rawImageSrc}
                    alt="Base Wound Scan"
                    className="absolute inset-0 w-full h-full object-contain"
                  />
                  {showAiBoundary && gradcamSrc && (
                    <img
                      src={gradcamSrc}
                      alt="Grad-CAM Thermal"
                      style={{ opacity: maskOpacity / 100 }}
                      className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-200 ${isPreBlendedGradcam ? '' : 'mix-blend-screen'}`}
                    />
                  )}
                  {showAiBoundary && hasRealHotspot && gradcamHotspot && (
                    <div
                      className="absolute pointer-events-none z-20 flex flex-col items-center justify-center transform -translate-x-1/2 -translate-y-1/2"
                      style={{
                        left: `${gradcamHotspot.normalized_x * 100}%`,
                        top: `${gradcamHotspot.normalized_y * 100}%`
                      }}
                    >
                      <span className="w-10 h-10 rounded-full border-2 border-rose-500 animate-ping absolute opacity-70" />
                      <span className="w-6 h-6 rounded-full border-2 border-amber-400 bg-rose-500/30 flex items-center justify-center shadow-lg">
                        <Crosshair className="w-3.5 h-3.5 text-white" />
                      </span>
                    </div>
                  )}
                  <span className="absolute top-3 left-3 p-1.5 rounded-lg bg-black/60 text-white opacity-80 group-hover:opacity-100 z-10">
                    <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                  <div className="absolute top-3 right-3 bg-slate-900/90 backdrop-blur-md text-amber-400 text-[10.5px] font-mono font-bold px-3 py-1 rounded-lg border border-amber-500/40 flex items-center gap-1.5 shadow-md z-10">
                    <Flame className="w-3 h-3 text-rose-500 animate-pulse" />
                    {gradcamSrc ? 'ConvNeXt Grad-CAM Active' : 'Grad-CAM Unavailable'}
                  </div>
                  {hasRealHotspot && gradcamHotspot && (
                    <div className="absolute bottom-3 left-3 bg-slate-900/90 backdrop-blur-md px-3 py-1.5 rounded-lg border border-rose-500/50 flex items-center gap-2 text-xs font-mono font-bold text-rose-300 shadow-xl z-10">
                      <Crosshair className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                      <span>Peak Activation: {gradcamPeak}% at ({gradcamHotspot.x}, {gradcamHotspot.y})</span>
                    </div>
                  )}
                </div>
              )
            ) : (
              /* UNET++ SPLIT / OVERLAY VIEW */
              viewMode === 'split' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 block text-center">
                      Original Scan
                    </span>
                    <div
                      onClick={() => openFullScanLightbox('Original Patient Wound Scan', rawImageSrc, { fetchRawFullRes: true })}
                      title="Click to zoom full resolution"
                      className="relative w-full aspect-square rounded-2xl bg-slate-950 overflow-hidden border border-slate-200 dark:border-[#223229] shadow-inner flex items-center justify-center group scanner-target cursor-zoom-in"
                    >
                      <img
                        src={rawImageSrc}
                        alt="Original Patient Wound Scan"
                        className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                      <span className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/60 text-white opacity-80 group-hover:opacity-100">
                        <Maximize2 className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#12464e] dark:text-[#aceba7] block text-center">
                      AI Label Overlap
                    </span>
                    <div
                      onClick={() => openFullScanLightbox('UNet++ Wound Margin Overlay', rawImageSrc, { fetchRawFullRes: true, overlaySrc: maskImageSrc })}
                      title="Click to zoom"
                      className="relative w-full aspect-square rounded-2xl bg-slate-950 overflow-hidden border-2 border-[#aceba7]/60 shadow-lg shadow-[#aceba7]/10 flex items-center justify-center group scanner-target cursor-zoom-in"
                    >
                      {showAiBoundary && <div className="laser-scanner-line" />}
                      <img
                        src={rawImageSrc}
                        alt="Base Scan"
                        className="absolute inset-0 w-full h-full object-contain"
                      />
                      {showAiBoundary && maskImageSrc && (
                        <img
                          src={maskImageSrc}
                          alt="UNet++ Segmentation Mask"
                          style={{ opacity: maskOpacity / 100 }}
                          className="absolute inset-0 w-full h-full object-contain transition-opacity duration-200 mix-blend-screen"
                        />
                      )}
                      <div className="absolute bottom-2.5 left-2.5 right-2.5 bg-slate-900/90 backdrop-blur-md px-3 py-1.5 rounded-xl border border-[#aceba7]/50 flex items-center justify-between text-[10px] font-mono font-bold text-[#aceba7] shadow-lg z-20">
                        <span>{isIntactSkin ? 'Intact Epithelium — 0.0 cm²' : `Area: ${patient.woundAreaCm2 ?? 0.0} cm²`}</span>
                        <span className={patient.arucoDetected ? 'text-white' : 'text-amber-300'}>
                          {patient.arucoDetected ? 'ArUco 25mm Calibrated' : 'Uncalibrated Scale Est.'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  onClick={() => openFullScanLightbox('UNet++ Wound Margin Overlay', rawImageSrc, { fetchRawFullRes: true, overlaySrc: maskImageSrc })}
                  title="Click to inspect full resolution"
                  className="relative w-full h-[260px] md:h-[300px] rounded-2xl bg-slate-950 overflow-hidden border border-[#aceba7]/40 shadow-inner flex items-center justify-center scanner-target cursor-zoom-in group"
                >
                  {showAiBoundary && <div className="laser-scanner-line" />}
                  <img
                    src={rawImageSrc}
                    alt="Base Wound Scan"
                    className="absolute inset-0 w-full h-full object-contain"
                  />
                  {showAiBoundary && maskImageSrc && (
                    <img
                      src={maskImageSrc}
                      alt="AI Mask Overlay"
                      style={{ opacity: maskOpacity / 100 }}
                      className="absolute inset-0 w-full h-full object-contain mix-blend-screen transition-opacity duration-200"
                    />
                  )}
                  <span className="absolute top-3 left-3 p-1.5 rounded-lg bg-black/60 text-white opacity-80 group-hover:opacity-100 z-10">
                    <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                  <div className="absolute top-3 right-3 bg-slate-900/90 backdrop-blur-md text-emerald-400 text-[10.5px] font-mono font-bold px-3 py-1 rounded-lg border border-emerald-500/40 flex items-center gap-1.5 shadow-md z-10">
                    <span className={`w-2 h-2 rounded-full ${patient.arucoDetected ? 'bg-emerald-400 animate-ping' : 'bg-amber-400'}`} />
                    {patient.arucoCalibration || 42.0} px/cm ({patient.arucoDetected ? 'ArUco Calibrated' : 'Uncalibrated Est.'})
                  </div>
                  {showAiBoundary && (
                    <div className="absolute bottom-3 left-3 bg-slate-900/90 backdrop-blur-md px-3 py-1.5 rounded-lg border border-teal-500/50 flex items-center gap-2 text-xs font-mono font-bold text-teal-300 shadow-xl z-10">
                      <Crosshair className="w-3.5 h-3.5 text-teal-400 animate-pulse" />
                      <span>
                        {isIntactSkin
                          ? 'Epithelium Intact (0.0 cm²)'
                          : `Area: ${patient.woundAreaCm2 ?? 0.0} cm² (${patient.arucoDetected ? 'ArUco Calibrated' : 'Uncalibrated Visual Estimate'})`}
                      </span>
                    </div>
                  )}
                </div>
              )
            )}
          </div>

          {/* Right Column: Margin Callouts, Grad-CAM Telemetry & Transparency Controls */}
          <div className="lg:col-span-5 flex flex-col gap-3">
            {/* AI Area & Grad-CAM Visual Attention Readout */}
            <div className="p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/80 flex items-center justify-between shadow-2xs">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wide text-[#0d9488] dark:text-teal-400 block">
                  {diagnosticMode === 'gradcam' ? 'Model Visual Attention Peak (Not Sepsis Assay)' : 'Segmented Wound Area'}
                </span>
                <div className="text-lg font-black text-slate-800 dark:text-slate-100 mt-0.5">
                  {diagnosticMode === 'gradcam' ? (
                    <span className={gradcamPeak > 70 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}>
                      {gradcamPeak}% <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">({gradcamPeak > 70 ? 'High Ulcer Focus' : gradcamPeak > 30 ? 'Moderate Visual Focus' : 'Low Visual Focus'})</span>
                    </span>
                  ) : (
                    <span>Area: <span className="text-[#0d9488] dark:text-teal-400">{patient.woundAreaCm2 ?? 0.0} cm²</span></span>
                  )}
                </div>
              </div>
            </div>

            {/* Grad-CAM Visual Attention Legend */}
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-1.5 shadow-2xs">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-rose-500" />
                  <span>Grad-CAM Saliency Map</span>
                </span>
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  {hasRealHotspot && gradcamHotspot
                    ? `Peak at [${gradcamHotspot.x}, ${gradcamHotspot.y}]`
                    : 'Not computed for this scan'}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-gradient-to-r from-blue-600 via-cyan-400 via-yellow-400 to-rose-600" />
              <div className="flex justify-between text-[9.5px] font-mono font-bold text-slate-500 dark:text-slate-400">
                <span>0.0 Low Focus</span>
                <span>0.5 Moderate</span>
                <span className="text-rose-500 font-black">1.0 High Attention</span>
              </div>
            </div>

            {/* Toggle Switch "Show AI Overlay" */}
            <div
              role="switch"
              aria-checked={showAiBoundary}
              tabIndex={0}
              onClick={() => setShowAiBoundary(!showAiBoundary)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setShowAiBoundary(!showAiBoundary)
                }
              }}
              className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-slate-300 dark:hover:border-slate-600 transition-all shadow-2xs focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <div className="flex items-center gap-2">
                <Scan className="w-4 h-4 text-[#0d9488] dark:text-teal-400" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  {diagnosticMode === 'gradcam' ? 'Show Grad-CAM Heatmap' : 'Show UNet++ Boundary'}
                </span>
              </div>

              {/* Switch UI */}
              <div className={`w-10 h-5.5 rounded-full transition-colors ${showAiBoundary ? 'bg-[#0d9488]' : 'bg-slate-300 dark:bg-slate-700'} relative p-0.5`}>
                <div className={`w-4.5 h-4.5 rounded-full bg-white shadow-xs transform transition-transform ${showAiBoundary ? 'translate-x-4.5' : 'translate-x-0'}`} />
              </div>
            </div>

            {/* Overlay Transparency Range Slider */}
            {showAiBoundary && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-1.5 shadow-2xs">
                <div className="flex justify-between text-xs font-bold text-slate-600 dark:text-slate-400">
                  <span>Overlay Transparency</span>
                  <span className="font-extrabold text-[#0d9488] dark:text-teal-400 tracking-tight">{maskOpacity}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={maskOpacity}
                  onChange={(e) => setMaskOpacity(Number(e.target.value))}
                  className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-[#0d9488]"
                />
              </div>
            )}

            {/* Direct jump to Panel 2 Clinical Override & Sign-Off (prevents premature sign-off before inspecting checkboxes) */}
            {verifySuccess || patient.verifiedStatus === 'Physician Verified' ? (
              <div className="w-full py-2.5 px-4 rounded-full text-xs font-bold bg-gradient-to-b from-emerald-50/95 to-teal-50/90 text-emerald-900 border border-emerald-300/75 shadow-[0_8px_20px_-10px_rgba(16,185,129,0.28),inset_0_1px_0_rgba(255,255,255,0.95)] flex items-center justify-center gap-2">
                <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <Check className="w-3 h-3" strokeWidth={3} />
                </span>
                <span>Assessment Verified &amp; Synced to Directive</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => document.getElementById('panel-2-clinical-override')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="w-full py-2.5 px-4 rounded-full text-xs font-bold bg-[#12464e] hover:bg-[#175761] text-white border border-[#12464e] shadow-[0_10px_24px_-10px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-[#aceba7]" />
                <span>Proceed to SINBAD Override &amp; Sign-Off (Panel 2)</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#aceba7]" />
              </button>
            )}
          </div>
        </div>

        {/* Clinical AI Diagnostics Row */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
          <div className="flex items-center gap-2 mb-3">
            <Sparkles className="w-4 h-4 text-[#0d9488] dark:text-teal-400" />
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Clinical AI Diagnostics
            </h4>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <CircularProgressGauge
              value={Number(patient.infectionRiskPercent ?? 0)}
              color="#f43f5e"
              label="Ulcer / Infection Signal"
              subtitle="Confirm Clinically"
            />
            <CircularProgressGauge
              value={Number(tissueBreakdown.slough ?? 0)}
              color="#eab308"
              label="Slough Tissue"
              subtitle={isIntactSkin ? "No Slough Detected" : hasTissueData ? "UNet++ Segmented" : "Not Analyzed"}
            />
            <CircularProgressGauge
              value={Number(tissueBreakdown.necrotic ?? 0)}
              color="#f43f5e"
              label="Necrotic Tissue"
              subtitle={isIntactSkin ? "No Necrosis Detected" : hasTissueData ? "UNet++ Segmented" : "Not Analyzed"}
            />
            <CircularProgressGauge
              value={isIntactSkin ? 100.0 : Number(tissueBreakdown.granulation ?? 0)}
              color="#10b981"
              label={isIntactSkin ? "Intact Epithelium" : "Granulation Tissue"}
              subtitle={isIntactSkin ? "Healthy Skin Barrier" : hasTissueData ? "Healthy Regrowth" : "Not Analyzed"}
            />
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* PANEL 2: CLINICAL OVERRIDE & HUMAN VALIDATION MANDATE     */}
      {/* ========================================================= */}
      <div id="panel-2-clinical-override" className="w-full spotlight-card glass-panel-luxury rounded-3xl p-5 md:p-6 shadow-xs flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-[#12464e]/10 dark:border-[#223229] pb-3">
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/15 px-3 py-1 rounded-full border border-[#aceba7]/40">
              Panel 2
            </span>
            <h3 className="font-serif-luxury text-base md:text-lg font-normal text-[#12464e] dark:text-white">
              Clinical Override & Human Validation
            </h3>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Section A: AI-Initialized Factors (Clinician-Overridable) */}
          <div className="lg:col-span-6 flex flex-col gap-2.5">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 block mb-0.5">
              AI-Initialized Factors (Click to Override Clinically):
            </span>

            <div className="space-y-2">
              {/* Factor 1: Area (Clinician Overridable) */}
              <div
                role="checkbox"
                aria-checked={verifiedArea}
                tabIndex={0}
                onClick={() => { isFormDirtyRef.current = true; setVerifiedArea(!verifiedArea) }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); isFormDirtyRef.current = true; setVerifiedArea(!verifiedArea) } }}
                className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-start justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                  verifiedArea
                    ? 'bg-[#aceba7]/15 dark:bg-[#aceba7]/10 border-[#aceba7]/60 dark:border-[#aceba7]/40 shadow-xs'
                    : 'bg-white/70 dark:bg-[#15221b] border-[#12464e]/10 dark:border-[#223229] hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5">
                    {verifiedArea ? (
                      <CheckSquare className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">
                      Wound Area ≥ 1.0 cm²
                    </span>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight">
                      AI Measured: {Number(patient.woundAreaCm2 ?? 0).toFixed(2)} cm²{patient.arucoDetected === false ? ' (Uncalibrated — verify with ruler)' : ' (ArUco Calibrated)'}
                    </p>
                  </div>
                </div>
                <span className={`text-[10.5px] font-bold font-mono px-2.5 py-0.5 rounded-lg shrink-0 ${
                  verifiedArea ? 'bg-[#12464e] text-white dark:bg-[#aceba7] dark:text-[#0e120f]' : 'bg-slate-200 dark:bg-[#223229] text-slate-600 dark:text-slate-300'
                }`}>
                  {verifiedArea ? '1 pt' : '0 pt'}
                </span>
              </div>

              {/* Factor 2: Clinical Bacterial Infection (Clinician Overridable) */}
              <div
                role="checkbox"
                aria-checked={verifiedBacterial}
                tabIndex={0}
                onClick={() => { isFormDirtyRef.current = true; setVerifiedBacterial(!verifiedBacterial) }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); isFormDirtyRef.current = true; setVerifiedBacterial(!verifiedBacterial) } }}
                className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-start justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                  verifiedBacterial
                    ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-400 dark:border-rose-800 shadow-xs'
                    : 'bg-white/70 dark:bg-[#15221b] border-[#12464e]/10 dark:border-[#223229] hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5">
                    {verifiedBacterial ? (
                      <CheckSquare className="w-4 h-4 text-[#f43f5e] dark:text-rose-400" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">
                      Clinical Bacterial Infection (IWGDF Criteria)
                    </span>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight">
                      Visual AI Signal: {Number(patient.infectionRiskPercent ?? 0).toFixed(1)}% · Confirm purulence, erythema, warmth, or odor
                    </p>
                  </div>
                </div>
                <span className={`text-[10.5px] font-bold font-mono px-2.5 py-0.5 rounded-lg shrink-0 ${
                  verifiedBacterial ? 'bg-[#f43f5e] text-white' : 'bg-slate-200 dark:bg-[#223229] text-slate-600 dark:text-slate-300'
                }`}>
                  {verifiedBacterial ? '1 pt' : '0 pt'}
                </span>
              </div>
            </div>
          </div>

          {/* Section B: Attending Physician Physical Validation */}
          <div className="lg:col-span-6 flex flex-col gap-2.5">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 block mb-0.5">
              Attending Physician Physical Validation:
            </span>

            <div className="space-y-2">
              {/* Checkbox 1: Probe to Bone (Depth) */}
              <div
                role="checkbox"
                aria-checked={probeToBoneDeep}
                tabIndex={0}
                onClick={() => { isFormDirtyRef.current = true; setProbeToBoneDeep(!probeToBoneDeep) }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); isFormDirtyRef.current = true; setProbeToBoneDeep(!probeToBoneDeep) } }}
                className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-start justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                  probeToBoneDeep
                    ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-400 dark:border-rose-800 shadow-xs'
                    : 'bg-white/70 dark:bg-[#15221b] border-[#12464e]/10 dark:border-[#223229] hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5">
                    {probeToBoneDeep ? (
                      <CheckSquare className="w-4 h-4 text-[#f43f5e] dark:text-rose-400" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">
                      Deep Ulcer (Probes to Bone / Capsule)
                    </span>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight">
                      Blunt metal probe reaches tendon, capsule, or hard bone
                    </p>
                  </div>
                </div>
                <span className={`text-[10.5px] font-bold font-mono px-2.5 py-0.5 rounded-lg ${
                  probeToBoneDeep ? 'bg-[#f43f5e] text-white' : 'bg-slate-200 dark:bg-[#223229] text-slate-600 dark:text-slate-300'
                }`}>
                  {probeToBoneDeep ? '1 pt' : '0 pt'}
                </span>
              </div>

              {/* Checkbox 2: Pedal Pulses (Ischemia) */}
              <div
                role="checkbox"
                aria-checked={pedalPulsesIschemia}
                tabIndex={0}
                onClick={() => { isFormDirtyRef.current = true; setPedalPulsesIschemia(!pedalPulsesIschemia) }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); isFormDirtyRef.current = true; setPedalPulsesIschemia(!pedalPulsesIschemia) } }}
                className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-start justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                  pedalPulsesIschemia
                    ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-400 dark:border-rose-800 shadow-xs'
                    : 'bg-white/70 dark:bg-[#15221b] border-[#12464e]/10 dark:border-[#223229] hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5">
                    {pedalPulsesIschemia ? (
                      <CheckSquare className="w-4 h-4 text-[#f43f5e] dark:text-rose-400" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">
                      Pedal Pulses (Ischemia / ABI &lt; 0.8)
                    </span>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight">
                      Absent DP/PT pulse on physical palpation
                    </p>
                  </div>
                </div>
                <span className={`text-[10.5px] font-bold font-mono px-2.5 py-0.5 rounded-lg ${
                  pedalPulsesIschemia ? 'bg-[#f43f5e] text-white' : 'bg-slate-200 dark:bg-[#223229] text-slate-600 dark:text-slate-300'
                }`}>
                  {pedalPulsesIschemia ? '1 pt' : '0 pt'}
                </span>
              </div>

              {/* Checkbox 3: Hindfoot / Midfoot Site */}
              <div
                role="checkbox"
                aria-checked={siteHindfoot}
                tabIndex={0}
                onClick={() => { isFormDirtyRef.current = true; setSiteHindfoot(!siteHindfoot) }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); isFormDirtyRef.current = true; setSiteHindfoot(!siteHindfoot) } }}
                className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-start justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                  siteHindfoot
                    ? 'bg-[#aceba7]/10 dark:bg-[#aceba7]/10 border-[#aceba7]/50 dark:border-[#aceba7]/40 shadow-xs'
                    : 'bg-white/70 dark:bg-[#15221b] border-[#12464e]/10 dark:border-[#223229] hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5">
                    {siteHindfoot ? (
                      <CheckSquare className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">
                      Hindfoot / Midfoot Location
                    </span>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight">
                      High pressure heel or midfoot Charcot site
                    </p>
                  </div>
                </div>
                <span className={`text-[10.5px] font-bold font-mono px-2.5 py-0.5 rounded-lg ${
                  siteHindfoot ? 'bg-[#12464e] text-white dark:bg-[#aceba7] dark:text-[#0e120f]' : 'bg-slate-200 dark:bg-[#223229] text-slate-600 dark:text-slate-300'
                }`}>
                  {siteHindfoot ? '1 pt' : '0 pt'}
                </span>
              </div>

              {/* Checkbox 4: Neuropathy (10g Monofilament) */}
              <div
                role="checkbox"
                aria-checked={patientAppNeuropathy}
                tabIndex={0}
                onClick={() => { isFormDirtyRef.current = true; setPatientAppNeuropathy(!patientAppNeuropathy) }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); isFormDirtyRef.current = true; setPatientAppNeuropathy(!patientAppNeuropathy) } }}
                className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-start justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                  patientAppNeuropathy
                    ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-400 dark:border-rose-800 shadow-xs'
                    : 'bg-white/70 dark:bg-[#15221b] border-[#12464e]/10 dark:border-[#223229] hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5">
                    {patientAppNeuropathy ? (
                      <CheckSquare className="w-4 h-4 text-[#f43f5e] dark:text-rose-400" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">
                      Neuropathy (10g Monofilament)
                    </span>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight">
                      Loss of protective sensation (LOPS)
                    </p>
                  </div>
                </div>
                <span className={`text-[10.5px] font-bold font-mono px-2.5 py-0.5 rounded-lg ${
                  patientAppNeuropathy ? 'bg-[#f43f5e] text-white' : 'bg-slate-200 dark:bg-[#223229] text-slate-600 dark:text-slate-300'
                }`}>
                  {patientAppNeuropathy ? '1 pt' : '0 pt'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* PANEL 1B: ATTENDING PHYSICIAN PRESCRIPTIONS & FOLLOW-UP   */}
      {/* ========================================================= */}
      <div className="w-full spotlight-card glass-panel-luxury rounded-3xl p-5 md:p-6 shadow-xs flex flex-col gap-4 border border-[#0d9488]/30 bg-white/80 dark:bg-[#121c16]/90">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#12464e]/10 dark:border-[#223229] pb-3">
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-teal-700 dark:text-[#aceba7] bg-[#aceba7]/20 px-3 py-1 rounded-full border border-[#aceba7]/50 flex items-center gap-1.5">
              <Stethoscope className="w-3.5 h-3.5" />
              <span>Clinical Directive</span>
            </span>
            <h3 className="font-serif-luxury text-base md:text-lg font-bold text-[#12464e] dark:text-white">
              Physician Assessment, Prescriptions & Patient Follow-up
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-teal-600 dark:text-teal-400 font-bold bg-teal-500/10 px-2.5 py-1 rounded-lg border border-teal-500/20 flex items-center gap-1">
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Synced to Mobile App</span>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Doctor Identity & Clinical Evaluation Notes */}
          <div className="lg:col-span-6 flex flex-col gap-4">
            {/* Attending Physician & Status Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1">
                  Attending Physician
                </label>
                <input
                  type="text"
                  readOnly
                  value={physicianName}
                  title="Signed-in clinician identity is set automatically on verification"
                  className="w-full text-xs font-bold px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#15221b] border border-slate-200 dark:border-[#223229] text-slate-700 dark:text-slate-200 focus:outline-none cursor-default"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1">
                  Clinical Status
                </label>
                <ClinicalSelect
                  size="sm"
                  value={reviewStatus}
                  onChange={(val) => {
                    isFormDirtyRef.current = true
                    setReviewStatus(val)
                  }}
                  options={[
                    { value: 'Reviewed & Clinical Directives Issued', label: 'Reviewed & Clinical Directives Issued' },
                    { value: 'Reviewed & Prescriptions Issued', label: 'Reviewed & Prescriptions Issued' },
                    { value: 'Urgent In-Person Escalation', label: 'Urgent In-Person Escalation Required' },
                    { value: 'Routine Home Care Approved', label: 'Routine Home Care Approved' },
                    { value: 'Wound Bed Debridement Indicated', label: 'Wound Bed Debridement Indicated' }
                  ]}
                  buttonClassName="bg-slate-50 dark:bg-[#15221b] font-bold py-2"
                />
              </div>
            </div>

            {/* Doctor Clinical Notes */}
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between mb-1">
                <span>Physician Notes & Clinical Instructions</span>
                <span className="text-[10px] text-teal-600 dark:text-teal-400 font-mono">Visible to Patient in App</span>
              </label>
              <textarea
                rows={4}
                value={doctorNotes}
                onChange={(e) => {
                  isFormDirtyRef.current = true
                  setDoctorNotes(e.target.value)
                }}
                placeholder="Enter clinical assessment, directives, and patient care guidance..."
                className="w-full text-xs font-normal p-3 rounded-xl bg-slate-50 dark:bg-[#15221b] border border-slate-200 dark:border-[#223229] text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-teal-500 leading-relaxed resize-none"
              />
            </div>

            {/* Editable Patient Precautions Checklist */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  Prescribed Precautions &amp; Home Foot-Care Regimen
                </label>
                <span className="text-[11px] font-mono text-slate-500">
                  {isIntactSkin ? 'Intact-Skin Regimen' : 'Ulcer Care Regimen'}
                </span>
              </div>
              <div className="space-y-2 bg-slate-50 dark:bg-[#15221b] p-3 rounded-2xl border border-slate-200 dark:border-[#223229]">
                {precautions.map((prec, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                    <input
                      type="text"
                      value={prec}
                      onChange={(e) => updatePrecaution(i, e.target.value)}
                      className="flex-1 bg-white dark:bg-[#0e1612] border border-slate-200 dark:border-[#223229] rounded-lg px-2.5 py-1 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-teal-500"
                    />
                    <button
                      type="button"
                      onClick={() => removePrecaution(i)}
                      aria-label="Remove precaution"
                      className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={newPrecautionText}
                    onChange={(e) => setNewPrecautionText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addPrecaution(newPrecautionText)
                      }
                    }}
                    placeholder="Add custom patient precaution..."
                    className="flex-1 text-xs px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#0e1612] border border-slate-200 dark:border-[#223229] text-slate-800 dark:text-white focus:outline-none focus:border-teal-500"
                  />
                  <button
                    type="button"
                    onClick={() => addPrecaution(newPrecautionText)}
                    className="px-3 py-1.5 rounded-lg bg-[#12464e] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Prescribed Medications & Follow-Up Callback */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-4">
            {/* Prescriptions Section */}
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between mb-1.5">
                <span className="flex items-center gap-1.5">
                  <Pill className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>Prescribed Medications & Wound Dressings</span>
                </span>
                <span className="text-[10px] font-mono text-slate-400">{prescriptions.length} items</span>
              </label>

              {/* Active Prescriptions Pills */}
              <div className="flex flex-wrap gap-1.5 mb-2.5 min-h-[48px] p-2.5 rounded-xl bg-slate-50 dark:bg-[#15221b] border border-slate-200 dark:border-[#223229]">
                {prescriptions.length === 0 ? (
                  <span className="text-xs text-slate-400 italic">No medications prescribed yet.</span>
                ) : (
                  prescriptions.map((med, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 shadow-2xs"
                    >
                      <span>{med}</span>
                      <button
                        type="button"
                        onClick={() => removePrescription(idx)}
                        className="text-slate-400 hover:text-rose-500 transition-colors cursor-pointer"
                        title="Remove medication"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))
                )}
              </div>

              {/* Quick Add Prescription Input */}
              <div className="flex gap-2 mb-2">
                <input
                  type="text"
                  value={newPrescriptionText}
                  onChange={(e) => setNewPrescriptionText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPrescription(newPrescriptionText); }}}
                  placeholder="Type custom medication or dosage..."
                  className="flex-1 text-xs px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#15221b] border border-slate-200 dark:border-[#223229] text-slate-800 dark:text-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                />
                <button
                  type="button"
                  onClick={() => addPrescription(newPrescriptionText)}
                  className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>

              {/* Quick Add Options (Clinician Must Verify Allergies & eGFR) */}
              <div className="flex flex-wrap gap-1.5 items-center">
                <span className="text-[10px] font-bold text-slate-400 uppercase mr-1">Quick Add (Verify Allergies/eGFR):</span>
                {[
                  'Sterile Saline Wound Cleansing',
                  'Non-Adherent Foam Dressing',
                  'Total Contact Offloading Boot',
                  'Custom Pressure-Relief Insoles',
                  'Targeted Antimicrobial (Per Culture/eGFR)'
                ].map((preset, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => addPrescription(preset)}
                    className="text-[10px] font-mono font-medium px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-teal-100 dark:hover:bg-teal-900/50 text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-300 transition-colors cursor-pointer border border-slate-200 dark:border-slate-700"
                  >
                    + {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Follow-Up / Call-Back Date Picker & Presets */}
            <div className="p-3.5 rounded-2xl bg-teal-50/60 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-800/60">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-extrabold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>Next Clinical Consultation / Call-Back Schedule</span>
                </span>
                <span className="text-[10.5px] font-mono font-bold text-teal-700 dark:text-teal-300 bg-teal-200/60 dark:bg-teal-900/60 px-2 py-0.5 rounded">
                  In {callBackDays} Days
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-3">
                <ClinicalDatePicker
                  min={localTodayIso}
                  value={followUpDate}
                  onChange={(nextVal) => {
                    isFormDirtyRef.current = true
                    setFollowUpDate(nextVal)
                    if (/^\d{4}-\d{2}-\d{2}$/.test(nextVal)) {
                      const todayStart = new Date()
                      todayStart.setHours(0, 0, 0, 0)
                      const targetStart = new Date(`${nextVal}T00:00:00`)
                      const diff = Math.max(0, Math.round((targetStart.getTime() - todayStart.getTime()) / 86400000))
                      if (Number.isFinite(diff)) setCallBackDays(diff)
                    }
                  }}
                  ariaLabel="Next clinical consultation date"
                  className="w-full sm:w-auto flex-1"
                />

                <div className="flex gap-1.5 w-full sm:w-auto">
                  {[
                    { label: '48h', days: 2 },
                    { label: '7 Days', days: 7 },
                    { label: '14 Days', days: 14 },
                    { label: '30 Days', days: 30 }
                  ].map((p, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setFollowUpPreset(p.days)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        callBackDays === p.days
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {verifyError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{verifyError}</span>
              </div>
            )}

            {isTriageNurse && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>Triage Nurse role: An attending physician or clinic admin must issue final clinical sign-off and prescriptions.</span>
              </div>
            )}

            {/* Direct Sign-Off Action Button in Panel */}
            <button
              onClick={handlePhysicianSignOff}
              disabled={isVerifying || verifySuccess || isTriageNurse}
              className={`w-full py-3 px-5 rounded-full text-[13px] font-bold tracking-tight transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed ${
                verifySuccess
                  ? 'bg-gradient-to-b from-emerald-50/95 to-teal-50/90 text-emerald-900 border border-emerald-300/80 shadow-[0_8px_20px_-10px_rgba(16,185,129,0.25),inset_0_1px_0_rgba(255,255,255,0.95)]'
                  : 'bg-gradient-to-b from-[#16555f] to-[#0f3d44] hover:from-[#1a626d] hover:to-[#12464e] text-white border border-[#12464e] shadow-[0_14px_28px_-10px_rgba(15,61,68,0.58),inset_0_1px_0_rgba(255,255,255,0.22)] fluid-pressable disabled:opacity-60'
              }`}
            >
              {verifySuccess ? (
                <>
                  <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3" strokeWidth={3} />
                  </span>
                  <span>Verified &amp; Synced to Patient Mobile App</span>
                </>
              ) : isVerifying ? (
                <span className="animate-pulse">Transmitting Clinical Directive to HIS &amp; Mobile...</span>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4 text-[#aceba7] shrink-0" />
                  <span>Physician Sign-Off &amp; Dispatch Prescriptions to Mobile</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* PANEL 3: AI METRICS, DYNAMIC 6-AXIS RADAR & TREATMENT     */}
      {/* ========================================================= */}
      <div className="w-full spotlight-card glass-panel-luxury rounded-3xl p-5 md:p-6 shadow-xs flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-[#12464e]/10 dark:border-[#223229] pb-3">
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/15 px-3 py-1 rounded-full border border-[#aceba7]/40">
              Panel 3
            </span>
            <h3 className="font-serif-luxury text-base md:text-lg font-normal text-[#12464e] dark:text-white">
              AI Metrics & 6-Axis Radar
            </h3>
          </div>
          <div className="px-3 py-1 rounded-full bg-[#aceba7]/15 font-bold text-[#12464e] dark:text-[#aceba7] text-xs border border-[#aceba7]/30">
            SINBAD: <strong className="text-sm font-mono font-black tracking-tight">{calculatedScore} / 6</strong>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          {/* Left Column: AI Statistics + Automated Treatment Protocol + Action Buttons */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-3.5 h-full">
            {/* Top: Wound Area & Infection Risk Metrics */}
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-[#15221b] border border-[#12464e]/10 dark:border-[#223229] shadow-2xs">
                <span className="text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 block">Wound Area</span>
                <div className="text-xl font-extrabold tracking-tight font-sans fluid-metric text-slate-900 dark:text-white mt-0.5">
                  {patient.woundAreaCm2 ?? 0.0} <span className="text-xs font-sans font-normal text-slate-500">cm²</span>
                </div>
                <span className="text-[11px] text-[#12464e] dark:text-[#aceba7] font-bold">UNet++ Segmentation</span>
              </div>

              <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-[#15221b] border border-[#12464e]/10 dark:border-[#223229] shadow-2xs">
                <span className="text-[10.5px] font-bold uppercase text-slate-500 dark:text-slate-400 block">Ulcer / Infection Signal</span>
                <div className="text-xl font-extrabold tracking-tight font-sans fluid-metric text-[#f43f5e] dark:text-rose-400 mt-0.5">
                  {Number(patient.infectionRiskPercent ?? 0).toFixed(1)}%
                </div>
                <span className="text-[10px] text-amber-700 dark:text-amber-400 font-bold">Visual Signal · Confirm Clinically</span>
              </div>
            </div>

            {/* Bottom: Action CTAs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                onClick={onOpenScribeModal}
                className="rounded-2xl py-2.5 px-3.5 text-xs font-bold fluid-pressable flex items-center justify-start sm:justify-center gap-2.5 cursor-pointer bg-white/85 hover:bg-white text-[#12464e] border border-[#12464e]/14 shadow-[0_8px_20px_-12px_rgba(12,46,58,0.18),inset_0_1px_0_rgba(255,255,255,0.95)]"
                title="Auto-draft editable SOAP progress note and discharge orders"
              >
                <span className="w-7 h-7 rounded-xl bg-sky-500/12 text-sky-700 flex items-center justify-center shrink-0">
                  <FileText className="w-3.5 h-3.5" />
                </span>
                <span>Draft SOAP &amp; Discharge Note</span>
              </button>

              <button
                onClick={onOpenFhirModal}
                className="rounded-2xl py-2.5 px-3.5 text-xs font-bold fluid-pressable flex items-center justify-start sm:justify-center gap-2.5 cursor-pointer bg-white/85 hover:bg-white text-[#12464e] border border-[#12464e]/14 shadow-[0_8px_20px_-12px_rgba(12,46,58,0.18),inset_0_1px_0_rgba(255,255,255,0.95)]"
                title="Export Standards-compliant HL7 FHIR Release 4 Document Bundle"
              >
                <span className="w-7 h-7 rounded-xl bg-teal-500/12 text-teal-700 flex items-center justify-center shrink-0">
                  <FileCode className="w-3.5 h-3.5" />
                </span>
                <span>Export HL7 / FHIR R4</span>
              </button>

              <button
                onClick={onOpenReportModal}
                className="rounded-2xl py-2.5 px-3.5 text-xs font-bold fluid-pressable flex items-center justify-start sm:justify-center gap-2.5 cursor-pointer bg-[#12464e] hover:bg-[#175761] text-white border border-[#12464e] shadow-[0_10px_24px_-10px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.2)]"
                title="View and Print Official Medical Diagnostic Report"
              >
                <span className="w-7 h-7 rounded-xl bg-[#aceba7]/18 text-[#aceba7] flex items-center justify-center shrink-0">
                  <FileText className="w-3.5 h-3.5" />
                </span>
                <span>Clinical Report</span>
              </button>

              <button
                onClick={onOpenReferralModal}
                className="rounded-2xl py-2.5 px-3.5 text-xs font-bold fluid-pressable flex items-center justify-start sm:justify-center gap-2.5 cursor-pointer bg-rose-50/90 hover:bg-rose-100/90 text-rose-800 border border-rose-200/85 shadow-[0_8px_20px_-12px_rgba(225,29,72,0.22),inset_0_1px_0_rgba(255,255,255,0.95)]"
              >
                <span className="w-7 h-7 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
                  <Siren className="w-3.5 h-3.5" />
                </span>
                <span>Vascular Directive</span>
              </button>
            </div>
          </div>

          {/* Right Column: Dynamic 6-Axis Radar Graph */}
          <div className="lg:col-span-6 flex flex-col justify-center">
            <div className="bg-white/70 dark:bg-[#15221b] rounded-2xl p-4 border border-[#12464e]/10 dark:border-[#223229] flex flex-col items-center shadow-2xs">
              <div className="w-full flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">6-Axis SINBAD Radar</span>
                <span className="text-[10px] font-mono text-[#12464e] dark:text-[#aceba7] font-bold bg-[#aceba7]/15 px-2 py-0.5 rounded-md">Live Synced</span>
              </div>

              {/* SVG 6-Axis Radar Polygon */}
              <div className="w-38 h-38 relative my-1">
                <svg className="w-full h-full" viewBox="0 0 200 200">
                  {/* Hexagon Grid Rings */}
                  {[0.33, 0.66, 1].map((scale, i) => (
                    <polygon
                      key={i}
                      points="100,20 170,60 170,140 100,180 30,140 30,60"
                      transform={`scale(${scale})`}
                      transformOrigin="100 100"
                      fill="none"
                      stroke="#cbd5e1"
                      className="dark:stroke-[#223229]"
                      strokeWidth="1"
                    />
                  ))}

                  {/* Radar Area Polygon */}
                  {(() => {
                    const s0 = (radarPoints[0].val || 20) / 100
                    const s1 = (radarPoints[1].val || 20) / 100
                    const s2 = (radarPoints[2].val || 20) / 100
                    const s3 = (radarPoints[3].val || 20) / 100
                    const s4 = (radarPoints[4].val || 20) / 100
                    const s5 = (radarPoints[5].val || 20) / 100

                    const p0 = `100,${100 - 80 * s0}`
                    const p1 = `${100 + 70 * s1},${100 - 40 * s1}`
                    const p2 = `${100 + 70 * s2},${100 + 40 * s2}`
                    const p3 = `100,${100 + 80 * s3}`
                    const p4 = `${100 - 70 * s4},${100 + 40 * s4}`
                    const p5 = `${100 - 70 * s5},${100 - 40 * s5}`

                    return (
                      <polygon
                        points={`${p0} ${p1} ${p2} ${p3} ${p4} ${p5}`}
                        fill="rgba(172, 235, 167, 0.45)"
                        stroke="#12464e"
                        className="dark:stroke-[#aceba7]"
                        strokeWidth="2.5"
                      />
                    )
                  })()}
                </svg>
              </div>

              {/* Mini Axis Breakdown Tags */}
              <div className="grid grid-cols-3 gap-1.5 text-[10px] text-center w-full font-mono font-bold mt-1">
                <span className={radarPoints[0].active ? 'text-[#f43f5e] dark:text-rose-400' : 'text-slate-400 dark:text-slate-600'}>Sepsis: {radarPoints[0].pt}</span>
                <span className={radarPoints[1].active ? 'text-[#f43f5e] dark:text-rose-400' : 'text-slate-400 dark:text-slate-600'}>Depth: {radarPoints[1].pt}</span>
                <span className={radarPoints[2].active ? 'text-[#12464e] dark:text-[#aceba7]' : 'text-slate-400 dark:text-slate-600'}>Area: {radarPoints[2].pt}</span>
                <span className={radarPoints[3].active ? 'text-[#f43f5e] dark:text-rose-400' : 'text-slate-400 dark:text-slate-600'}>Ischemia: {radarPoints[3].pt}</span>
                <span className={radarPoints[4].active ? 'text-[#12464e] dark:text-[#aceba7]' : 'text-slate-400 dark:text-slate-600'}>Site: {radarPoints[4].pt}</span>
                <span className={radarPoints[5].active ? 'text-[#12464e] dark:text-[#aceba7]' : 'text-slate-400 dark:text-slate-600'}>Neuro: {radarPoints[5].pt}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* PANEL 4: 3D VOLUMETRIC DEPTH ESTIMATE (2D VISUAL HEURISTIC) */}
      {/* ========================================================= */}
      <div id="panel-4-depth-metrology" className="w-full spotlight-card glass-panel-luxury rounded-3xl p-5 md:p-6 shadow-xs flex flex-col gap-4">
        {/* Panel 4 Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#12464e]/10 dark:border-[#223229] pb-3">
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/15 px-3 py-1 rounded-full border border-[#aceba7]/40">
              Panel 4
            </span>
            <h3 className="font-serif-luxury text-base md:text-lg font-normal text-[#12464e] dark:text-white">
              3D Depth Estimate (2D Visual Heuristic)
            </h3>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
            2D Visual Estimate — Not Hardware LiDAR
          </span>
        </div>

        {/* 2-Column Grid: Expanded 3D Canvas (Left - 8 cols) + Volumetric Cards & Transect Profile (Right - 4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left: Expanded Interactive 3D Crater Canvas (Lazy-loaded Three.js chunk) */}
          <div className="lg:col-span-8 flex flex-col gap-3 min-w-0">
            <Suspense
              fallback={
                <div className="w-full h-[360px] sm:h-[420px] rounded-3xl bg-slate-950 border border-slate-800 flex flex-col items-center justify-center gap-2 text-slate-300">
                  <Box className="w-7 h-7 text-teal-400 animate-pulse" />
                  <span className="text-xs font-mono font-bold">Loading 3D Depth Topology Viewer...</span>
                </div>
              }
            >
              <WoundDepthVisualizer3D
                meshData={mesh3d}
                maxDepthMm={maxDepthMm}
                meanDepthMm={meanDepthMm}
                woundVolumeCm3={woundVolumeCm3}
                depthClassification={depthClassification}
                isDeep={probeToBoneDeep || Boolean(patient.depthScore === 1)}
                depthVisualAlert={depthVisualAlert}
                calibrationPxPerCm={patient.arucoCalibration || 42.0}
                rawImageSrc={rawImageSrc}
                maskImageSrc={maskImageSrc}
                woundAreaCm2={areaVal}
                hotspot={gradcamHotspot}
                onProfileGenerated={setLiveTransectProfile}
              />
            </Suspense>
          </div>

          {/* Right: Volumetric Metrics Cards + 2D Cross-Sectional Transect Profile */}
          <div className="lg:col-span-4 flex flex-col justify-between gap-3.5 min-w-0 h-full">
            {/* Top Stat Cards: Estimated Volume & Depth (2D Heuristic) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
              <div className="p-3.5 rounded-2xl bg-white/80 dark:bg-[#15221b] border border-[#12464e]/10 dark:border-[#223229] shadow-2xs">
                <span className="text-[10px] font-extrabold uppercase text-slate-400 dark:text-slate-500 block">
                  Est. Volume (2D Heuristic)
                </span>
                <div className="text-2xl font-extrabold tracking-tight font-sans fluid-metric text-teal-600 dark:text-teal-400 mt-1">
                  {woundVolumeCm3} <span className="text-xs font-sans font-normal text-slate-500">cm³</span>
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 block">
                  Confirm depth clinically
                </span>
              </div>

              <div className="p-3.5 rounded-2xl bg-white/80 dark:bg-[#15221b] border border-[#12464e]/10 dark:border-[#223229] shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase text-slate-400 dark:text-slate-500">
                    Est. Max Depth
                  </span>
                  <span className={`text-[10.5px] font-sans font-bold tracking-wide px-1.5 py-0.5 rounded ${
                    probeToBoneDeep || patient.depthScore === 1
                      ? 'bg-rose-500/10 text-rose-600'
                      : depthVisualAlert || maxDepthMm >= 4.0
                      ? 'bg-amber-500/10 text-amber-700'
                      : 'bg-emerald-500/10 text-emerald-600'
                  }`}>
                    {probeToBoneDeep || patient.depthScore === 1
                      ? 'CONFIRMED DEEP'
                      : depthVisualAlert || maxDepthMm >= 4.0
                      ? '2D SHADING ALERT — CONFIRM'
                      : 'SHALLOW EST.'}
                  </span>
                </div>
                <div className="text-2xl font-extrabold tracking-tight font-sans fluid-metric text-[#f43f5e] dark:text-rose-400 mt-1">
                  {maxDepthMm} <span className="text-xs font-sans font-normal text-slate-500">mm</span>
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 block">
                  Est. mean: {meanDepthMm} mm (2D)
                </span>
              </div>
            </div>

            {/* Below Both: 2D Ulcer Crater Transect Profile (Flex-1 to fill space evenly) */}
            <div className="w-full flex-1 flex flex-col min-h-0">
              <CraterCrossSectionProfile
                profile={liveTransectProfile && liveTransectProfile.length > 0 ? liveTransectProfile : crossSectionProfile}
                maxDepthMm={maxDepthMm}
                isDeep={probeToBoneDeep || Boolean(patient.depthScore === 1)}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
