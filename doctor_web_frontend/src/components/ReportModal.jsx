import React, { useState, useEffect } from 'react'
import {
  X,
  Printer,
  Download,
  FileText,
  ShieldCheck,
  Stethoscope,
  HeartHandshake,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Pill,
  MapPin,
  Clock
} from 'lucide-react'
import Heal6Logo from './Heal6Logo'
import { fetchOfficialPdfLink } from '../services/api'

function formatName(name) {
  if (!name) return 'Patient'
  return String(name)
    .trim()
    .split(/\s+/)
    .map((w) => (w.includes('-') || w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ')
}

function formatLocation(loc) {
  if (!loc) return 'Plantar Foot'
  const raw = String(loc).replace(/_/g, ' ').trim()
  const lower = raw.toLowerCase()
  if (!raw || lower === 'none' || lower === 'n/a') return 'Plantar Foot'
  if (lower === 'forefoot') return 'Plantar Forefoot'
  if (lower === 'hindfoot') return 'Plantar Hindfoot'
  if (lower === 'midfoot') return 'Midfoot Arch'
  return raw
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function formatTriageLabel(str, score) {
  if (!str) {
    if (score >= 4) return 'Critical Priority'
    if (score >= 2) return 'Urgent Attention'
    return 'Routine Monitoring'
  }
  return String(str)
    .replace(/_/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

export default function ReportModal({
  isOpen,
  onClose,
  patient = {},
  loggedInDoctor,
  sinbadScore,
  woundArea,
  infectionRisk,
  triageLabel,
  healingTime
}) {
  const [viewPov, setViewPov] = useState('doctor') // 'doctor' | 'patient'
  const [downloadingPdf, setDownloadingPdf] = useState(false)
  const [pdfError, setPdfError] = useState('')

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || !patient) return null

  const handlePrint = () => {
    window.print()
  }

  const handleDownloadOfficialPdf = async () => {
    if (!patient?.reportNumber) {
      handlePrint()
      return
    }
    setPdfError('')
    setDownloadingPdf(true)
    // Open tab synchronously WITHOUT 'noopener' (passing 'noopener' always returns null per HTML spec!)
    const popup = window.open('about:blank', '_blank')
    if (popup) {
      try { popup.opener = null } catch { }
    }
    try {
      const pdfUrl = await fetchOfficialPdfLink(patient.reportNumber)
      if (!pdfUrl) throw new Error('Official PDF link was empty.')
      if (popup && !popup.closed) {
        popup.location.replace(pdfUrl)
      } else {
        // Fallback: trigger background download / new tab without ever navigating the clinician workstation away
        const link = document.createElement('a')
        link.href = pdfUrl
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.download = `Heal6_Report_${patient.reportNumber}.pdf`
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
      }
    } catch (err) {
      if (popup && !popup.closed) popup.close()
      setPdfError(err?.message || 'Could not download official server PDF. Use Print to save locally.')
    } finally {
      setDownloadingPdf(false)
    }
  }

  const actualScore = patient.calculatedSinbad ?? sinbadScore ?? 0
  const actualArea = Number(patient.woundAreaCm2 ?? woundArea ?? 0)
  const actualInfection = Number(patient.infectionRiskPercent ?? infectionRisk ?? 0)
  const actualSite = patient.siteScore ?? 0
  const actualIschemia = patient.ischemiaScore ?? 0
  const actualNeuropathy = patient.neuropathyScore ?? 0
  const actualBacterial =
    patient.bacterialScore !== undefined && patient.bacterialScore !== null
      ? Number(patient.bacterialScore)
      : (actualInfection >= 60 ? 1 : 0)
  const actualAreaScore =
    patient.areaScore !== undefined && patient.areaScore !== null
      ? Number(patient.areaScore)
      : (actualArea >= 1.0 ? 1 : 0)
  const actualDepth = patient.depthScore ?? 0
  const actualReportUuid = patient.reportNumber || `REP-${patient.id || 'CLINICAL'}`
  const displayName = formatName(patient.name)
  const displayLocation = formatLocation(patient.locationLabel)
  const displayTriage = formatTriageLabel(patient.triageLevel || triageLabel, actualScore)
  const displayHealing = patient.healingEstimateWeeks || healingTime || (actualScore >= 4 ? '12–16 Weeks' : actualScore >= 2 ? '6–10 Weeks' : '2–4 Weeks')

  // Exact tissue percentages using nullish coalescing (never turn 0% into 45%!)
  const tb = patient.tissueBreakdown || {}
  const granPct = Number(tb.granulation ?? 0)
  const sloughPct = Number(tb.slough ?? 0)
  const necrPct = Number(tb.necrotic ?? 0)
  const fmtPct = (v) => (Number.isInteger(v) ? `${v}` : v.toFixed(1).replace(/\.0$/, ''))

  const isCritical = actualScore >= 4
  const isModerate = actualScore >= 2 && actualScore < 4
  const isHighInfection = actualBacterial === 1

  const severityBadgeClass = isCritical
    ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
    : isModerate || isHighInfection
    ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
    : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'

  const hasTccContraindication = actualIschemia === 1 || isHighInfection || actualDepth === 1
  const clinicalPlanText =
    patient.doctorVerificationNotes ||
    (isCritical
      ? `Urgent multidisciplinary diabetic foot care recommended. Initiate ${
          hasTccContraindication
            ? 'removable knee-high pressure-offloading walker (non-removable TCC deferred due to ischemia/infection/deep tissue involvement)'
            : 'non-weight-bearing offloading (Total Contact Cast or knee-high walker)'
        }, deep tissue culture if infection suspected before broad-spectrum systemic antibiotics, and expedited vascular surgery evaluation.`
      : isModerate || isHighInfection
      ? 'Prompt outpatient wound clinic management advised. Prescribe targeted antimicrobial therapy if clinical infection is confirmed, moist wound-bed dressings, pressure-relieving footwear/offloading, and close glycemic optimization with 7-day reassessment.'
      : 'Routine preventative podiatric care and moist wound maintenance. Continue custom pressure-offloading footwear, daily foot self-inspection, and scheduled outpatient follow-up to confirm complete epithelialization.')

  const isPhysicianVerified = Boolean(patient.verifiedByDoctor)
  const prescriptionsList =
    Array.isArray(patient.prescriptions) && patient.prescriptions.length > 0
      ? patient.prescriptions
      : isPhysicianVerified
      ? ['No specific medications attached — follow physician written instructions above.']
      : ['Pending attending physician sign-off — no medications or prescriptions issued yet.']

  const patientPrecautions =
    Array.isArray(patient.precautions) && patient.precautions.length > 0
      ? patient.precautions
      : [
          'Never walk barefoot — even indoors or for short trips to the bathroom.',
          'Keep your dressing clean, dry, and intact; do not soak your foot in water.',
          'Check both feet every evening (or ask a family member) for new redness, swelling, or warmth.',
          'Keep your blood sugar well controlled to help the skin heal faster.'
        ]

  const followUpDisplay =
    patient.followUpDate ||
    (isCritical ? 'Within 48–72 hours (Urgent Clinic Review)' : isModerate || isHighInfection ? 'In 7 days' : 'In 14 days')

  const rawDateSrc = patient.timestamp || patient.generatedAt || patient.dateAssessed
  const parsedDate = rawDateSrc ? new Date(rawDateSrc) : new Date()
  const assessmentDate = (Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Clinical Assessment Report"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fadeIn print:static print:inset-auto print:bg-white print:p-0 print:block print:overflow-visible"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#0e1511] rounded-3xl max-w-3xl w-full border border-[#12464e]/15 dark:border-[#223229] shadow-2xl overflow-hidden flex flex-col my-6 max-h-[92vh] print:max-h-none print:my-0 print:rounded-none print:border-0 print:shadow-none print:overflow-visible print:max-w-none"
      >
        {/* Modal Toolbar with Doctor / Patient POV Switcher */}
        <div className="bg-[#12464e] dark:bg-[#0b130f] text-white px-5 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 shrink-0 print:hidden">
          <div className="flex items-center gap-2.5">
            <FileText className="w-4.5 h-4.5 text-[#aceba7]" />
            <span className="font-bold text-sm tracking-tight">Clinical Assessment Report</span>
          </div>

          {/* POV Toggle Pill */}
          <div className="flex items-center bg-black/25 p-1 rounded-xl border border-white/10">
            <button
              onClick={() => setViewPov('doctor')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                viewPov === 'doctor'
                  ? 'bg-[#aceba7] text-[#0f3d44] shadow-xs'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <Stethoscope className="w-3.5 h-3.5" />
              <span>Doctor Summary</span>
            </button>
            <button
              onClick={() => setViewPov('patient')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                viewPov === 'patient'
                  ? 'bg-[#aceba7] text-[#0f3d44] shadow-xs'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <HeartHandshake className="w-3.5 h-3.5" />
              <span>Patient Care Guide</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={handlePrint}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Print</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/15 text-white/70 hover:text-white transition-colors cursor-pointer"
              aria-label="Close report"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Printable Document Body */}
        <div
          id="printable-report"
          className="flex-1 overflow-y-auto print:overflow-visible p-6 sm:p-8 space-y-5 text-slate-800 dark:text-slate-200 text-xs bg-white dark:bg-[#0e1511]"
        >
          {/* Hospital Letterhead */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-5 border-slate-200 dark:border-[#223229]">
            <div>
              <Heal6Logo size="normal" />
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#12464e]/70 dark:text-[#aceba7]/70 mt-2">
                {viewPov === 'doctor'
                  ? 'Diabetic Foot & Wound Care Clinical Record'
                  : 'Your Personal Foot Care & Recovery Summary'}
              </p>
            </div>

            <div className="text-right space-y-0.5">
              <div className="text-xs font-bold text-slate-800 dark:text-white">
                Podiatry &amp; Endocrinology Wound Clinic
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Heal6 Clinical Care Network
              </div>
              <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 pt-1">
                {actualReportUuid} • {assessmentDate}
              </div>
            </div>
          </div>

          {/* Clinical Screening & Decision-Support Disclaimer Banner */}
          <div className="p-3.5 rounded-2xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-950 dark:text-amber-200 leading-relaxed flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong className="font-extrabold uppercase tracking-wider text-amber-900 dark:text-amber-300">
                {isPhysicianVerified
                  ? 'Clinical Screening & Decision-Support Record — Reviewed by Physician'
                  : 'Preliminary AI Screening Aid — Pending Physician Sign-Off (Not a Standalone Medical Diagnosis)'}
              </strong>
              <p className="mt-0.5">
                {viewPov === 'doctor'
                  ? 'Automated image segmentation, visual infection signals, and uncalibrated planimetry are clinical decision-support aids only. Confirm infection status, depth (probe-to-bone), pedal pulses, allergies, and renal function prior to ordering therapy.'
                  : 'This summary includes automated screening measurements and does not replace an in-person medical exam. Do not start or change medications without direct orders from your licensed physician.'}
              </p>
            </div>
          </div>

          {/* Patient Identification Strip */}
          <div className="bg-[#f6faf7] dark:bg-[#131d17] p-4 rounded-2xl border border-[#12464e]/12 dark:border-[#223229] grid grid-cols-2 sm:grid-cols-5 gap-3.5 items-center">
            <div>
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400">Patient</span>
              <p className="font-extrabold text-sm text-slate-900 dark:text-white mt-0.5">{displayName}</p>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400">MRN</span>
              <p className="font-mono font-bold text-slate-800 dark:text-slate-200 mt-0.5">{patient.id || 'N/A'}</p>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400">Age / Sex</span>
              <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                {patient.age ? `${patient.age}y` : 'Adult'} • {patient.gender || 'N/A'}
              </p>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400">Glycemic Profile</span>
              <p className="font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                HbA1c {patient.hba1c || 'Not Recorded'}
              </p>
            </div>
            <div className="sm:text-right">
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 block mb-1">Status</span>
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${severityBadgeClass}`}>
                {displayTriage}
              </span>
            </div>
          </div>

          {viewPov === 'doctor' ? (
            /* ==================== DOCTOR POV: CLINICAL RECORD ==================== */
            <>
              {/* 1. SINBAD Clinical Scoring Matrix */}
              <div className="border border-slate-200 dark:border-[#223229] rounded-2xl overflow-hidden">
                <div className="bg-[#f4f8f6] dark:bg-[#15221b] px-4 py-2.5 font-bold text-[#12464e] dark:text-[#aceba7] flex justify-between items-center border-b border-slate-200/80 dark:border-[#223229]">
                  <span>SINBAD Clinical Classification (IWGDF Standard)</span>
                  <span className="text-xs font-mono font-extrabold px-2.5 py-0.5 rounded-lg bg-white dark:bg-[#0e1511] border border-[#12464e]/15 dark:border-[#223229]">
                    Total: {actualScore} / 6
                  </span>
                </div>

                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 bg-white dark:bg-[#0e1511]">
                  {[
                    {
                      label: 'Ulcer Site',
                      value: actualSite === 1 ? `1 pt (${displayLocation})` : `0 pt (${displayLocation})`,
                      positive: actualSite === 1
                    },
                    {
                      label: 'Vascular / Ischemia',
                      value: actualIschemia === 1 ? '1 pt (Reduced Pedal Pulses)' : '0 pt (Pulses Intact)',
                      positive: actualIschemia === 1
                    },
                    {
                      label: 'Peripheral Neuropathy',
                      value: actualNeuropathy === 1 ? '1 pt (Loss of Protective Sensation)' : '0 pt (Sensation Intact)',
                      positive: actualNeuropathy === 1
                    },
                    {
                      label: 'Ulcer / Infection Signal',
                      value: `${actualBacterial === 1 ? '1 pt' : '0 pt'} (${actualBacterial === 1 ? 'Clinically / Visually Positive' : `${actualInfection.toFixed(0)}% Visual Signal`})`,
                      positive: actualBacterial === 1
                    },
                    {
                      label: 'Wound Surface Area',
                      value: `${actualAreaScore === 1 ? '1 pt' : '0 pt'} (${actualArea.toFixed(2)} cm²${patient.arucoDetected === false ? ' · Uncalibrated' : ''})`,
                      positive: actualAreaScore === 1
                    },
                    {
                      label: 'Tissue Depth',
                      value: actualDepth === 1 ? '1 pt (Muscle / Tendon / Bone)' : '0 pt (Superficial Dermis)',
                      positive: actualDepth === 1
                    }
                  ].map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center justify-between border-b pb-2 border-slate-100 dark:border-[#1c2a22]"
                    >
                      <span className="text-slate-600 dark:text-slate-400 font-medium">{row.label}</span>
                      <span
                        className={`font-bold ${
                          row.positive
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* 2. Wound Bed & Tissue Assessment (Clinician-facing, zero ML jargon) */}
              <div className="bg-slate-50/90 dark:bg-[#131d17] border border-slate-200 dark:border-[#223229] rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#12464e] dark:text-[#aceba7] flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5" />
                    Wound Bed Composition &amp; Planimetry
                  </span>
                  <div className="flex items-center gap-3 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    <span>
                      Area: <strong className="text-slate-900 dark:text-white">{actualArea.toFixed(2)} cm²</strong>
                    </span>
                    <span>•</span>
                    <span>
                      Est. Healing: <strong className="text-[#12464e] dark:text-[#aceba7]">{displayHealing}</strong>
                    </span>
                  </div>
                </div>

                {/* Clean 100%-normalized Tissue Bar */}
                <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 flex overflow-hidden">
                  <div style={{ width: `${granPct}%` }} className="bg-emerald-500 h-full" />
                  <div style={{ width: `${sloughPct}%` }} className="bg-amber-400 h-full" />
                  <div style={{ width: `${necrPct}%` }} className="bg-rose-600 h-full" />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Granulation: {fmtPct(granPct)}%
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    Fibrinous Slough: {fmtPct(sloughPct)}%
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-400">
                    <span className="w-2 h-2 rounded-full bg-rose-600" />
                    Necrotic / Eschar: {fmtPct(necrPct)}%
                  </span>
                </div>
              </div>

              {/* 3. Attending Physician Management Plan & Orders */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[#12464e]/[0.04] dark:bg-[#14231c] border border-[#12464e]/15 dark:border-[#24382d] rounded-2xl p-4 space-y-2">
                  <h4 className="font-bold text-[#12464e] dark:text-[#aceba7] flex items-center gap-1.5">
                    <Stethoscope className="w-3.5 h-3.5" />
                    Clinical Impression &amp; Action Plan
                  </h4>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{clinicalPlanText}</p>
                  <div className="pt-2 border-t border-[#12464e]/10 dark:border-white/10 flex items-center gap-1.5 text-[11px] font-semibold text-[#12464e] dark:text-[#aceba7]">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Follow-Up: {followUpDisplay}</span>
                  </div>
                </div>

                <div className="bg-white dark:bg-[#131d17] border border-slate-200 dark:border-[#223229] rounded-2xl p-4 space-y-2">
                  <h4 className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                    <Pill className="w-3.5 h-3.5 text-[#12464e] dark:text-[#aceba7]" />
                    Prescribed Medications &amp; Offloading
                  </h4>
                  <ul className="space-y-1.5 text-slate-700 dark:text-slate-300">
                    {prescriptionsList.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 leading-snug">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-[#aceba7] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          ) : (
            /* ==================== PATIENT POV: TAKE-HOME CARE GUIDE ==================== */
            <>
              {/* 1. Empathetic Plain-Language Summary */}
              <div className="bg-gradient-to-br from-[#f2f9f5] to-white dark:from-[#13221a] dark:to-[#0e1511] border border-[#12464e]/15 dark:border-[#24382d] rounded-2xl p-5 space-y-2">
                <h3 className="text-base font-extrabold text-[#12464e] dark:text-white">
                  Hello {displayName}, here is your foot checkup summary
                </h3>
                <p className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  {isCritical
                    ? 'Your foot ulcer needs prompt specialist care to protect your foot and prevent complications. Please follow every step below closely and attend your urgent follow-up visit.'
                    : isModerate || isHighInfection
                    ? 'Your foot wound requires active treatment and protection so it can heal safely. Taking your prescribed care steps every day and keeping pressure off the area will make a big difference.'
                    : 'Your foot checkup looks stable today. Continuing daily foot checks, protective footwear, and steady blood sugar control will help keep your skin healthy.'}
                </p>
              </div>

              {/* 2. What Your Doctor Found Today (3 Plain Cards) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#131d17] border border-slate-200/90 dark:border-[#223229] space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    Where &amp; How Big
                  </span>
                  <p className="text-sm font-extrabold text-[#12464e] dark:text-white">{displayLocation}</p>
                  <p className="text-[11.5px] text-slate-600 dark:text-slate-400">
                    Measured wound area is <strong>{actualArea.toFixed(2)} cm²</strong>.
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#131d17] border border-slate-200/90 dark:border-[#223229] space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    Infection Check
                  </span>
                  <p
                    className={`text-sm font-extrabold ${
                      isHighInfection ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {isHighInfection ? 'Needs Treatment' : 'Low Signs Today'}
                  </p>
                  <p className="text-[11.5px] text-slate-600 dark:text-slate-400">
                    {isHighInfection
                      ? 'Possible infection detected — take prescribed dressings/medicines on schedule.'
                      : 'No strong signs of active infection right now; keep the wound clean and covered.'}
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#131d17] border border-slate-200/90 dark:border-[#223229] space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    Expected Recovery
                  </span>
                  <p className="text-sm font-extrabold text-[#12464e] dark:text-[#aceba7]">{displayHealing}</p>
                  <p className="text-[11.5px] text-slate-600 dark:text-slate-400">
                    Next clinic checkup: <strong>{followUpDisplay}</strong>.
                  </p>
                </div>
              </div>

              {/* 3. Your Daily Care Checklist & Prescribed Supplies */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-white dark:bg-[#131d17] border border-slate-200 dark:border-[#223229] space-y-2.5">
                  <h4 className="font-bold text-[#12464e] dark:text-[#aceba7] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Your Daily Home Care Steps
                  </h4>
                  <ul className="space-y-2 text-slate-700 dark:text-slate-300">
                    {patientPrecautions.map((step, i) => (
                      <li key={i} className="flex items-start gap-2.5 leading-snug">
                        <span className="w-5 h-5 rounded-full bg-[#12464e]/10 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] font-bold text-[10.5px] flex items-center justify-center shrink-0">
                          {i + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="p-4 rounded-2xl bg-white dark:bg-[#131d17] border border-slate-200 dark:border-[#223229] space-y-2.5">
                  <h4 className="font-bold text-[#12464e] dark:text-[#aceba7] flex items-center gap-1.5">
                    <Pill className="w-4 h-4" />
                    Your Prescribed Dressings &amp; Medicines
                  </h4>
                  <ul className="space-y-2 text-slate-700 dark:text-slate-300">
                    {prescriptionsList.map((med, i) => (
                      <li key={i} className="flex items-start gap-2 leading-snug">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#12464e] dark:bg-[#aceba7] mt-1.5 shrink-0" />
                        <span>{med}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* 4. Urgent Warning Signs Box */}
              <div className="p-4 rounded-2xl bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900/70 space-y-2">
                <h4 className="font-extrabold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  Contact Your Doctor or Visit Urgent Care Immediately If You Notice:
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11.5px] text-rose-900/90 dark:text-rose-200/90">
                  <span>• Fever, chills, or feeling suddenly unwell</span>
                  <span>• Redness, warmth, or swelling spreading up the foot</span>
                  <span>• New foul-smelling or pus-like drainage</span>
                  <span>• Sudden worsening pain or dark/black skin changes</span>
                </div>
              </div>
            </>
          )}

          {/* Physician Sign-Off Footer */}
          <div className="pt-4 border-t border-slate-200 dark:border-[#223229] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#12464e]/8 dark:bg-[#182921] border border-[#12464e]/15 dark:border-[#283e32] flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-[#12464e] dark:text-[#aceba7]" />
              </div>
              <div>
                <p className="font-bold text-slate-900 dark:text-white">
                  {patient.physicianName || loggedInDoctor?.name || 'Attending Physician'}
                </p>
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  {loggedInDoctor?.department || 'Endocrinology & Diabetic Foot Specialist'}
                </p>
              </div>
            </div>

            <div className="text-right">
              <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 dark:text-[#aceba7]">
                <Clock className="w-3 h-3" />
                {patient.verifiedByDoctor ? 'Physician Signed & Verified' : 'Clinical Draft — Pending Sign-Off'}
              </span>
              <p className="text-[10px] font-mono text-slate-400 mt-0.5">Ref: {actualReportUuid}</p>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="bg-slate-50 dark:bg-[#131d17] px-6 py-3.5 border-t border-slate-200 dark:border-[#223229] flex flex-wrap items-center justify-between gap-2.5 shrink-0 print:hidden">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {pdfError ? (
              <span className="text-rose-600 dark:text-rose-400 font-semibold">{pdfError}</span>
            ) : (
              <span className="hidden sm:inline">
                {viewPov === 'doctor'
                  ? 'Formatted for EHR archival & specialist handoff'
                  : 'Plain-language handout ready to print for patient & family'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <button
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-200/60 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              Close
            </button>
            {patient.reportNumber && (
              <button
                type="button"
                disabled={downloadingPdf}
                onClick={handleDownloadOfficialPdf}
                className="px-4 py-2 text-xs font-bold text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/25 hover:bg-[#aceba7]/40 border border-[#12464e]/20 dark:border-[#aceba7]/30 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{downloadingPdf ? 'Fetching PDF...' : 'Download Official PDF'}</span>
              </button>
            )}
            <button
              onClick={handlePrint}
              className="px-5 py-2 text-xs font-bold text-white bg-[#12464e] hover:bg-[#175862] rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-4 h-4 text-[#aceba7]" />
              <span>{viewPov === 'doctor' ? 'Print Summary' : 'Print Patient Handout'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
