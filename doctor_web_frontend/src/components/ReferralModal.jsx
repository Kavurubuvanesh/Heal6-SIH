import React, { useState, useEffect } from 'react'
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
  AlertCircle
} from 'lucide-react'
import { dispatchVascularReferral, fetchPatientReferrals } from '../services/api'
import ClinicalSelect from './ClinicalSelect'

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
  const actualScore = patient?.calculatedSinbad ?? sinbadScore ?? 0
  const actualArea = Number(patient?.woundAreaCm2 ?? woundArea ?? 0)
  const actualInfection = Number(patient?.infectionRiskPercent ?? infectionRisk ?? 0)
  const displayName = formatName(patient?.name)
  const displayLocation = formatLocation(patient?.locationLabel)
  const isCritical = actualScore >= 4 || (patient?.ischemiaScore === 1 && actualInfection >= 60)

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
    if (!isOpen || !patient?.id) return

    let cancelled = false
    setDispatchedReferral(null)
    setErrorMsg('')
    setActiveView('compose')
    setReferralHistory([])
    setPriority(
      actualScore >= 4 || (patient?.ischemiaScore === 1 && actualInfection >= 60)
        ? 'stat'
        : actualScore >= 2 || actualInfection >= 60
        ? 'expedited'
        : 'routine'
    )
    setDepartment(
      patient?.ischemiaScore === 1
        ? 'vascular_surgery'
        : actualScore >= 4
        ? 'limb_salvage'
        : actualInfection >= 70
        ? 'infectious_disease'
        : 'podiatric_surgery'
    )
    setClinicalNotes(buildHandoverSummary(patient, actualScore, actualArea, actualInfection))

    setLoadingHistory(true)
    fetchPatientReferrals(patient.id)
      .then((res) => {
        if (!cancelled && res.success) setReferralHistory(res.referrals)
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false)
      })

    return () => {
      cancelled = true
    }
  }, [isOpen, patient?.id, actualScore, actualArea, actualInfection])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setDispatchedReferral(null)
        setErrorMsg('')
        onClose?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const selectedService = SPECIALTY_SERVICES.find((s) => s.id === department) || SPECIALTY_SERVICES[0]

  const handleDispatch = async () => {
    if (!patient?.id || !clinicalNotes.trim()) return
    setIsDispatching(true)
    setErrorMsg('')
    try {
      const res = await dispatchVascularReferral(patient.id, {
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
Patient: ${displayName} (MRN: ${patient.id})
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
    onClose()
  }

  const priorityMeta = {
    stat: {
      label: 'Immediate STAT (< 24h)',
      desc: 'Acute ischemia, spreading sepsis, or limb-threatening ulcer',
      badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
      dot: 'bg-rose-500'
    },
    expedited: {
      label: 'Expedited (48–72h)',
      desc: 'Infected or neuro-ischemic ulcer needing prompt consult',
      badge: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
      dot: 'bg-amber-500'
    },
    routine: {
      label: 'Routine Outpatient (1–2 wks)',
      desc: 'Stable wound for specialist offloading & vascular follow-up',
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
      dot: 'bg-emerald-500'
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Vascular Specialist Referral"
      onClick={handleClose}
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#0e1511] rounded-3xl max-w-2xl w-full border border-[#12464e]/15 dark:border-[#223229] shadow-2xl overflow-hidden flex flex-col my-6 max-h-[92vh]"
      >
        {/* Luxury Portal-Matched Header */}
        <div className="bg-gradient-to-r from-[#0f3d44] via-[#12464e] to-[#17555f] dark:from-[#0b130f] dark:to-[#13221a] text-white px-6 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-xl border ${priority === 'stat' ? 'bg-rose-500/20 border-rose-400/40 text-rose-300' : 'bg-[#aceba7]/20 border-[#aceba7]/35 text-[#aceba7]'}`}>
              <Siren className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm tracking-tight">Specialist Vascular &amp; Limb Salvage Referral</h3>
              <p className="text-[11px] text-[#aceba7]/80">Live Database Persistence • FHIR R4 ServiceRequest</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Compose / History Switcher */}
            <div className="flex items-center bg-black/25 p-1 rounded-xl border border-white/10">
              <button
                onClick={() => setActiveView('compose')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  activeView === 'compose' ? 'bg-[#aceba7] text-[#0f3d44]' : 'text-white/75 hover:text-white'
                }`}
              >
                New Referral
              </button>
              <button
                onClick={() => setActiveView('history')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  activeView === 'history' ? 'bg-[#aceba7] text-[#0f3d44]' : 'text-white/75 hover:text-white'
                }`}
              >
                <History className="w-3 h-3" />
                <span>History ({referralHistory.length})</span>
              </button>
            </div>

            <button
              onClick={handleClose}
              className="p-1.5 rounded-lg hover:bg-white/15 text-white/75 hover:text-white transition-colors cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-slate-800 dark:text-slate-200 text-xs bg-white dark:bg-[#0e1511]">
          {activeView === 'history' ? (
            /* ==================== PERSISTED REFERRAL HISTORY ==================== */
            <div className="space-y-3">
              {loadingHistory ? (
                <div className="py-12 flex flex-col items-center justify-center text-slate-400 gap-2">
                  <Loader2 className="w-5 h-5 animate-spin text-[#12464e] dark:text-[#aceba7]" />
                  <span>Loading persisted referrals...</span>
                </div>
              ) : referralHistory.length === 0 ? (
                <div className="py-12 text-center bg-slate-50 dark:bg-[#131d17] rounded-2xl border border-dashed border-slate-200 dark:border-[#223229] space-y-2">
                  <Building2 className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
                  <p className="font-bold text-slate-600 dark:text-slate-300">No specialist referrals dispatched yet</p>
                  <p className="text-[11px] text-slate-400">
                    Dispatched referrals for {displayName} are saved here with FHIR R4 records.
                  </p>
                </div>
              ) : (
                referralHistory.map((ref) => {
                  const pStyle = priorityMeta[ref.priority] || priorityMeta.expedited
                  return (
                    <div
                      key={ref.referralCode}
                      className="p-4 rounded-2xl bg-[#f7faf8] dark:bg-[#131d17] border border-[#12464e]/12 dark:border-[#223229] space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[#12464e] dark:text-[#aceba7] bg-white dark:bg-[#0e1511] px-2 py-0.5 rounded-md border border-[#12464e]/15 dark:border-[#223229]">
                            {ref.referralCode}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase ${pStyle.badge}`}>
                            {ref.priority}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 font-mono">
                          <Clock className="w-3 h-3" />
                          {new Date(ref.createdAt).toLocaleString()}
                        </span>
                      </div>

                      <div className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-[#12464e] dark:text-[#aceba7]" />
                        <span>{ref.departmentLabel}</span>
                      </div>

                      <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        {ref.clinicalNotes}
                      </p>

                      <div className="pt-2 border-t border-slate-200/70 dark:border-[#223229] flex items-center justify-between">
                        <span className="text-[11px] text-emerald-700 dark:text-[#aceba7] font-semibold">
                          ✓ Status: {ref.status} • {ref.physicianName}
                        </span>
                        <button
                          onClick={() => handleDownloadFhir(ref)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#0e1511] border border-slate-200 dark:border-[#223229] text-[11px] font-semibold text-[#12464e] dark:text-[#aceba7] hover:bg-slate-50 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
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
            <div className="py-5 flex flex-col items-center justify-center text-center gap-3.5">
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-[#aceba7] flex items-center justify-center shadow-xs">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div>
                <h4 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Specialist Referral Logged &amp; Dispatched
                </h4>
                <p className="text-slate-500 dark:text-slate-400 text-xs mt-1 max-w-md">
                  Saved to the clinical database and routed to{' '}
                  <strong className="text-slate-800 dark:text-white">{dispatchedReferral.departmentLabel}</strong>.
                </p>
              </div>

              <div className="w-full max-w-md bg-[#f6faf7] dark:bg-[#131d17] border border-[#12464e]/15 dark:border-[#223229] rounded-2xl p-4 text-left space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Confirmation Code</span>
                  <span className="font-mono font-extrabold text-[#12464e] dark:text-[#aceba7]">
                    {dispatchedReferral.referralCode}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Patient</span>
                  <span className="font-bold text-slate-800 dark:text-white">
                    {displayName} ({patient.id})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Priority Tier</span>
                  <span className="font-bold uppercase text-rose-600 dark:text-rose-400">
                    {dispatchedReferral.priority}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Timestamp</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {new Date(dispatchedReferral.createdAt).toLocaleTimeString()}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button
                  onClick={handleCopyHandover}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#18251e] dark:hover:bg-[#1e3026] text-slate-700 dark:text-slate-200 font-bold text-xs transition cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied Handover!' : 'Copy Handover'}</span>
                </button>
                <button
                  onClick={() => handleDownloadFhir(dispatchedReferral)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#18251e] dark:hover:bg-[#1e3026] text-[#12464e] dark:text-[#aceba7] font-bold text-xs transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download FHIR ServiceRequest</span>
                </button>
                <button
                  onClick={handleClose}
                  className="px-5 py-2 bg-[#12464e] hover:bg-[#175862] text-white font-bold rounded-xl transition-colors shadow-xs cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            /* ==================== COMPOSE LIVE REFERRAL ==================== */
            <>
              {/* Live Patient Context Card */}
              <div className="relative overflow-hidden bg-[#f6faf7] dark:bg-[#131d17] border border-[#12464e]/15 dark:border-[#223229] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <span
                  className={`absolute left-0 top-0 bottom-0 w-1 ${
                    priority === 'stat' ? 'bg-rose-500' : priority === 'expedited' ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                />
                <div className="pl-2 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-sm text-slate-900 dark:text-white">{displayName}</span>
                    <span className="font-mono text-[11px] font-semibold text-slate-500 bg-white dark:bg-[#0e1511] px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-[#223229]">
                      {patient.id || 'N/A'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-slate-600 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-[#12464e] dark:text-[#aceba7]" />
                      {displayLocation}
                    </span>
                    <span>•</span>
                    <span className="font-mono font-bold text-[#12464e] dark:text-[#aceba7]">
                      SINBAD {actualScore}/6
                    </span>
                    <span>•</span>
                    <span className="font-mono font-semibold">{actualArea.toFixed(2)} cm²</span>
                    <span>•</span>
                    <span className={`font-mono font-bold ${actualInfection >= 60 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      Infection {actualInfection.toFixed(0)}%
                    </span>
                  </div>
                </div>

                <span
                  className={`px-3 py-1 rounded-full text-[10.5px] font-extrabold uppercase tracking-wider border ${
                    (priorityMeta[priority] || priorityMeta.expedited).badge
                  }`}
                >
                  {priority === 'stat' ? 'STAT Priority' : priority === 'expedited' ? 'Expedited' : 'Routine'}
                </span>
              </div>

              {/* Receiving Service Selector */}
              <div>
                <label className="block font-bold text-[#12464e] dark:text-[#aceba7] mb-1.5">
                  Receiving Specialty Unit
                </label>
                <ClinicalSelect
                  value={department}
                  onChange={setDepartment}
                  options={SPECIALTY_SERVICES.map((svc) => ({
                    value: svc.id,
                    label: svc.label,
                    subtitle: svc.sla
                  }))}
                />
                <p className="text-[11px] text-slate-400 mt-1">{selectedService.sla}</p>
              </div>

              {/* Priority Routing Cards */}
              <div>
                <label className="block font-bold text-[#12464e] dark:text-[#aceba7] mb-1.5">
                  Clinical Urgency &amp; SLA
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {Object.entries(priorityMeta).map(([key, meta]) => {
                    const active = priority === key
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setPriority(key)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? key === 'stat'
                              ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/40 ring-1 ring-rose-500/30'
                              : key === 'expedited'
                              ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/35 ring-1 ring-amber-500/30'
                              : 'border-[#12464e] bg-[#12464e]/5 dark:bg-[#aceba7]/10 ring-1 ring-[#12464e]/25'
                            : 'border-slate-200 dark:border-[#223229] bg-slate-50/60 dark:bg-[#131d17] hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-slate-900 dark:text-white">
                          <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
                          <span>{meta.label}</span>
                        </div>
                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                          {meta.desc}
                        </p>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Live Editable Clinical Handover Notes */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-bold text-[#12464e] dark:text-[#aceba7]">
                    Clinical Handover Summary
                  </label>
                  <button
                    type="button"
                    onClick={handleCopyHandover}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-[#12464e] dark:hover:text-[#aceba7] cursor-pointer"
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                    <span>{copied ? 'Copied' : 'Copy text'}</span>
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={clinicalNotes}
                  onChange={(e) => setClinicalNotes(e.target.value)}
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50/60 dark:bg-[#131d17] text-slate-800 dark:text-slate-100 text-xs leading-relaxed focus:outline-none focus:border-[#12464e] dark:focus:border-[#aceba7] resize-y"
                />
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Footer Actions */}
              <div className="pt-3 flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-[#223229]">
                <button
                  onClick={handleClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDispatch}
                  disabled={isDispatching || !clinicalNotes.trim()}
                  className={`px-5 py-2.5 text-xs font-bold text-white rounded-xl shadow-md transition-all active:scale-[0.98] flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
                    priority === 'stat'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-[#12464e] hover:bg-[#175862]'
                  }`}
                >
                  {isDispatching ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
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
            </>
          )}
        </div>
      </div>
    </div>
  )
}
