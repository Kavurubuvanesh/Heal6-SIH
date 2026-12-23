import React, { useState } from 'react'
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
  Clock,
  ShieldAlert
} from 'lucide-react'
import Heal6Logo from './Heal6Logo'
import { fetchOfficialPdfLink } from '../services/api'
import { FluidModal, FluidTabs } from './fluid'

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

function formatFollowUpDate(raw) {
  if (!raw) return ''
  const str = String(raw).trim()
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (isoMatch) {
    const [, y, m, d] = isoMatch
    const parsed = new Date(Number(y), Number(m) - 1, Number(d))
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      })
    }
  }
  return str
}

function formatHba1cDisplay(raw) {
  if (!raw) return 'Not Recorded'
  const str = String(raw).trim()
  if (!str || str.toLowerCase() === 'not recorded' || str.toLowerCase() === 'n/a') {
    return 'Not Recorded'
  }
  return str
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

  const safePatient = patient || {}

  const handlePrint = () => {
    window.print()
  }

  const handleDownloadOfficialPdf = async () => {
    if (!safePatient.reportNumber) {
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
      const pdfUrl = await fetchOfficialPdfLink(safePatient.reportNumber)
      if (!pdfUrl) throw new Error('Official PDF link was empty.')
      if (popup && !popup.closed) {
        popup.location.replace(pdfUrl)
      } else {
        // Fallback: trigger background download / new tab without ever navigating the clinician workstation away
        const link = document.createElement('a')
        link.href = pdfUrl
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.download = `Heal6_Report_${safePatient.reportNumber}.pdf`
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

  const actualScore = safePatient.calculatedSinbad ?? sinbadScore ?? 0
  const actualArea = Number(safePatient.woundAreaCm2 ?? woundArea ?? 0)
  const actualInfection = Number(safePatient.infectionRiskPercent ?? infectionRisk ?? 0)
  const actualSite = safePatient.siteScore ?? 0
  const actualIschemia = safePatient.ischemiaScore ?? 0
  const actualNeuropathy = safePatient.neuropathyScore ?? 0
  const actualBacterial =
    safePatient.bacterialScore !== undefined && safePatient.bacterialScore !== null
      ? Number(safePatient.bacterialScore)
      : (actualInfection >= 60 ? 1 : 0)
  const actualAreaScore =
    safePatient.areaScore !== undefined && safePatient.areaScore !== null
      ? Number(safePatient.areaScore)
      : (actualArea >= 1.0 ? 1 : 0)
  const actualDepth = safePatient.depthScore ?? 0
  const actualReportUuid = safePatient.reportNumber || `REP-${safePatient.id || 'CLINICAL'}`
  const displayName = formatName(safePatient.name)
  const displayLocation = formatLocation(safePatient.locationLabel)
  const displayTriage = formatTriageLabel(safePatient.triageLevel || triageLabel, actualScore)
  const displayHealing = safePatient.healingEstimateWeeks || healingTime || (actualScore >= 4 ? '12–16 Weeks' : actualScore >= 2 ? '6–10 Weeks' : '2–4 Weeks')
  const hba1cDisplay = formatHba1cDisplay(safePatient.hba1c)

  // Exact tissue percentages using nullish coalescing (never turn 0% into 45%!)
  const tb = safePatient.tissueBreakdown || {}
  const granPct = Number(tb.granulation ?? 0)
  const sloughPct = Number(tb.slough ?? 0)
  const necrPct = Number(tb.necrotic ?? 0)
  const fmtPct = (v) => (Number.isInteger(v) ? `${v}` : v.toFixed(1).replace(/\.0$/, ''))

  const isCritical = actualScore >= 4
  const isModerate = actualScore >= 2 && actualScore < 4
  const isHighInfection = actualBacterial === 1

  const severityBadgeClass = isCritical
    ? 'bg-rose-50 text-rose-700 border-rose-200/90'
    : isModerate || isHighInfection
    ? 'bg-amber-50 text-amber-800 border-amber-200/90'
    : 'bg-emerald-50 text-emerald-700 border-emerald-200/90'

  const severityDotClass = isCritical
    ? 'bg-rose-500'
    : isModerate || isHighInfection
    ? 'bg-amber-500'
    : 'bg-emerald-500'

  const hasTccContraindication = actualIschemia === 1 || isHighInfection || actualDepth === 1
  const clinicalPlanText =
    safePatient.doctorVerificationNotes ||
    (isCritical
      ? `Urgent multidisciplinary diabetic foot care recommended. Initiate ${
          hasTccContraindication
            ? 'removable knee-high pressure-offloading walker (non-removable TCC deferred due to ischemia/infection/deep tissue involvement)'
            : 'non-weight-bearing offloading (Total Contact Cast or knee-high walker)'
        }, deep tissue culture if infection suspected before broad-spectrum systemic antibiotics, and expedited vascular surgery evaluation.`
      : isModerate || isHighInfection
      ? 'Prompt outpatient wound clinic management advised. Prescribe targeted antimicrobial therapy if clinical infection is confirmed, moist wound-bed dressings, pressure-relieving footwear/offloading, and close glycemic optimization with 7-day reassessment.'
      : 'Routine preventative podiatric care and moist wound maintenance. Continue custom pressure-offloading footwear, daily foot self-inspection, and scheduled outpatient follow-up to confirm complete epithelialization.')

  const isPhysicianVerified = Boolean(safePatient.verifiedByDoctor)
  const prescriptionsList =
    Array.isArray(safePatient.prescriptions) && safePatient.prescriptions.length > 0
      ? safePatient.prescriptions
      : isPhysicianVerified
      ? ['No specific medications attached — follow physician written instructions above.']
      : ['Pending attending physician sign-off — no medications or prescriptions issued yet.']

  const patientPrecautions =
    Array.isArray(safePatient.precautions) && safePatient.precautions.length > 0
      ? safePatient.precautions
      : [
          'Never walk barefoot — even indoors or for short trips to the bathroom.',
          'Keep your dressing clean, dry, and intact; do not soak your foot in water.',
          'Check both feet every evening (or ask a family member) for new redness, swelling, or warmth.',
          'Keep your blood sugar well controlled to help the skin heal faster.'
        ]

  const rawFollowUp =
    safePatient.followUpDate ||
    (isCritical ? 'Within 48–72 hours (Urgent Clinic Review)' : isModerate || isHighInfection ? 'In 7 days' : 'In 14 days')
  const followUpDisplay = formatFollowUpDate(rawFollowUp)

  const rawDateSrc = safePatient.timestamp || safePatient.generatedAt || safePatient.dateAssessed
  const parsedDate = rawDateSrc ? new Date(rawDateSrc) : new Date()
  const assessmentDate = (Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })

  const sinbadCriteria = [
    {
      label: 'Ulcer Site',
      finding: displayLocation,
      points: actualSite === 1 ? 1 : 0
    },
    {
      label: 'Vascular / Ischemia',
      finding: actualIschemia === 1 ? 'Reduced Pedal Pulses' : 'Pulses Intact',
      points: actualIschemia === 1 ? 1 : 0
    },
    {
      label: 'Peripheral Neuropathy',
      finding: actualNeuropathy === 1 ? 'Loss of Protective Sensation' : 'Sensation Intact',
      points: actualNeuropathy === 1 ? 1 : 0
    },
    {
      label: 'Ulcer / Infection Signal',
      finding: actualBacterial === 1 ? 'Clinically / Visually Positive' : `${actualInfection.toFixed(0)}% Visual Signal`,
      points: actualBacterial === 1 ? 1 : 0
    },
    {
      label: 'Wound Surface Area',
      finding: `${actualArea.toFixed(2)} cm²${safePatient.arucoDetected === false ? ' · Uncalibrated' : ''}`,
      points: actualAreaScore === 1 ? 1 : 0
    },
    {
      label: 'Tissue Depth',
      finding: actualDepth === 1 ? 'Muscle / Tendon / Bone' : 'Superficial Dermis',
      points: actualDepth === 1 ? 1 : 0
    }
  ]

  return (
    <FluidModal
      isOpen={Boolean(isOpen && patient)}
      onClose={onClose}
      maxWidthClass="max-w-3xl"
      ariaLabel="Clinical Assessment Report"
      backdropClassName="print:static print:inset-auto print:bg-white print:p-0 print:block print:overflow-visible"
      panelClassName="rounded-[28px] max-h-[92vh] flex flex-col my-6 bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900 print:max-h-none print:my-0 print:rounded-none print:border-0 print:shadow-none print:overflow-visible print:max-w-none print:bg-white print:backdrop-blur-none print:!transform-none"
    >
      {/* Luminous Light-Glass Header (hidden in print) */}
      <div className="bg-gradient-to-b from-[#edf7f6]/95 via-[#f4faf9]/90 to-white/95 backdrop-blur-xl px-6 py-4 border-b border-[#12464e]/[0.09] shrink-0 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#16555f] to-[#0f3d44] text-[#aceba7] shadow-[0_8px_20px_-8px_rgba(15,61,68,0.55),inset_0_1px_0_rgba(255,255,255,0.22)] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[15.5px] font-extrabold text-[#0f3d44] tracking-[-0.015em] leading-snug">
                Clinical Assessment Report
              </h3>
              <p className="text-[12px] text-slate-500 font-medium mt-0.5 fluid-metric">
                <span className="font-mono text-[11px]">{actualReportUuid}</span> · {assessmentDate}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 ml-auto">
            <FluidTabs
              layoutId="report-pov-tabs"
              tone="teal"
              size="sm"
              activeId={viewPov}
              onChange={setViewPov}
              ariaLabel="Report audience view"
              tabs={[
                { id: 'doctor', label: 'Doctor Summary', icon: Stethoscope },
                { id: 'patient', label: 'Patient Care Guide', icon: HeartHandshake }
              ]}
            />
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-[#12464e]/[0.06] hover:bg-[#12464e]/[0.12] text-[#0f3d44]/75 hover:text-[#0f3d44] flex items-center justify-center transition-colors shrink-0 fluid-pressable cursor-pointer"
              aria-label="Close report"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Printable Document Body */}
      <div
        id="printable-report"
        className="flex-1 overflow-y-auto print:overflow-visible p-6 sm:p-8 space-y-5 text-slate-800 text-xs bg-white"
      >
        {/* Hospital Letterhead */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-5 border-[#12464e]/10">
          <div>
            <Heal6Logo size="normal" />
            <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#12464e]/70 mt-2">
              {viewPov === 'doctor'
                ? 'Diabetic Foot & Wound Care Clinical Record'
                : 'Your Personal Foot Care & Recovery Summary'}
            </p>
          </div>

          <div className="text-right space-y-1">
            <div className="text-[13px] font-extrabold text-[#0f3d44]">
              Podiatry &amp; Endocrinology Wound Clinic
            </div>
            <div className="text-[11.5px] text-slate-500 font-medium">
              Heal6 Clinical Care Network
            </div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 bg-[#f6fbfa] px-2.5 py-0.5 rounded-full border border-[#12464e]/10 fluid-metric">
              <span className="font-mono">{actualReportUuid}</span>
              <span className="text-slate-300">·</span>
              <span>{assessmentDate}</span>
            </div>
          </div>
        </div>

        {/* Clinical Screening & Decision-Support Disclaimer Banner */}
        <div className="px-4 py-3 rounded-2xl bg-amber-50/75 border border-amber-200/80 text-[11.5px] text-amber-950 leading-relaxed flex items-start gap-3">
          <div className="w-7 h-7 rounded-full bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
            <AlertTriangle className="w-3.5 h-3.5" />
          </div>
          <div>
            <strong className="font-extrabold uppercase tracking-[0.04em] text-amber-900 text-[11px] block">
              {isPhysicianVerified
                ? 'Clinical Screening & Decision-Support Record — Reviewed by Physician'
                : 'Preliminary AI Screening Aid — Pending Physician Sign-Off (Not a Standalone Medical Diagnosis)'}
            </strong>
            <p className="mt-0.5 text-amber-900/85">
              {viewPov === 'doctor'
                ? 'Automated image segmentation, visual infection signals, and uncalibrated planimetry are clinical decision-support aids only. Confirm infection status, depth (probe-to-bone), pedal pulses, allergies, and renal function prior to ordering therapy.'
                : 'This summary includes automated screening measurements and does not replace an in-person medical exam. Do not start or change medications without direct orders from your licensed physician.'}
            </p>
          </div>
        </div>

        {/* Patient Identification Strip */}
        <div className="bg-[#f6fbfa] p-4 rounded-2xl border border-[#12464e]/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-3 flex-1 min-w-0">
            <div className="min-w-0">
              <span className="text-[10.5px] uppercase tracking-[0.08em] font-bold text-slate-500 block">Patient</span>
              <p className="font-extrabold text-[14px] text-[#0f3d44] mt-0.5 truncate">{displayName}</p>
            </div>
            <div className="min-w-0">
              <span className="text-[10.5px] uppercase tracking-[0.08em] font-bold text-slate-500 block">MRN</span>
              <p className="font-mono font-bold text-[12px] text-slate-800 mt-0.5 truncate">{safePatient.id || 'N/A'}</p>
            </div>
            <div>
              <span className="text-[10.5px] uppercase tracking-[0.08em] font-bold text-slate-500 block">Age / Sex</span>
              <p className="font-semibold text-[12.5px] text-slate-800 mt-0.5 fluid-metric">
                {safePatient.age ? `${safePatient.age}y` : 'Adult'} · {safePatient.gender || 'N/A'}
              </p>
            </div>
            <div>
              <span className="text-[10.5px] uppercase tracking-[0.08em] font-bold text-slate-500 block">Glycemic Profile</span>
              <p className={`font-bold text-[12.5px] mt-0.5 fluid-metric ${hba1cDisplay === 'Not Recorded' ? 'text-amber-700' : 'text-[#0f3d44]'}`}>
                HbA1c {hba1cDisplay}
              </p>
            </div>
          </div>

          <div className="shrink-0 sm:pl-4 sm:border-l sm:border-[#12464e]/10 flex flex-col sm:items-end justify-center gap-1">
            <span className="text-[10.5px] uppercase tracking-[0.08em] font-bold text-slate-500">Status</span>
            <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] font-bold border whitespace-nowrap ${severityBadgeClass}`}>
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${severityDotClass}`} />
              {displayTriage}
            </span>
          </div>
        </div>

        {viewPov === 'doctor' ? (
          /* ==================== DOCTOR POV: CLINICAL RECORD ==================== */
          <>
            {/* 1. SINBAD Clinical Scoring Matrix */}
            <div className="border border-[#12464e]/12 rounded-2xl overflow-hidden bg-white shadow-[0_6px_18px_-12px_rgba(15,42,54,0.10)]">
              <div className="bg-gradient-to-r from-[#f3f9f8] to-[#f8fcfb] px-4.5 py-3 font-extrabold text-[13px] text-[#0f3d44] flex justify-between items-center border-b border-[#12464e]/10">
                <span>SINBAD Clinical Classification (IWGDF Standard)</span>
                <span className="rounded-full bg-[#12464e] text-white px-3 py-1 text-xs font-extrabold fluid-metric shadow-[0_4px_12px_-6px_rgba(18,70,78,0.5)]">
                  Total: {actualScore} / 6
                </span>
              </div>

              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-white">
                {sinbadCriteria.map((item) => {
                  const positive = item.points === 1
                  return (
                    <div
                      key={item.label}
                      className={`rounded-xl border px-3.5 py-2.5 flex items-start justify-between gap-3 ${
                        positive
                          ? 'bg-rose-50/55 border-rose-200/80'
                          : 'bg-[#f8fbfa] border-[#12464e]/[0.08]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-500 leading-tight">{item.label}</div>
                        <div className={`text-[12.5px] font-bold mt-0.5 leading-snug ${positive ? 'text-rose-800' : 'text-[#0f3d44]'}`}>
                          {item.finding}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 whitespace-nowrap fluid-metric px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border mt-0.5 ${
                          positive
                            ? 'bg-rose-100/90 text-rose-700 border-rose-200'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        {positive ? '+1 pt' : '0 pt'}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* 2. Wound Bed & Tissue Assessment */}
            <div className="bg-[#f8fbfa] border border-[#12464e]/10 rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <span className="font-extrabold text-[13px] text-[#0f3d44] flex items-center gap-2">
                  <span className="w-7 h-7 rounded-xl bg-[#e7f3f2] text-[#12464e] flex items-center justify-center shrink-0">
                    <MapPin className="w-3.5 h-3.5" />
                  </span>
                  Wound Bed Composition &amp; Planimetry
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-[#12464e]/12 text-[11.5px] font-sans fluid-metric text-slate-600">
                    <span>Area:</span>
                    <strong className="text-[#0f3d44] font-extrabold">{actualArea.toFixed(2)} cm²</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-[#12464e]/12 text-[11.5px] font-sans fluid-metric text-slate-600">
                    <span>Est. Healing:</span>
                    <strong className="text-[#0f3d44] font-extrabold">{displayHealing}</strong>
                  </span>
                </div>
              </div>

              {/* Clean 100%-normalized Tissue Bar */}
              <div className="w-full h-3 rounded-full bg-slate-200/80 flex overflow-hidden shadow-[inset_0_1px_2px_rgba(15,42,54,0.08)]">
                <div style={{ width: `${granPct}%` }} className="bg-emerald-500 h-full" />
                <div style={{ width: `${sloughPct}%` }} className="bg-amber-400 h-full" />
                <div style={{ width: `${necrPct}%` }} className="bg-rose-500 h-full" />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-white border border-emerald-200/70 px-3 py-2 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-emerald-800">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                    Granulation
                  </span>
                  <span className="font-sans fluid-metric text-[13px] font-extrabold text-emerald-700">{fmtPct(granPct)}%</span>
                </div>
                <div className="rounded-xl bg-white border border-amber-200/75 px-3 py-2 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-amber-800">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                    Fibrinous Slough
                  </span>
                  <span className="font-sans fluid-metric text-[13px] font-extrabold text-amber-700">{fmtPct(sloughPct)}%</span>
                </div>
                <div className="rounded-xl bg-white border border-rose-200/75 px-3 py-2 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-rose-800">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                    Necrotic / Eschar
                  </span>
                  <span className="font-sans fluid-metric text-[13px] font-extrabold text-rose-700">{fmtPct(necrPct)}%</span>
                </div>
              </div>
            </div>

            {/* 3. Attending Physician Management Plan & Orders */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-gradient-to-br from-[#f2f9f8] to-white border border-[#12464e]/14 rounded-2xl p-4.5 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-2">
                  <h4 className="font-extrabold text-[13px] text-[#0f3d44] flex items-center gap-2">
                    <span className="w-7 h-7 rounded-xl bg-[#12464e]/10 text-[#12464e] flex items-center justify-center shrink-0">
                      <Stethoscope className="w-3.5 h-3.5" />
                    </span>
                    Clinical Impression &amp; Action Plan
                  </h4>
                  <p className="text-[12.5px] text-slate-700 leading-relaxed">{clinicalPlanText}</p>
                </div>
                <div className="pt-2.5 border-t border-[#12464e]/10 flex items-center gap-2 text-[11.5px] font-bold text-[#0f3d44]">
                  <Calendar className="w-3.5 h-3.5 text-[#12464e]" />
                  <span>Follow-Up: {followUpDisplay}</span>
                </div>
              </div>

              <div className="bg-white border border-[#12464e]/12 rounded-2xl p-4.5 space-y-2.5 shadow-[0_6px_18px_-12px_rgba(15,42,54,0.08)]">
                <h4 className="font-extrabold text-[13px] text-[#0f3d44] flex items-center gap-2">
                  <span className="w-7 h-7 rounded-xl bg-[#edf6f5] text-[#12464e] flex items-center justify-center shrink-0">
                    <Pill className="w-3.5 h-3.5" />
                  </span>
                  Prescribed Medications &amp; Offloading
                </h4>
                <ul className="space-y-2 text-[12.5px] text-slate-700">
                  {prescriptionsList.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2.5 leading-snug">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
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
            <div className="bg-gradient-to-br from-[#eef8f5] via-[#f6fbfa] to-white border border-[#12464e]/14 rounded-2xl p-5 flex items-start gap-4">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#16555f] to-[#0f3d44] text-[#aceba7] shadow-[0_8px_18px_-8px_rgba(15,61,68,0.45)] flex items-center justify-center shrink-0">
                <HeartHandshake className="w-5.5 h-5.5" />
              </div>
              <div className="space-y-1.5 min-w-0">
                <h3 className="text-[16px] font-extrabold text-[#0f3d44] tracking-[-0.015em]">
                  Hello {displayName}, here is your foot checkup summary
                </h3>
                <p className="text-[13px] text-slate-700 leading-relaxed">
                  {isCritical
                    ? 'Your foot ulcer needs prompt specialist care to protect your foot and prevent complications. Please follow every step below closely and attend your urgent follow-up visit.'
                    : isModerate || isHighInfection
                    ? 'Your foot wound requires active treatment and protection so it can heal safely. Taking your prescribed care steps every day and keeping pressure off the area will make a big difference.'
                    : 'Your foot checkup looks stable today. Continuing daily foot checks, protective footwear, and steady blood sugar control will help keep your skin healthy.'}
                </p>
              </div>
            </div>

            {/* 2. What Your Doctor Found Today (3 Upgraded Summary Cards) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="p-4 rounded-2xl bg-[#f8fbfa] border border-[#12464e]/10 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-[#e6f3f2] text-[#12464e] flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <span className="text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-slate-500">
                    Where &amp; How Big
                  </span>
                </div>
                <p className="text-[14.5px] font-extrabold text-[#0f3d44]">{displayLocation}</p>
                <p className="text-[12px] text-slate-600 leading-snug">
                  Measured wound area is <strong className="font-sans fluid-metric text-[#0f3d44]">{actualArea.toFixed(2)} cm²</strong>.
                </p>
              </div>

              <div className={`p-4 rounded-2xl border space-y-2 ${isHighInfection ? 'bg-rose-50/50 border-rose-200/80' : 'bg-emerald-50/50 border-emerald-200/80'}`}>
                <div className="flex items-center gap-2">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${isHighInfection ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-700'}`}>
                    {isHighInfection ? <ShieldAlert className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
                  </div>
                  <span className="text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-slate-500">
                    Infection Check
                  </span>
                </div>
                <p className={`text-[14.5px] font-extrabold ${isHighInfection ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {isHighInfection ? 'Needs Treatment' : 'Low Signs Today'}
                </p>
                <p className="text-[12px] text-slate-600 leading-snug">
                  {isHighInfection
                    ? 'Possible infection detected — take prescribed dressings/medicines on schedule.'
                    : 'No strong signs of active infection right now; keep the wound clean and covered.'}
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#f8fbfa] border border-[#12464e]/10 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-[#e6f3f2] text-[#12464e] flex items-center justify-center shrink-0">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <span className="text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-slate-500">
                    Expected Recovery
                  </span>
                </div>
                <p className="text-[14.5px] font-extrabold text-[#0f3d44] fluid-metric">{displayHealing}</p>
                <p className="text-[12px] text-slate-600 leading-snug">
                  Next clinic checkup: <strong className="text-[#0f3d44]">{followUpDisplay}</strong>.
                </p>
              </div>
            </div>

            {/* 3. Your Daily Care Checklist & Prescribed Supplies */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4.5 rounded-2xl bg-white border border-[#12464e]/12 space-y-3 shadow-[0_6px_18px_-12px_rgba(15,42,54,0.08)]">
                <h4 className="font-extrabold text-[13px] text-[#0f3d44] flex items-center gap-2">
                  <span className="w-7 h-7 rounded-xl bg-[#edf6f5] text-[#12464e] flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                  Your Daily Home Care Steps
                </h4>
                <ul className="space-y-2.5 text-[12.5px] text-slate-700">
                  {patientPrecautions.map((step, i) => (
                    <li key={i} className="flex items-start gap-2.5 leading-snug">
                      <span className="w-5 h-5 rounded-full bg-[#12464e]/10 text-[#0f3d44] font-extrabold text-[11px] flex items-center justify-center shrink-0 fluid-metric mt-0.5">
                        {i + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="p-4.5 rounded-2xl bg-white border border-[#12464e]/12 space-y-3 shadow-[0_6px_18px_-12px_rgba(15,42,54,0.08)]">
                <h4 className="font-extrabold text-[13px] text-[#0f3d44] flex items-center gap-2">
                  <span className="w-7 h-7 rounded-xl bg-[#edf6f5] text-[#12464e] flex items-center justify-center shrink-0">
                    <Pill className="w-4 h-4" />
                  </span>
                  Your Prescribed Dressings &amp; Medicines
                </h4>
                <ul className="space-y-2.5 text-[12.5px] text-slate-700">
                  {prescriptionsList.map((med, i) => (
                    <li key={i} className="flex items-start gap-2.5 leading-snug">
                      <span className="w-2 h-2 rounded-full bg-[#12464e] mt-1.5 shrink-0" />
                      <span>{med}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* 4. Urgent Warning Signs Box */}
            <div className="p-4.5 rounded-2xl bg-rose-50/80 border border-rose-200/90 space-y-2.5">
              <h4 className="font-extrabold text-[13px] text-rose-700 flex items-center gap-2">
                <span className="w-7 h-7 rounded-full bg-rose-100 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </span>
                Contact Your Doctor or Visit Urgent Care Immediately If You Notice:
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px] text-rose-900/90 font-medium pl-1">
                <span>• Fever, chills, or feeling suddenly unwell</span>
                <span>• Redness, warmth, or swelling spreading up the foot</span>
                <span>• New foul-smelling or pus-like drainage</span>
                <span>• Sudden worsening pain or dark/black skin changes</span>
              </div>
            </div>
          </>
        )}

        {/* Physician Sign-Off Footer */}
        <div className="pt-4 border-t border-[#12464e]/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#edf6f5] border border-[#12464e]/12 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-[#12464e]" />
            </div>
            <div>
              <p className="font-extrabold text-[13px] text-[#0f3d44]">
                {safePatient.physicianName || loggedInDoctor?.name || 'Attending Physician'}
              </p>
              <p className="text-[11px] font-medium text-slate-500">
                {loggedInDoctor?.department || 'Endocrinology & Diabetic Foot Specialist'}
              </p>
            </div>
          </div>

          <div className="text-right space-y-0.5">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
              isPhysicianVerified
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200/80'
                : 'bg-amber-50 text-amber-800 border-amber-200/80'
            }`}>
              <Clock className="w-3 h-3" />
              {isPhysicianVerified ? 'Physician Signed & Verified' : 'Clinical Draft — Pending Sign-Off'}
            </span>
            <p className="text-[10.5px] font-mono text-slate-400 pr-1">Ref: {actualReportUuid}</p>
          </div>
        </div>
      </div>

      {/* Unified Frosted Footer (hidden in print) */}
      <div className="bg-[#f6faf9]/92 backdrop-blur-md px-6 py-3.5 border-t border-[#12464e]/[0.09] flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
        <div className="text-[11.5px] text-slate-500 font-medium">
          {pdfError ? (
            <span className="text-rose-600 font-semibold">{pdfError}</span>
          ) : (
            <span className="hidden sm:inline">
              {viewPov === 'doctor'
                ? 'Formatted for EHR archival & specialist handoff'
                : 'Plain-language handout ready to print for patient & family'}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5 ml-auto">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full text-xs font-semibold text-slate-600 hover:text-[#0f3d44] hover:bg-[#12464e]/[0.06] transition-colors fluid-pressable cursor-pointer"
          >
            Close
          </button>
          {safePatient.reportNumber && (
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={handleDownloadOfficialPdf}
              className="px-4 py-2 rounded-full text-xs font-bold text-[#0f3d44] bg-[#e9f6ef] hover:bg-[#dcf0e5] border border-[#12464e]/15 shadow-[0_2px_8px_-3px_rgba(15,42,54,0.10)] transition-all fluid-pressable inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloadingPdf ? 'Fetching PDF...' : 'Download Official PDF'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handlePrint}
            className="px-5 py-2.5 rounded-full text-xs font-bold text-white bg-gradient-to-b from-[#16555f] to-[#0f3d44] hover:from-[#1a626d] hover:to-[#12464e] shadow-[0_10px_24px_-10px_rgba(15,61,68,0.58),inset_0_1px_0_rgba(255,255,255,0.22)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-[#aceba7]" />
            <span>{viewPov === 'doctor' ? 'Print Summary' : 'Print Patient Handout'}</span>
          </button>
        </div>
      </div>
    </FluidModal>
  )
}
