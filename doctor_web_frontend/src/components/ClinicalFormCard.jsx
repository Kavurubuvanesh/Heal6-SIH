import React, { useState, useRef, useEffect } from 'react'
import ClinicalSelect from './ClinicalSelect'
import { lookupMobilePatients, fetchPatientQueue } from '../services/api'
import {
  MapPin,
  HeartCrack,
  Activity,
  AlertCircle,
  Layers,
  Sparkles,
  ArrowRight,
  Loader2,
  Check,
  User,
  Calendar,
  Tag,
  Stethoscope,
  ClipboardList,
  RotateCcw,
  UserCheck,
  Search,
  Smartphone
} from 'lucide-react'

export default function ClinicalFormCard({
  existingPatients = [],
  linkedPatientId = null,
  onSelectExistingPatient,
  onSelectMobilePatient,
  onClearIntake,
  patientName = '',
  setPatientName,
  patientAge = '',
  setPatientAge,
  patientGender = 'Male',
  setPatientGender,
  diabetesType = 'Type 2 DM',
  setDiabetesType,
  hba1c = '',
  setHba1c,
  patientEmail = '',
  setPatientEmail,
  patientPhone = '',
  setPatientPhone,
  locationLabel = '',
  setLocationLabel,
  siteHindfoot,
  setSiteHindfoot,
  ischemia,
  setIschemia,
  neuropathy,
  setNeuropathy,
  depthDeep,
  setDepthDeep,
  hasInfection = false,
  setHasInfection,
  onRunAnalysis,
  isAnalyzing,
  analysisStep = ''
}) {
  const [mobileSearch, setMobileSearch] = useState('')
  const [mobileMatches, setMobileMatches] = useState([])
  const [searchingMobile, setSearchingMobile] = useState(false)
  const mobileTimerRef = useRef(null)
  const mobileSeqRef = useRef(0)

  const [existingSearch, setExistingSearch] = useState('')
  const [remoteExistingPatients, setRemoteExistingPatients] = useState([])
  const [searchingExisting, setSearchingExisting] = useState(false)
  const existingTimerRef = useRef(null)
  const existingSeqRef = useRef(0)

  useEffect(() => {
    return () => {
      if (mobileTimerRef.current) clearTimeout(mobileTimerRef.current)
      if (existingTimerRef.current) clearTimeout(existingTimerRef.current)
    }
  }, [])

  const handleSearchMobile = (val) => {
    setMobileSearch(val)
    const trimmed = val.trim()
    if (mobileTimerRef.current) clearTimeout(mobileTimerRef.current)
    if (trimmed.length < 2) {
      mobileSeqRef.current += 1
      setMobileMatches([])
      setSearchingMobile(false)
      return
    }
    setSearchingMobile(true)
    const seq = ++mobileSeqRef.current
    mobileTimerRef.current = setTimeout(async () => {
      try {
        const res = await lookupMobilePatients(trimmed)
        if (seq !== mobileSeqRef.current) return
        if (res.success) {
          setMobileMatches(res.patients || [])
        }
      } finally {
        if (seq === mobileSeqRef.current) setSearchingMobile(false)
      }
    }, 300)
  }

  const handleSearchExisting = (val) => {
    setExistingSearch(val)
    const trimmed = val.trim()
    if (existingTimerRef.current) clearTimeout(existingTimerRef.current)
    if (trimmed.length < 2) {
      existingSeqRef.current += 1
      setRemoteExistingPatients([])
      setSearchingExisting(false)
      return
    }
    setSearchingExisting(true)
    const seq = ++existingSeqRef.current
    existingTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetchPatientQueue({ search: trimmed, limit: 50 })
        if (seq !== existingSeqRef.current) return
        if (res.success && Array.isArray(res.data)) {
          setRemoteExistingPatients(res.data)
        }
      } finally {
        if (seq === existingSeqRef.current) setSearchingExisting(false)
      }
    }, 300)
  }

  const mergedExistingPatients = React.useMemo(() => {
    const byId = new Map()
    for (const p of existingPatients) {
      if (p?.id) byId.set(p.id, p)
    }
    for (const p of remoteExistingPatients) {
      if (p?.id && !byId.has(p.id)) byId.set(p.id, p)
    }
    const q = existingSearch.trim().toLowerCase()
    const list = Array.from(byId.values())
    if (!q) return list
    return list.filter(
      (p) =>
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.id || '').toLowerCase().includes(q)
    )
  }, [existingPatients, remoteExistingPatients, existingSearch])

  const existingPatientOptions = [
    { value: '', label: 'New Walk-In Patient (Create Fresh MRN)' },
    ...mergedExistingPatients.map((p) => ({
      value: p.id,
      label: `${p.name || 'Patient'} (${p.id})`
    }))
  ]
  const toggleItems = [
    {
      id: 'site',
      label: 'Hindfoot / Midfoot Location',
      description: 'Heel or midfoot lesion (Deep space infection risk)',
      badge: 'Site: 1 pt',
      checked: siteHindfoot,
      onChange: setSiteHindfoot,
      icon: MapPin,
      altLabel: 'Forefoot (0 pt)'
    },
    {
      id: 'ischemia',
      label: 'Ischemia (Reduced Pulses)',
      description: 'Absent pedal pulses (ABI < 0.8) / limb ischemia',
      badge: 'Ischemia: 1 pt',
      checked: ischemia,
      onChange: setIschemia,
      icon: HeartCrack,
      altLabel: 'Intact (0 pt)'
    },
    {
      id: 'neuropathy',
      label: 'Neuropathy (Sensory Loss)',
      description: 'Insensate to 10g monofilament / vibration loss',
      badge: 'Neuropathy: 1 pt',
      checked: neuropathy,
      onChange: setNeuropathy,
      icon: Activity,
      altLabel: 'Intact (0 pt)'
    },
    {
      id: 'depth',
      label: 'Deep Tissue / Bone Depth',
      description: 'Ulcer probes to capsule, tendon, or visible bone',
      badge: 'Depth: 1 pt',
      checked: depthDeep,
      onChange: setDepthDeep,
      icon: Layers,
      altLabel: 'Superficial (0 pt)'
    },
    {
      id: 'infection',
      label: 'Active Clinical Infection',
      description: 'Purulence or >=2 IWGDF inflammatory signs (erythema, warmth, edema)',
      badge: 'Infection: 1 pt',
      checked: hasInfection,
      onChange: (val) => setHasInfection && setHasInfection(val),
      icon: AlertCircle,
      altLabel: 'None / Subtle (0 pt)'
    }
  ]

  return (
    <div className="spotlight-card glass-panel-luxury rounded-3xl p-5 border border-slate-200/80 dark:border-white/10 shadow-xl flex flex-col justify-between gap-4 transition-all h-full w-full relative overflow-visible group">
      {/* Card Header */}
      <div className="flex items-center justify-between border-b border-[#12464e]/10 dark:border-[#223229] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] flex items-center justify-center border border-[#aceba7]/30 shadow-inner">
            <Stethoscope className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-base font-serif-luxury font-semibold text-slate-900 dark:text-white tracking-wide">
              Physician Clinical Parameters
            </h3>
          </div>
        </div>
        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/20 dark:bg-[#aceba7]/10 px-2.5 py-0.5 rounded-full border border-[#aceba7]/30">
          Patient Intake & SINBAD
        </span>
      </div>

      {/* 1. Patient Details & Clinical Registry Fields */}
      <div className="bg-white/60 dark:bg-[#0c1524]/60 rounded-2xl p-3.5 border border-slate-200/70 dark:border-white/5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-3.5 h-3.5 text-[#12464e] dark:text-[#aceba7]" />
            <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Patient &amp; Registry Intake Details
            </span>
          </div>
          {onClearIntake && (
            <button
              type="button"
              onClick={onClearIntake}
              className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Clear / New Walk-In</span>
            </button>
          )}
        </div>

        {/* Optional Follow-Up Link to Existing Patient (never carries over old foot photograph) */}
        {onSelectExistingPatient && (
          <div className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-[#0e120f]/70 border border-slate-200/80 dark:border-white/10 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <UserCheck className="w-3 h-3 text-[#12464e] dark:text-[#aceba7]" />
                <span>Link to Existing Patient (Optional Follow-Up)</span>
              </label>
              {linkedPatientId && (
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  Linked: {linkedPatientId}
                </span>
              )}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={existingSearch}
                onChange={(e) => handleSearchExisting(e.target.value)}
                placeholder="Search full clinic registry by name or MRN (finds patients #101+)..."
                className="w-full pl-8 pr-8 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0e120f]/80 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7]"
              />
              {searchingExisting && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#12464e] absolute right-2.5 top-1/2 -translate-y-1/2" />
              )}
            </div>
            <ClinicalSelect
              size="sm"
              value={linkedPatientId || ''}
              onChange={(val) => onSelectExistingPatient(val, mergedExistingPatients.find((p) => p.id === val) || null)}
              options={existingPatientOptions}
              placeholder="New Walk-In Patient (Create Fresh MRN)"
              buttonClassName="dark:bg-[#0e120f]/90"
            />
            {linkedPatientId && (
              <p className="text-[10px] text-emerald-700 dark:text-emerald-300/90 font-medium">
                Demographics loaded for {linkedPatientId}. Upload today&apos;s fresh foot photograph on the left before running analysis.
              </p>
            )}
          </div>
        )}

        {/* Link to Registered Mobile Patient App Account (syncs clinic scan straight into patient's mobile history) */}
        {onSelectMobilePatient && (
          <div className="p-2.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-800/60 space-y-1.5">
            <label className="text-[10px] font-mono font-semibold uppercase text-teal-800 dark:text-teal-300 flex items-center gap-1.5">
              <Smartphone className="w-3 h-3" />
              <span>Link Registered Mobile App Patient (Optional)</span>
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={mobileSearch}
                onChange={(e) => handleSearchMobile(e.target.value)}
                placeholder="Search mobile patient by name, email, or phone..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-teal-200 dark:border-teal-800 bg-white dark:bg-[#0e120f]/80 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-teal-500"
              />
              {searchingMobile && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600 absolute right-2.5 top-1/2 -translate-y-1/2" />
              )}
            </div>
            {mobileMatches.length > 0 && (
              <div className="max-h-32 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5 rounded-lg bg-white dark:bg-[#111914] border border-slate-200 dark:border-white/10">
                {mobileMatches.map((m) => (
                  <button
                    key={m.userId}
                    type="button"
                    onClick={() => {
                      onSelectMobilePatient(m)
                      setMobileSearch(`${m.name} (${m.email || m.patientId})`)
                      setMobileMatches([])
                    }}
                    className="w-full text-left px-2.5 py-1.5 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition-colors cursor-pointer flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                      {m.name} <span className="font-normal text-slate-500">· {m.email || m.phone}</span>
                    </span>
                    <span className="font-mono text-[10px] font-bold text-teal-700 dark:text-[#aceba7] shrink-0">
                      {m.patientId}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {/* Patient Name */}
          <div>
            <label className="block text-[10px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
              Patient Full Name
            </label>
            <div className="relative">
              <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={patientName}
                onChange={(e) => setPatientName && setPatientName(e.target.value)}
                placeholder="Enter patient full name"
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 dark:bg-[#0e120f]/80 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7] transition-all"
              />
            </div>
          </div>

          {/* Age & Gender */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
                Age
              </label>
              <input
                type="number"
                min="1"
                max="120"
                value={patientAge}
                placeholder="Years"
                onChange={(e) => setPatientAge && setPatientAge(e.target.value === '' ? '' : Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 dark:bg-[#0e120f]/80 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7] transition-all font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
                Gender
              </label>
              <ClinicalSelect
                size="sm"
                value={patientGender}
                onChange={(val) => setPatientGender && setPatientGender(val)}
                options={['Male', 'Female', 'Other']}
                buttonClassName="dark:bg-[#0e120f]/80"
              />
            </div>
          </div>

          {/* Diabetes History */}
          <div>
            <label className="block text-[10px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
              Diabetes History & Duration
            </label>
            <div className="relative">
              <Activity className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={diabetesType}
                onChange={(e) => setDiabetesType && setDiabetesType(e.target.value)}
                placeholder="e.g. Type 2 DM (14 yrs)"
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 dark:bg-[#0e120f]/80 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7] transition-all"
              />
            </div>
          </div>

          {/* Anatomical Wound Site */}
          <div>
            <label className="block text-[10px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
              Anatomical Wound Site
            </label>
            <div className="relative">
              <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={locationLabel}
                onChange={(e) => setLocationLabel && setLocationLabel(e.target.value)}
                placeholder="e.g. Right Plantar Hindfoot / Heel"
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 dark:bg-[#0e120f]/80 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7] transition-all"
              />
            </div>
          </div>

          {/* Latest HbA1c % */}
          <div>
            <label className="block text-[10px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
              Latest HbA1c % (Optional)
            </label>
            <input
              type="text"
              value={hba1c}
              onChange={(e) => setHba1c && setHba1c(e.target.value)}
              placeholder="e.g. 7.8%"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 dark:bg-[#0e120f]/80 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7] transition-all"
            />
          </div>

          {/* Patient Email (Mobile Sync) */}
          <div>
            <label className="block text-[11px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
              Patient Email (Mobile Sync)
            </label>
            <input
              type="email"
              value={patientEmail}
              onChange={(e) => setPatientEmail && setPatientEmail(e.target.value)}
              placeholder="patient@example.com"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 dark:bg-[#0e120f]/80 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7] transition-all"
            />
          </div>

          {/* Patient Phone (SMS / Mobile Sync) */}
          <div>
            <label className="block text-[11px] font-mono font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">
              Patient Phone (Optional)
            </label>
            <input
              type="tel"
              value={patientPhone}
              onChange={(e) => setPatientPhone && setPatientPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 dark:bg-[#0e120f]/80 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7] transition-all"
            />
          </div>
        </div>
      </div>

      {/* 2. 4 Physician SINBAD Parameter Toggles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {toggleItems.map((item) => {
          const Icon = item.icon

          return (
            <div
              key={item.id}
              onClick={() => item.onChange(!item.checked)}
              className={`p-3 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between gap-2 shadow-xs ${
                item.checked
                  ? 'bg-[#aceba7]/10 dark:bg-[#12464e]/40 border-[#aceba7]/60 dark:border-[#aceba7]/40 shadow-sm'
                  : 'bg-white/70 dark:bg-[#0e120f]/60 border-slate-200/80 dark:border-white/5 hover:border-slate-300 dark:hover:border-white/15'
              }`}
            >
              {/* Top Row: Icon + Badge on Left, Toggle on Right */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className={`p-1 rounded-lg transition-colors ${
                      item.checked
                        ? 'bg-[#12464e] dark:bg-[#aceba7] text-[#aceba7] dark:text-[#0e120f] shadow-xs'
                        : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <span
                    className={`text-[9.5px] font-bold font-mono px-2 py-0.5 rounded-full border ${
                      item.checked
                        ? 'bg-[#aceba7]/20 border-[#aceba7]/40 text-[#12464e] dark:text-[#aceba7]'
                        : 'bg-slate-200/80 dark:bg-slate-800/80 border-slate-300 dark:border-white/10 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {item.checked ? item.badge : item.altLabel}
                  </span>
                </div>

                {/* Modern iOS Toggle Switch */}
                <div className="relative inline-flex items-center shrink-0">
                  <div
                    className={`w-8 h-4.5 rounded-full transition-colors duration-200 ease-in-out ${
                      item.checked ? 'bg-[#aceba7]' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div
                      className={`w-3.5 h-3.5 bg-white rounded-full shadow-md transform transition-transform duration-200 ease-in-out flex items-center justify-center translate-y-0.5 ${
                        item.checked ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    >
                      {item.checked && <Check className="w-2.5 h-2.5 text-[#12464e] stroke-[3]" />}
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Row: Title & Subtitle */}
              <div>
                <h4 className="text-xs font-serif-luxury font-bold text-slate-900 dark:text-slate-100 tracking-wide">
                  {item.label}
                </h4>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                  {item.description}
                </p>
              </div>
            </div>
          )
        })}
      </div>

      {/* 3. Primary Action Button */}
      <div>
        <button
          onClick={onRunAnalysis}
          disabled={isAnalyzing}
          className={`w-full py-3 px-6 rounded-2xl font-serif-luxury text-sm tracking-wide text-[#0e120f] transition-all duration-200 flex items-center justify-center gap-2.5 shadow-xl cursor-pointer ${
            isAnalyzing
              ? 'bg-[#aceba7]/70 cursor-wait'
              : 'bg-[#aceba7] hover:bg-[#bbf0b7] hover:shadow-2xl hover:shadow-[#aceba7]/30 hover:scale-[1.01] active:scale-[0.99] border border-[#aceba7]/40'
          }`}
        >
          {isAnalyzing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-[#0e120f]" />
              <span className="font-sans font-bold text-xs">{analysisStep || 'Executing PyTorch ConvNeXt & UNet++ Pipeline...'}</span>
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4 text-[#12464e]" />
              <span className="font-bold text-[#12464e]">Run SINBAD Wound Analysis</span>
              <ArrowRight className="w-4 h-4 ml-1 text-[#12464e]" />
            </>
          )}
        </button>
      </div>
    </div>
  )
}
