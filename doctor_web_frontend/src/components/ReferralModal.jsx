import React, { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import {
  X,
  Siren,
  CheckCircle2,
  Send,
  Loader2,
  Clock,
  Copy,
  Check,
  Download,
  Building2,
  MapPin,
  History,
  AlertCircle,
  Activity,
  FilePlus2
} from 'lucide-react'
import { dispatchVascularReferral, fetchPatientReferrals } from '../services/api'
import ClinicalSelect from './ClinicalSelect'
import { FluidModal, FluidTabs } from './fluid'
import { FLUID_TAP_SUBTLE } from '../theme/fluidTokens'

const SPECIALTY_SERVICES = [
  {
    id: 'limb_salvage',
    label: 'Acute Limb Salvage & Vascular Surgery (On-Call)',
    sla: '24/7 On-Call Vascular Registrar'
  },
  {
    id: 'vascular_surgery',
    label: 'Endovascular & Arterial Revascularization Unit',
    sla: 'Duplex Arterial Mapping & Angiography'
  },
  {
    id: 'podiatric_surgery',
    label: 'Multidisciplinary Diabetic Foot & Podiatric Surgery',
    sla: 'Surgical Debridement & Offloading Cast'
  },
  {
    id: 'infectious_disease',
    label: 'Infectious Disease & Osteomyelitis Consult Service',
    sla: 'Deep Culture & IV Antimicrobial Stewardship'
  }
]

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

function formatReferralTimestamp(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return String(ts)
  const datePart = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })
  const timePart = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  })
  return `${datePart} · ${timePart}`
}

function buildHandoverSummary(patient, score, area, infection) {
  const name = formatName(patient?.name)
  const loc = formatLocation(patient?.locationLabel)
  const ageSex = [patient?.age ? `${patient.age}y` : null, patient?.gender].filter(Boolean).join(' ')
  const hba1c = patient?.hba1c ? `HbA1c ${patient.hba1c}` : null
  const riskBand = score >= 4 ? 'High-Risk / Limb-Threatening DFU' : score >= 2 ? 'Moderate-to-High Risk DFU' : 'Low-Risk DFU'

  const findings = []
  if (patient?.ischemiaScore === 1) findings.push('reduced pedal pulses (ischemia positive)')
  else findings.push('palpable pedal pulses')
  if (patient?.neuropathyScore === 1) findings.push('loss of protective sensation (neuropathy)')
  if (patient?.depthScore === 1) findings.push('deep tissue/fascial involvement')
  else findings.push('superficial dermal depth')

  const tb = patient?.tissueBreakdown || {}
  const necr = Number(tb.necrotic ?? 0)
  const tissuePhrase = necr >= 40 ? ` Predominantly necrotic wound bed (${necr.toFixed(1)}% necrotic tissue).` : ''

  const consultAsk =
    score >= 4 || patient?.ischemiaScore === 1
      ? 'Requesting urgent arterial duplex evaluation, revascularization assessment, and multidisciplinary limb salvage consult.'
      : infection >= 60
      ? 'Requesting expedited surgical debridement evaluation, deep tissue culture, and targeted systemic antimicrobial co-management.'
      : 'Requesting specialist podiatric/vascular outpatient consultation and pressure-offloading optimization.'

  return `${name}${ageSex ? ` (${ageSex}${hba1c ? `, ${hba1c}` : ''})` : ''} presents with SINBAD ${score}/6 (${riskBand}) involving the ${loc.toLowerCase()}. Measured wound area is ${Number(area || 0).toFixed(2)} cm² with ${Number(infection || 0).toFixed(1)}% infection probability and ${findings.join(', ')}.${tissuePhrase} ${consultAsk}`
}

export default function ReferralModal({
  isOpen,
  onClose,
  patient = {},
  loggedInDoctor,
  sinbadScore,
  woundArea,
  infectionRisk
}) {
  const safePatient = patient || {}
  const actualScore = safePatient.calculatedSinbad ?? sinbadScore ?? 0
  const actualArea = Number(safePatient.woundAreaCm2 ?? woundArea ?? 0)
  const actualInfection = Number(safePatient.infectionRiskPercent ?? infectionRisk ?? 0)
  const displayName = formatName(safePatient.name)
  const displayLocation = formatLocation(safePatient.locationLabel)
  const isCritical = actualScore >= 4 || (safePatient.ischemiaScore === 1 && actualInfection >= 60)

  const [activeView, setActiveView] = useState('compose') // 'compose' | 'history'
  const [department, setDepartment] = useState('limb_salvage')
  const [priority, setPriority] = useState(isCritical ? 'stat' : 'expedited')
  const [clinicalNotes, setClinicalNotes] = useState('')
  const [isDispatching, setIsDispatching] = useState(false)
  const [dispatchedReferral, setDispatchedReferral] = useState(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [copied, setCopied] = useState(false)
  const [referralHistory, setReferralHistory] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(false)

  // Always sync live patient data and load persisted referrals whenever modal opens or patient switches
  useEffect(() => {
    if (!isOpen || !safePatient.id) return

    let cancelled = false
    setDispatchedReferral(null)
    setErrorMsg('')
    setActiveView('compose')
    setReferralHistory([])
    setPriority(
      actualScore >= 4 || (safePatient.ischemiaScore === 1 && actualInfection >= 60)
        ? 'stat'
        : actualScore >= 2 || actualInfection >= 60
        ? 'expedited'
        : 'routine'
    )
    setDepartment(
      safePatient.ischemiaScore === 1
        ? 'vascular_surgery'
        : actualScore >= 4
        ? 'limb_salvage'
        : actualInfection >= 70
        ? 'infectious_disease'
        : 'podiatric_surgery'
    )
    setClinicalNotes(buildHandoverSummary(safePatient, actualScore, actualArea, actualInfection))

    setLoadingHistory(true)
    fetchPatientReferrals(safePatient.id)
      .then((res) => {
        if (!cancelled && res.success) setReferralHistory(res.referrals)
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false)
      })

    return () => {
      cancelled = true
    }
  }, [isOpen, safePatient.id, actualScore, actualArea, actualInfection])

  const selectedService = SPECIALTY_SERVICES.find((s) => s.id === department) || SPECIALTY_SERVICES[0]

  const handleDispatch = async () => {
    if (!safePatient.id || !clinicalNotes.trim()) return
    setIsDispatching(true)
    setErrorMsg('')
    try {
      const res = await dispatchVascularReferral(safePatient.id, {
        department,
        departmentLabel: selectedService.label,
        priority,
        clinicalNotes: clinicalNotes.trim(),
        physicianName: loggedInDoctor?.name || 'Attending Physician',
        patientName: displayName,
        sinbadScore: actualScore,
        woundAreaCm2: actualArea,
        infectionRiskPercent: actualInfection,
        locationLabel: displayLocation
      })
      if (res.success && res.referral) {
        setDispatchedReferral(res.referral)
        setReferralHistory((prev) => [res.referral, ...prev])
      } else {
        throw new Error('Unexpected response from referral service')
      }
    } catch (err) {
      setErrorMsg(err.message || 'Could not reach backend referral service.')
    } finally {
      setIsDispatching(false)
    }
  }

  const handleCopyHandover = () => {
    const ref = dispatchedReferral
    const text = `=== HEAL6 SPECIALIST REFERRAL ===
Referral Code: ${ref?.referralCode || 'PENDING'}
Patient: ${displayName} (MRN: ${safePatient.id || 'N/A'})
Receiving Service: ${ref?.departmentLabel || selectedService.label}
Priority: ${(ref?.priority || priority).toUpperCase()}
Metrics: SINBAD ${actualScore}/6 | Area ${actualArea.toFixed(2)} cm² | Infection ${actualInfection.toFixed(1)}% | Site: ${displayLocation}

Clinical Handover:
${ref?.clinicalNotes || clinicalNotes}`
    navigator.clipboard?.writeText?.(text)?.catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 2200)
  }

  const handleDownloadFhir = (referralObj) => {
    const fhir = referralObj?.fhirServiceRequest
    if (!fhir) return
    const blob = new Blob([JSON.stringify(fhir, null, 2)], { type: 'application/fhir+json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `FHIR_ServiceRequest_${referralObj.referralCode}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const handleClose = () => {
    setDispatchedReferral(null)
    setErrorMsg('')
    onClose?.()
  }

  const priorityMeta = {
    stat: {
      title: 'Immediate STAT',
      pillLabel: 'STAT Priority',
      sla: '< 24h',
      desc: 'Acute ischemia, spreading sepsis, or limb-threatening ulcer',
      badge: 'bg-rose-50 text-rose-700 border-rose-200/90',
      slaBadge: 'bg-rose-100/90 text-rose-700 border-rose-200/80',
      cardActive: 'border-rose-400/85 bg-gradient-to-br from-rose-50/90 to-white ring-2 ring-rose-400/20 shadow-[0_12px_26px_-14px_rgba(225,29,72,0.32)]',
      dot: 'bg-rose-500'
    },
    expedited: {
      title: 'Expedited',
      pillLabel: 'Expedited',
      sla: '48–72h',
      desc: 'Infected or neuro-ischemic ulcer needing prompt consult',
      badge: 'bg-amber-50 text-amber-800 border-amber-200/90',
      slaBadge: 'bg-amber-100/90 text-amber-800 border-amber-200/80',
      cardActive: 'border-amber-400/85 bg-gradient-to-br from-amber-50/90 to-white ring-2 ring-amber-400/20 shadow-[0_12px_26px_-14px_rgba(217,119,6,0.28)]',
      dot: 'bg-amber-500'
    },
    routine: {
      title: 'Routine Outpatient',
      pillLabel: 'Routine',
      sla: '1–2 wks',
      desc: 'Stable wound for specialist offloading & vascular follow-up',
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200/90',
      slaBadge: 'bg-emerald-100/90 text-emerald-800 border-emerald-200/80',
      cardActive: 'border-[#12464e]/45 bg-gradient-to-br from-[#edf7f6]/90 to-white ring-2 ring-[#12464e]/14 shadow-[0_12px_26px_-14px_rgba(18,70,78,0.24)]',
      dot: 'bg-emerald-500'
    }
  }

  const activePriority = priorityMeta[priority] || priorityMeta.expedited

  return (
    <FluidModal
      isOpen={Boolean(isOpen)}
      onClose={handleClose}
      maxWidthClass="max-w-2xl"
      ariaLabel="Vascular Specialist Referral"
      panelClassName="rounded-[28px] max-h-[92vh] flex flex-col my-6 bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900"
    >
      {/* Luminous Light-Glass Header */}
      <div className="bg-gradient-to-b from-[#edf7f6]/95 via-[#f4faf9]/90 to-white/95 backdrop-blur-xl px-6 py-4 border-b border-[#12464e]/[0.09] shrink-0">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 transition-colors ${
                priority === 'stat'
                  ? 'bg-gradient-to-br from-rose-600 to-rose-700 text-white shadow-[0_8px_20px_-8px_rgba(225,29,72,0.55),inset_0_1px_0_rgba(255,255,255,0.25)]'
                  : 'bg-gradient-to-br from-[#16555f] to-[#0f3d44] text-[#aceba7] shadow-[0_8px_20px_-8px_rgba(15,61,68,0.55),inset_0_1px_0_rgba(255,255,255,0.22)]'
              }`}
            >
              <Siren className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[15.5px] font-extrabold text-[#0f3d44] tracking-[-0.015em] leading-snug">
                Specialist Vascular &amp; Limb Salvage Referral
              </h3>
              <p className="text-[12px] text-slate-500 font-medium mt-0.5">
                Live Database Persistence · FHIR R4 ServiceRequest
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#12464e]/[0.06] hover:bg-[#12464e]/[0.12] text-[#0f3d44]/75 hover:text-[#0f3d44] flex items-center justify-center transition-colors shrink-0 fluid-pressable cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <div className="mt-3.5 flex items-center justify-between gap-3 flex-wrap">
          <FluidTabs
            layoutId="referral-modal-tabs"
            tone="teal"
            size="sm"
            activeId={activeView}
            onChange={setActiveView}
            ariaLabel="Referral modal view"
            tabs={[
              { id: 'compose', label: 'New Referral', icon: FilePlus2 },
              { id: 'history', label: 'History', icon: History, count: referralHistory.length }
            ]}
          />
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
            <Activity className="w-3.5 h-3.5 text-[#12464e]/70" />
            <span>Attending: <strong className="text-[#0f3d44]">{loggedInDoctor?.name || 'Attending Physician'}</strong></span>
          </span>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-gradient-to-b from-[#f8fcfb] via-[#fbfefd] to-white text-slate-800 text-xs">
        {activeView === 'history' ? (
          /* ==================== PERSISTED REFERRAL HISTORY ==================== */
          <div className="space-y-3.5">
            {loadingHistory ? (
              <div className="py-14 flex flex-col items-center justify-center text-slate-500 gap-2.5">
                <Loader2 className="w-5 h-5 animate-spin text-[#12464e]" />
                <span className="text-xs font-medium">Loading persisted referrals...</span>
              </div>
            ) : referralHistory.length === 0 ? (
              <div className="py-14 px-6 text-center bg-white/80 rounded-2xl border border-dashed border-[#12464e]/18 space-y-2.5">
                <div className="w-12 h-12 rounded-2xl bg-[#edf6f5] text-[#12464e]/50 flex items-center justify-center mx-auto">
                  <Building2 className="w-6 h-6" />
                </div>
                <p className="font-bold text-sm text-[#0f3d44]">No specialist referrals dispatched yet</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                  Dispatched referrals for {displayName} are saved here with downloadable HL7 FHIR R4 ServiceRequest records.
                </p>
              </div>
            ) : (
              referralHistory.map((ref) => {
                const pStyle = priorityMeta[ref.priority] || priorityMeta.expedited
                return (
                  <div
                    key={ref.referralCode}
                    className="p-4.5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_8px_22px_-12px_rgba(15,42,54,0.12)] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-[#0f3d44] bg-[#edf6f5] px-2.5 py-1 rounded-full border border-[#12464e]/12">
                          {ref.referralCode}
                        </span>
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border uppercase tracking-wide ${pStyle.badge}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${pStyle.dot}`} />
                          {ref.priority}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-slate-500 fluid-metric">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        {formatReferralTimestamp(ref.createdAt)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-[#edf6f5] text-[#12464e] flex items-center justify-center shrink-0">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <span className="font-bold text-[13px] text-[#0f3d44] leading-snug">
                        {ref.departmentLabel}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#f7fbfa] border border-[#12464e]/[0.07] text-[12.5px] text-slate-700 leading-relaxed">
                      {ref.clinicalNotes}
                    </div>

                    <div className="pt-2.5 border-t border-[#12464e]/[0.07] flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-[11px] text-emerald-800 font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{ref.status} · {ref.physicianName}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDownloadFhir(ref)}
                        className="px-3.5 py-1.5 rounded-full text-[11.5px] font-bold text-[#0f3d44] bg-white hover:bg-[#edf6f5] border border-[#12464e]/15 shadow-[0_2px_8px_-3px_rgba(15,42,54,0.10)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-[#12464e]" />
                        <span>FHIR JSON</span>
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        ) : dispatchedReferral ? (
          /* ==================== LIVE PERSISTED CONFIRMATION ==================== */
          <div className="py-5 flex flex-col items-center justify-center text-center gap-4">
            <div className="w-16 h-16 rounded-3xl bg-gradient-to-br from-emerald-50 to-[#e6f6f0] border border-emerald-200/80 text-emerald-600 flex items-center justify-center shadow-[0_12px_28px_-12px_rgba(16,185,129,0.35)]">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h4 className="text-[17px] font-extrabold text-[#0f3d44] tracking-[-0.015em]">
                Specialist Referral Logged &amp; Dispatched
              </h4>
              <p className="text-slate-500 text-[12.5px] max-w-md leading-relaxed">
                Saved to the clinical database and routed to{' '}
                <strong className="text-[#0f3d44]">{dispatchedReferral.departmentLabel}</strong>.
              </p>
            </div>

            <div className="w-full max-w-md bg-white border border-[#12464e]/12 rounded-2xl p-4.5 shadow-[0_10px_28px_-14px_rgba(15,42,54,0.14)] text-left divide-y divide-[#12464e]/[0.07] text-xs">
              <div className="flex items-center justify-between py-2 first:pt-0">
                <span className="text-slate-500 font-medium">Confirmation Code</span>
                <span className="font-mono font-bold text-[#0f3d44] bg-[#edf6f5] px-2.5 py-0.5 rounded-full border border-[#12464e]/10">
                  {dispatchedReferral.referralCode}
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-500 font-medium">Patient</span>
                <span className="font-bold text-slate-900">
                  {displayName} <span className="font-mono font-medium text-slate-500">({safePatient.id})</span>
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-500 font-medium">Priority Tier</span>
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase border ${(priorityMeta[dispatchedReferral.priority] || priorityMeta.expedited).badge}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${(priorityMeta[dispatchedReferral.priority] || priorityMeta.expedited).dot}`} />
                  {dispatchedReferral.priority}
                </span>
              </div>
              <div className="flex items-center justify-between py-2 last:pb-0">
                <span className="text-slate-500 font-medium">Timestamp</span>
                <span className="font-sans fluid-metric font-semibold text-slate-700">
                  {formatReferralTimestamp(dispatchedReferral.createdAt)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleCopyHandover}
                className="px-4 py-2 rounded-full text-xs font-bold text-[#0f3d44] bg-white/90 hover:bg-white border border-[#12464e]/15 shadow-[0_2px_8px_-3px_rgba(15,42,54,0.10),inset_0_1px_0_rgba(255,255,255,0.95)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied Handover!' : 'Copy Handover'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadFhir(dispatchedReferral)}
                className="px-4 py-2 rounded-full text-xs font-bold text-[#0f3d44] bg-[#edf7f6] hover:bg-[#dff1ef] border border-[#12464e]/15 transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download FHIR ServiceRequest</span>
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="px-5 py-2 rounded-full text-xs font-bold text-white bg-gradient-to-b from-[#16555f] to-[#0f3d44] hover:from-[#1a626d] hover:to-[#12464e] shadow-[0_10px_24px_-10px_rgba(15,61,68,0.58),inset_0_1px_0_rgba(255,255,255,0.22)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          /* ==================== COMPOSE LIVE REFERRAL ==================== */
          <>
            {/* Frosted Patient Snapshot Card */}
            <div className="bg-white/95 border border-[#12464e]/10 rounded-2xl shadow-[0_8px_24px_-12px_rgba(15,42,54,0.12)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  <span className="font-extrabold text-[15px] text-[#0f3d44] tracking-[-0.01em]">{displayName}</span>
                  <span className="font-mono text-[11px] font-semibold text-[#0f3d44] bg-[#edf6f5] px-2.5 py-0.5 rounded-full border border-[#12464e]/10">
                    {safePatient.id || 'N/A'}
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider border whitespace-nowrap ${activePriority.badge}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${activePriority.dot}`} />
                  {activePriority.pillLabel}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-3 mt-3 border-t border-[#12464e]/[0.07]">
                <div className="rounded-xl bg-[#f7fbfa] border border-[#12464e]/[0.07] px-3 py-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-500 block">Site</span>
                  <span className="font-sans text-[12.5px] font-bold text-[#0f3d44] inline-flex items-center gap-1 mt-0.5 truncate max-w-full">
                    <MapPin className="w-3 h-3 shrink-0 text-[#12464e]/70" />
                    <span className="truncate">{displayLocation}</span>
                  </span>
                </div>

                <div className="rounded-xl bg-[#f7fbfa] border border-[#12464e]/[0.07] px-3 py-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-500 block">SINBAD</span>
                  <span className="font-sans fluid-metric text-[13px] font-extrabold text-[#0f3d44] block mt-0.5">
                    {actualScore} / 6
                  </span>
                </div>

                <div className="rounded-xl bg-[#f7fbfa] border border-[#12464e]/[0.07] px-3 py-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-500 block">Wound Area</span>
                  <span className="font-sans fluid-metric text-[13px] font-extrabold text-slate-900 block mt-0.5">
                    {actualArea.toFixed(2)} cm²
                  </span>
                </div>

                <div className="rounded-xl bg-[#f7fbfa] border border-[#12464e]/[0.07] px-3 py-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-500 block">Infection</span>
                  <span
                    className={`font-sans fluid-metric text-[13px] font-extrabold block mt-0.5 ${
                      actualInfection >= 60 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {actualInfection.toFixed(0)}%
                  </span>
                </div>
              </div>
            </div>

            {/* Receiving Service Selector */}
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#12464e]/75 mb-1.5">
                Receiving Specialty Unit
              </label>
              <ClinicalSelect
                value={department}
                onChange={setDepartment}
                buttonClassName="rounded-2xl border-[#12464e]/14 bg-white/95 shadow-[0_2px_8px_-3px_rgba(15,42,54,0.08)]"
                options={SPECIALTY_SERVICES.map((svc) => ({
                  value: svc.id,
                  label: svc.label,
                  subtitle: svc.sla
                }))}
              />
              <p className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-500 font-medium mt-1.5">
                <Clock className="w-3.5 h-3.5 text-[#12464e]/60" />
                <span>{selectedService.sla}</span>
              </p>
            </div>

            {/* Priority Routing Cards */}
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#12464e]/75 mb-2">
                Clinical Urgency &amp; SLA
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {Object.entries(priorityMeta).map(([key, meta]) => {
                  const active = priority === key
                  return (
                    <motion.button
                      key={key}
                      type="button"
                      whileTap={FLUID_TAP_SUBTLE}
                      onClick={() => setPriority(key)}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                        active
                          ? meta.cardActive
                          : 'border-[#12464e]/10 bg-white/85 hover:bg-white hover:border-[#12464e]/25 shadow-[0_4px_12px_-6px_rgba(15,42,54,0.08)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dot}`} />
                          <span className="text-[12.5px] font-extrabold text-[#0f3d44] leading-tight">
                            {meta.title}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border whitespace-nowrap shrink-0 fluid-metric ${
                            active ? meta.slaBadge : 'bg-slate-100/90 text-slate-600 border-slate-200/80'
                          }`}
                        >
                          {meta.sla}
                        </span>
                      </div>
                      <p className="text-[11.5px] text-slate-500 mt-2 leading-relaxed">
                        {meta.desc}
                      </p>
                    </motion.button>
                  )
                })}
              </div>
            </div>

            {/* Live Editable Clinical Handover Notes */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#12464e]/75">
                  Clinical Handover Summary
                </label>
                <button
                  type="button"
                  onClick={handleCopyHandover}
                  className="px-3 py-1 rounded-full text-[11px] font-bold text-[#0f3d44] bg-white hover:bg-[#edf6f5] border border-[#12464e]/14 shadow-[0_2px_6px_-2px_rgba(15,42,54,0.08)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-[#12464e]/70" />}
                  <span>{copied ? 'Copied' : 'Copy Summary'}</span>
                </button>
              </div>
              <textarea
                rows={5}
                value={clinicalNotes}
                onChange={(e) => setClinicalNotes(e.target.value)}
                className="w-full p-4 rounded-2xl border border-[#12464e]/12 bg-white text-slate-800 text-[13px] leading-relaxed focus:outline-none focus:border-[#12464e]/45 focus:ring-4 focus:ring-[#12464e]/[0.07] resize-none shadow-[inset_0_1px_2px_rgba(15,42,54,0.03)]"
              />
            </div>

            {errorMsg && (
              <div className="p-3.5 rounded-2xl bg-rose-50/90 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Unified Frosted Footer Bar (Compose Mode) */}
      {activeView === 'compose' && !dispatchedReferral && (
        <div className="bg-[#f6faf9]/92 backdrop-blur-md px-6 py-3.5 border-t border-[#12464e]/[0.09] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-[11.5px] font-medium text-slate-500 hidden sm:inline">
            Persisted as HL7 FHIR R4 ServiceRequest
          </span>
          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-full text-xs font-semibold text-slate-600 hover:text-[#0f3d44] hover:bg-[#12464e]/[0.06] transition-colors fluid-pressable cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDispatch}
              disabled={isDispatching || !clinicalNotes.trim()}
              className={`px-5 py-2.5 rounded-full text-xs font-bold text-white transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                priority === 'stat'
                  ? 'bg-gradient-to-b from-rose-500 to-rose-700 hover:from-rose-600 hover:to-rose-800 shadow-[0_10px_24px_-10px_rgba(225,29,72,0.58),inset_0_1px_0_rgba(255,255,255,0.22)]'
                  : 'bg-gradient-to-b from-[#16555f] to-[#0f3d44] hover:from-[#1a626d] hover:to-[#12464e] shadow-[0_10px_24px_-10px_rgba(15,61,68,0.58),inset_0_1px_0_rgba(255,255,255,0.22)]'
              }`}
            >
              {isDispatching ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Dispatching Referral...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>Dispatch Live Referral</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </FluidModal>
  )
}
