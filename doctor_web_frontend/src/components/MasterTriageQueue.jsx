import React, { useState, useEffect } from 'react'
import {
  Users,
  Search,
  ChevronRight,
  ShieldAlert,
  Flame,
  Activity,
  ArrowUpRight,
  TrendingUp,
  AlertTriangle,
  Layers,
  HeartCrack,
  Calendar,
  Database,
  MapPin,
  CheckCircle2,
  ArrowDownWideNarrow
} from 'lucide-react'

function formatPatientName(name) {
  if (!name) return 'Unnamed Patient'
  const str = String(name).trim()
  if (!str) return 'Unnamed Patient'
  return str
    .split(/\s+/)
    .map((word) => {
      if (word.includes('-') || word === word.toUpperCase()) return word
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    })
    .join(' ')
}

function getInitials(name) {
  const parts = formatPatientName(name)
    .replace(/^Patient\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return 'PT'
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function formatLocationLabel(loc) {
  if (!loc) return 'Unspecified Site'
  const raw = String(loc).replace(/_/g, ' ').trim()
  const lower = raw.toLowerCase()
  if (!raw || lower === 'none' || lower === 'n/a' || lower === 'unknown') return 'Unspecified Site'
  if (lower === 'forefoot') return 'Plantar Forefoot'
  if (lower === 'hindfoot') return 'Plantar Hindfoot'
  if (lower === 'midfoot') return 'Midfoot Arch'
  return raw
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function getTriagePresentation(triageLevel, score) {
  const raw = String(triageLevel || '').replace(/_/g, ' ').trim()
  const upper = raw.toUpperCase()

  let label = raw
    ? raw
        .toLowerCase()
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')
    : score >= 4
    ? 'Critical Emergency'
    : score >= 2
    ? 'Moderate Risk'
    : 'Low Concern'

  if (upper.includes('CRITICAL') || upper.includes('EMERGENCY') || upper.includes('SURGICAL')) {
    if (upper.includes('CRITICAL SURGICAL EMERGENCY')) label = 'Critical Emergency'
    return {
      label,
      pillClass:
        'bg-rose-50/90 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200/90 dark:border-rose-800/70',
      dotClass: 'bg-rose-500 animate-pulse',
      railClass: 'bg-rose-500'
    }
  }

  if (upper.includes('URGENT') || upper.includes('RE-VERIFY') || upper.includes('HIGH')) {
    return {
      label,
      pillClass:
        'bg-amber-50/95 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200/90 dark:border-amber-800/70',
      dotClass: 'bg-amber-500',
      railClass: 'bg-amber-400'
    }
  }

  if (upper.includes('MODERATE') || score >= 2) {
    return {
      label,
      pillClass:
        'bg-amber-50/80 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60',
      dotClass: 'bg-amber-400',
      railClass: 'bg-amber-300'
    }
  }

  return {
    label,
    pillClass:
      'bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200/90 dark:border-emerald-800/70',
    dotClass: 'bg-emerald-500',
    railClass: 'bg-emerald-400'
  }
}

export default function MasterTriageQueue({
  cases = [],
  appointments = [],
  loggedInDoctor,
  selectedDate = 'ALL',
  onSelectDate,
  streamStatus,
  onSelectPatient,
  onNewAssessment,
  onOpenArchitectureModal,
  onUpdateAppointmentStatus
}) {
  const [searchTerm, setSearchTerm] = useState('')
  const [activeFilter, setActiveFilter] = useState('all')
  const [showAllAppointments, setShowAllAppointments] = useState(false)
  const [updatingApptId, setUpdatingApptId] = useState(null)

  const handleApptAction = async (e, apptId, nextStatus) => {
    e.stopPropagation()
    if (!onUpdateAppointmentStatus || !apptId) return
    setUpdatingApptId(apptId)
    try {
      await onUpdateAppointmentStatus(apptId, nextStatus)
    } catch (err) {
      console.error('Failed to update appointment status:', err)
    } finally {
      setUpdatingApptId(null)
    }
  }

  const getAppointmentBadgeClass = (rawStatus) => {
    const s = String(rawStatus || 'REQUESTED').toUpperCase()
    if (s === 'CONFIRMED') return 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60'
    if (s === 'COMPLETED') return 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border-teal-200/80 dark:border-teal-800/60'
    if (s === 'CANCELLED') return 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-800/60'
    return 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60'
  }

  // Always sorted by SINBAD severity score descending
  const sortedCases = [...cases].sort((a, b) => (b.calculatedSinbad || 0) - (a.calculatedSinbad || 0))

  const criticalCount = sortedCases.filter((c) => (c.calculatedSinbad || 0) >= 4).length
  const infectedCount = sortedCases.filter((c) => (c.infectionRiskPercent || 0) >= 60).length
  const avgWoundArea = (
    sortedCases.reduce((acc, c) => acc + (c.woundAreaCm2 || 0), 0) / (sortedCases.length || 1)
  ).toFixed(2)

  const lowRiskCases = sortedCases.filter((c) => (c.calculatedSinbad || 0) <= 1)
  const modRiskCases = sortedCases.filter((c) => (c.calculatedSinbad || 0) >= 2 && (c.calculatedSinbad || 0) <= 3)
  const urgentRiskCases = sortedCases.filter((c) => (c.calculatedSinbad || 0) >= 4)
  const verifiedCasesCount = sortedCases.filter((c) => Boolean(c.verifiedByDoctor)).length

  const totalCount = sortedCases.length
  const lowPercent = totalCount > 0 ? Math.round((lowRiskCases.length / totalCount) * 100) : 0
  const modPercent = totalCount > 0 ? Math.round((modRiskCases.length / totalCount) * 100) : 0
  const urgentPercent = totalCount > 0 ? Math.max(0, 100 - lowPercent - modPercent) : 0

  const DONUT_C = 2 * Math.PI * 40
  const lowArc = totalCount > 0 ? (lowRiskCases.length / totalCount) * DONUT_C : 0
  const modArc = totalCount > 0 ? (modRiskCases.length / totalCount) * DONUT_C : 0
  const urgentArc = totalCount > 0 ? (urgentRiskCases.length / totalCount) * DONUT_C : 0

  const filteredQueue = sortedCases.filter((item) => {
    const matchesSearch =
      item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.locationLabel.toLowerCase().includes(searchTerm.toLowerCase())

    if (activeFilter === 'critical') return matchesSearch && (item.calculatedSinbad >= 4)
    if (activeFilter === 'moderate') return matchesSearch && (item.calculatedSinbad >= 2 && item.calculatedSinbad < 4)
    return matchesSearch
  })

  const [currentTime, setCurrentTime] = useState(new Date())

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000)
    return () => clearInterval(timer)
  }, [])

  const hour = currentTime.getHours()
  let greeting = 'Good Evening'
  if (hour >= 5 && hour < 12) greeting = 'Good Morning'
  else if (hour >= 12 && hour < 17) greeting = 'Good Afternoon'

  return (
    <div className="relative flex flex-col gap-5 p-4 sm:p-6 md:p-8 max-w-7xl mx-auto w-full min-w-0 pb-12">
      {/* 1. Combined Doctor Greeting & Clinical Schedule Card */}
      <div className="relative z-10 glass-panel-luxury p-5 sm:p-6 rounded-2xl sm:rounded-3xl border border-[#12464e]/10 dark:border-white/10 shadow-xs flex flex-col gap-4">
        {/* Top Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#12464e]/8 dark:border-white/5 pb-3.5">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#12464e] dark:text-white tracking-tight">
            {greeting}, {loggedInDoctor?.name || 'Doctor'}!
          </h2>
          <span className="text-[11px] font-mono font-bold px-3 py-1 rounded-full bg-[#12464e]/5 dark:bg-[#aceba7]/10 text-[#12464e] dark:text-[#aceba7] border border-[#12464e]/10 dark:border-[#aceba7]/20 w-fit">
            {loggedInDoctor?.department || 'Endocrinology & DFU Specialist'}
          </span>
        </div>

        {/* Live Patient-Booked Appointments Strip */}
        <div className="flex flex-col gap-2.5 min-w-0 w-full px-4 py-3 rounded-2xl bg-slate-50/80 dark:bg-[#0e1612]/70 border border-[#12464e]/10 dark:border-white/10 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs sm:text-sm font-bold text-[#12464e] dark:text-[#aceba7] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
              <span>Patient-Booked Clinic Appointments</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-[#12464e]/10 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]">
                {appointments.length} total
              </span>
              {appointments.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllAppointments((prev) => !prev)}
                  className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white dark:bg-[#141e18] border border-[#12464e]/20 text-[#12464e] dark:text-[#aceba7] hover:bg-slate-100 cursor-pointer"
                >
                  {showAllAppointments ? 'Show Top 6' : `View All (${appointments.length})`}
                </button>
              )}
            </div>
          </div>

          {appointments.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No upcoming clinic appointments booked by patients yet. New bookings from the mobile app or patient portal appear here automatically.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
              {(showAllAppointments ? appointments : appointments.slice(0, 6)).map((appt) => {
                const apptPid = appt.patientId || appt.patientIdentifier || ''
                const apptName = appt.name || appt.patientName || apptPid || 'Patient'
                const statusUpper = String(appt.status || 'REQUESTED').toUpperCase()
                const isBusy = updatingApptId === appt.id
                return (
                <div
                  key={appt.id || `${apptPid}-${appt.preferredDate}`}
                  onClick={() => apptPid && onSelectPatient && onSelectPatient(apptPid)}
                  className={`p-3 rounded-xl bg-white dark:bg-[#141e18] border transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                    statusUpper === 'CANCELLED'
                      ? 'border-rose-200/70 dark:border-rose-900/50 opacity-75'
                      : 'border-[#12464e]/12 dark:border-[#223229] hover:border-[#12464e]/35'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {formatPatientName(apptName)}
                      </span>
                      <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border shrink-0 ${getAppointmentBadgeClass(statusUpper)}`}>
                        {statusUpper}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono font-semibold text-[#12464e] dark:text-[#aceba7]">
                      {appt.preferredDate || 'TBD'}{appt.preferredTime ? ` · ${appt.preferredTime}` : ''}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {appt.reason || 'Diabetic foot follow-up'}
                    </p>
                  </div>

                  {onUpdateAppointmentStatus && appt.id && statusUpper !== 'CANCELLED' && statusUpper !== 'COMPLETED' && (
                    <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-100 dark:border-white/5">
                      {statusUpper !== 'CONFIRMED' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={(e) => handleApptAction(e, appt.id, 'CONFIRMED')}
                          className="flex-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 cursor-pointer"
                        >
                          Confirm
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => handleApptAction(e, appt.id, 'COMPLETED')}
                        className="flex-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-[#12464e] hover:opacity-90 text-white disabled:opacity-50 cursor-pointer"
                      >
                        Complete
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => handleApptAction(e, appt.id, 'CANCELLED')}
                        className="text-[10px] font-bold px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* 2. Metric KPIs (2x2 Grid) + Patient Population Risk Card (Side-by-Side as per user sketch) */}
      <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Side: 2x2 Grid of 4 KPI Metric Cards (7 cols) */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Card 1: Total Monitored Cases */}
          <div className="spotlight-card p-5 rounded-3xl bg-white/85 dark:bg-[#141c17]/90 border border-[#12464e]/10 dark:border-[#223229] shadow-xs hover:shadow-md flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Total Monitored Cases</span>
              <div className="p-2 rounded-xl bg-[#12464e]/10 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]">
                <Users className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-2xl font-black text-[#12464e] dark:text-white">{sortedCases.length}</span>
              <span className="text-[11px] font-bold text-emerald-600 dark:text-[#aceba7] flex items-center gap-0.5">
                <TrendingUp className="w-3 h-3" /> {streamStatus?.isConnected ? '1 Active Stream' : '0 Active Streams'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">Real-time edge sync connected</p>
          </div>

          {/* Card 2: Surgical Immediate */}
          <div className="spotlight-card p-5 rounded-3xl bg-white/85 dark:bg-[#141c17]/90 border border-rose-200 dark:border-rose-950/60 shadow-xs hover:shadow-md flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-rose-600 dark:text-rose-400">Surgical Immediate (≥4)</span>
              <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400">
                <ShieldAlert className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-2xl font-black text-rose-600 dark:text-rose-400">{criticalCount}</span>
              <span className="text-[10.5px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300">
                Priority Escalation
              </span>
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">Requires emergency limb salvage review</p>
          </div>

          {/* Card 3: Infection Gatekeeper */}
          <div className="spotlight-card p-5 rounded-3xl bg-white/85 dark:bg-[#141c17]/90 border border-[#12464e]/10 dark:border-[#223229] shadow-xs hover:shadow-md flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Infection Gatekeeper</span>
              <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600">
                <Flame className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-2xl font-black text-slate-800 dark:text-white">{infectedCount}</span>
              <span className="text-[11px] font-bold text-amber-600 flex items-center gap-0.5">
                ConvNeXt &gt; 60%
              </span>
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">Prescribed bacteriological culture</p>
          </div>

          {/* Card 4: Mean Wound Area */}
          <div className="spotlight-card p-5 rounded-3xl bg-white/85 dark:bg-[#141c17]/90 border border-[#12464e]/10 dark:border-[#223229] shadow-xs hover:shadow-md flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Mean Wound Area</span>
              <div className="p-2 rounded-xl bg-[#aceba7]/20 text-[#12464e] dark:text-[#aceba7]">
                <Layers className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-2xl font-black text-[#12464e] dark:text-[#aceba7]">{avgWoundArea} <span className="text-sm font-sans font-normal text-slate-400">cm²</span></span>
              <span className="text-[11px] font-mono text-slate-500">ArUco Calibrated</span>
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">Sub-millimeter planar precision</p>
          </div>
        </div>

        {/* Right Side: Patient Population Risk Card (5 cols, full height) */}
        <div className="lg:col-span-5 spotlight-card glass-panel-luxury p-6 sm:p-7 rounded-3xl border border-[#12464e]/12 dark:border-white/10 shadow-sm flex flex-col justify-between gap-4 h-full">
          <div className="flex items-center justify-between border-b border-[#12464e]/8 dark:border-white/5 pb-3">
            <div>
              <h3 className="text-lg font-bold text-[#12464e] dark:text-white tracking-wide">
                Patient Population Risk
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Stratified by SINBAD 6-Factor index
              </p>
            </div>
            <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-[#15221b] text-slate-600 dark:text-slate-300">
              Cohort: {sortedCases.length}
            </span>
          </div>

          {/* Donut Chart Visual with Center Metric & Breakdown */}
          <div className="flex flex-col sm:flex-row items-center justify-around gap-6 my-auto py-2">
            <div className="relative w-32 h-32 flex items-center justify-center shrink-0">
              <div className="absolute inset-0 rounded-full border border-dashed border-[#aceba7]/30 animate-orbit-slow pointer-events-none" />
              <svg className="w-28 h-28 transform -rotate-90" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="40" stroke="currentColor" className="text-slate-100 dark:text-slate-800" strokeWidth="10" fill="transparent" />
                {lowArc > 0 && (
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    stroke="#aceba7"
                    strokeWidth="10"
                    strokeDasharray={`${lowArc} ${DONUT_C - lowArc}`}
                    strokeDashoffset={0}
                    strokeLinecap="butt"
                    fill="transparent"
                  />
                )}
                {modArc > 0 && (
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    stroke="#f59e0b"
                    strokeWidth="10"
                    strokeDasharray={`${modArc} ${DONUT_C - modArc}`}
                    strokeDashoffset={-lowArc}
                    strokeLinecap="butt"
                    fill="transparent"
                  />
                )}
                {urgentArc > 0 && (
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    stroke="#f43f5e"
                    strokeWidth="10"
                    strokeDasharray={`${urgentArc} ${DONUT_C - urgentArc}`}
                    strokeDashoffset={-(lowArc + modArc)}
                    strokeLinecap="butt"
                    fill="transparent"
                  />
                )}
              </svg>
              <div className="absolute flex flex-col items-center justify-center text-center">
                <span className="text-2xl font-black text-[#12464e] dark:text-white leading-none">{sortedCases.length}</span>
                <span className="text-[9px] font-mono uppercase text-slate-400 font-bold mt-0.5">Monitored</span>
              </div>
            </div>

            {/* Breakdown Legend with Progress Bars */}
            <div className="flex flex-col gap-2.5 flex-1 max-w-[200px] w-full text-xs">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-300">
                    <span className="w-2 h-2 rounded-full bg-[#aceba7]" /> Low Risk
                  </span>
                  <span className="font-mono font-bold text-[#12464e] dark:text-[#aceba7]">{lowPercent}% ({lowRiskCases.length})</span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-[#aceba7] rounded-full transition-all duration-500" style={{ width: `${lowPercent}%` }} />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-300">
                    <span className="w-2 h-2 rounded-full bg-amber-500" /> Moderate
                  </span>
                  <span className="font-mono font-bold text-amber-500">{modPercent}% ({modRiskCases.length})</span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-amber-500 rounded-full transition-all duration-500" style={{ width: `${modPercent}%` }} />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-300">
                    <span className="w-2 h-2 rounded-full bg-[#f43f5e]" /> Urgent
                  </span>
                  <span className="font-mono font-bold text-rose-500">{urgentPercent}% ({urgentRiskCases.length})</span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-[#f43f5e] rounded-full transition-all duration-500" style={{ width: `${urgentPercent}%` }} />
                </div>
              </div>
            </div>
          </div>

          <div className="text-[10.5px] font-mono text-center text-slate-400 border-t border-[#12464e]/8 dark:border-white/5 pt-2">
            Physician Sign-Off Progress:{' '}
            <strong className="text-emerald-600 dark:text-[#aceba7]">
              {verifiedCasesCount} / {totalCount} Reviewed
            </strong>
          </div>
        </div>
      </div>

      {/* 3. Filter and Search Bar */}
      <div className="relative z-10 glass-panel-luxury p-4 rounded-3xl shadow-xs flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Filter by patient name, MRN, ulcer site..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-11 pr-4 py-2.5 rounded-2xl border border-slate-200 dark:border-[#223229] dark:bg-[#15221b] dark:text-white text-xs focus:outline-hidden focus:border-[#aceba7] focus:ring-1 focus:ring-[#aceba7] font-medium transition-all"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <div className="flex items-center gap-1 bg-[#12464e]/5 dark:bg-[#15221b] p-1.5 rounded-2xl border border-[#12464e]/10 dark:border-[#223229]">
            <button
              onClick={() => setActiveFilter('all')}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeFilter === 'all'
                  ? 'bg-[#12464e] dark:bg-[#aceba7] text-white dark:text-[#0e120f] shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#12464e] dark:hover:text-white'
              }`}
            >
              All Cases ({sortedCases.length})
            </button>
            <button
              onClick={() => setActiveFilter('critical')}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeFilter === 'critical'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-rose-500'
              }`}
            >
              Critical (≥4)
            </button>
            <button
              onClick={() => setActiveFilter('moderate')}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeFilter === 'moderate'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-amber-500'
              }`}
            >
              Moderate (2-3)
            </button>
          </div>
        </div>
      </div>

      {/* 4. Master Triage Patient Queue Table */}
      <div className="relative z-10 bg-white/95 dark:bg-[#111914]/95 backdrop-blur-xl rounded-3xl shadow-[0_14px_40px_-16px_rgba(18,70,78,0.16)] overflow-hidden border border-[#12464e]/12 dark:border-[#223229]">
        {/* Table Header Strip */}
        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#12464e]/8 dark:border-[#223229] bg-gradient-to-r from-[#f7faf8] via-white to-[#f7faf8] dark:from-[#131d17] dark:via-[#111914] dark:to-[#131d17]">
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-extrabold text-[#12464e] dark:text-white tracking-tight">
              Live Triage Roster
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[#12464e]/8 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]">
              {filteredQueue.length} {filteredQueue.length === 1 ? 'patient' : 'patients'}
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <ArrowDownWideNarrow className="w-3.5 h-3.5 text-[#12464e]/60 dark:text-[#aceba7]/70" />
            <span>Ranked by SINBAD Severity</span>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[1040px] border-collapse">
            <thead className="bg-[#f4f8f6]/90 dark:bg-[#15221b]/90 border-b border-[#12464e]/10 dark:border-[#223229] text-[#12464e]/65 dark:text-slate-400 font-extrabold uppercase text-[10px] tracking-[0.12em]">
              <tr>
                <th className="pl-6 pr-3 py-3.5 text-center w-16">Rank</th>
                <th className="px-4 py-3.5 text-left w-64">Patient</th>
                <th className="px-4 py-3.5 text-left w-48">Ulcer Site</th>
                <th className="px-4 py-3.5 text-right w-32">Surface Area</th>
                <th className="px-5 py-3.5 text-center w-44">Ulcer / Infection Signal</th>
                <th className="px-4 py-3.5 text-center w-40">SINBAD Index</th>
                <th className="px-4 py-3.5 text-center w-48">Triage Status</th>
                <th className="pl-3 pr-6 py-3.5 text-right w-32">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100/90 dark:divide-[#1e2d24]">
              {filteredQueue.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
                      <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                        No patients match the current triage filter
                      </p>
                      <p className="text-xs max-w-md">
                        {searchTerm || activeFilter !== 'all'
                          ? 'Try clearing your search query or switching back to All Cases.'
                          : 'Incoming patient screenings and clinic intakes will appear here in real time.'}
                      </p>
                      {(searchTerm || activeFilter !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchTerm('')
                            setActiveFilter('all')
                          }}
                          className="mt-1 px-3.5 py-1.5 rounded-xl bg-[#12464e] dark:bg-[#aceba7] text-white dark:text-[#0e120f] text-xs font-bold cursor-pointer"
                        >
                          Reset Filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : filteredQueue.map((item, index) => {
                const score = Math.max(0, Math.min(6, item.calculatedSinbad || 0))
                const isUrgent = score >= 4
                const isModerate = score >= 2 && score < 4
                const displayName = formatPatientName(item.name)
                const initials = getInitials(item.name)
                const locationText = formatLocationLabel(item.locationLabel)
                const isUnspecifiedLoc = locationText === 'Unspecified Site'
                const triage = getTriagePresentation(item.triageLevel, score)
                const riskPct = typeof item.infectionRiskPercent === 'number' ? item.infectionRiskPercent : null
                const isHighRisk = riskPct !== null && riskPct >= 60

                return (
                  <tr
                    key={item.id}
                    tabIndex={0}
                    onClick={() => onSelectPatient(item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelectPatient(item.id)
                      }
                    }}
                    className="group relative transition-all duration-150 cursor-pointer hover:bg-[#12464e]/[0.03] dark:hover:bg-[#aceba7]/[0.04] focus:outline-none focus-visible:bg-[#12464e]/[0.06]"
                  >
                    {/* Rank Badge + Subtle Left Severity Rail (colored strictly by clinical severity) */}
                    <td className="relative pl-6 pr-3 py-4 text-center">
                      <span
                        className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full transition-opacity ${triage.railClass} ${
                          isUrgent ? 'opacity-90' : isModerate ? 'opacity-70' : 'opacity-35 group-hover:opacity-100'
                        }`}
                      />
                      <span
                        className={`inline-flex items-center justify-center w-7 h-7 rounded-xl font-mono font-bold text-[11px] tabular-nums transition-transform group-hover:scale-105 ${
                          isUrgent
                            ? 'bg-gradient-to-br from-rose-500 to-rose-600 text-white shadow-[0_4px_12px_-2px_rgba(244,63,94,0.45)]'
                            : isModerate
                            ? 'bg-gradient-to-br from-amber-400 to-amber-500 text-white shadow-[0_4px_12px_-2px_rgba(245,158,11,0.4)]'
                            : 'bg-slate-100/90 dark:bg-[#18251e] text-slate-600 dark:text-slate-300 ring-1 ring-slate-200/80 dark:ring-[#26382e]'
                        }`}
                      >
                        {String(index + 1).padStart(2, '0')}
                      </span>
                    </td>

                    {/* Patient Avatar + Name + Crisp Single-Line MRN */}
                    <td className="px-4 py-4 text-left">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ring-1 ${
                            isUrgent
                              ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 ring-rose-200/80 dark:ring-rose-900/60'
                              : isModerate
                              ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 ring-amber-200/80 dark:ring-amber-900/60'
                              : 'bg-[#12464e]/8 dark:bg-[#182921] text-[#12464e] dark:text-[#aceba7] ring-[#12464e]/15 dark:ring-[#283e32]'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="flex flex-col min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-[13.5px] text-slate-900 dark:text-white tracking-tight truncate group-hover:text-[#12464e] dark:group-hover:text-[#aceba7] transition-colors">
                              {displayName}
                            </span>
                            {item.verifiedByDoctor && (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-500 shrink-0"
                                title="Physician Verified"
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1">
                            <span className="inline-flex items-center font-mono text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100/80 dark:bg-[#16231c] px-2 py-0.5 rounded-md border border-slate-200/70 dark:border-[#24352b] w-fit whitespace-nowrap">
                              {item.id}
                            </span>
                            {(item.scanCount || 1) > 1 && (
                              <span className="inline-flex items-center font-mono text-[10px] font-bold text-[#12464e] dark:text-[#aceba7] bg-[#12464e]/8 dark:bg-[#aceba7]/10 px-1.5 py-0.5 rounded-md border border-[#12464e]/15 dark:border-[#aceba7]/25">
                                {item.scanCount} scans
                              </span>
                            )}
                            {item.reverificationRequested && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-700">
                                <AlertTriangle className="w-3 h-3" />
                                Re-Verify
                              </span>
                            )}
                          </div>
                          {item.reverificationRequested && (item.reverifyNotes || item.patientNotes) && (
                            <p className="text-[10.5px] text-amber-700 dark:text-amber-300/90 mt-1 truncate max-w-[210px]" title={item.reverifyNotes || item.patientNotes}>
                              Note: {item.reverifyNotes || item.patientNotes}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>

                    {/* Ulcer Site Location */}
                    <td className="px-4 py-4 text-left">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11.5px] font-semibold border whitespace-nowrap max-w-[195px] ${
                          isUnspecifiedLoc
                            ? 'bg-slate-50 dark:bg-[#141e18] border-slate-200/70 dark:border-[#223229] text-slate-400 dark:text-slate-500 italic font-medium'
                            : 'bg-[#f4f8f6] dark:bg-[#16241d] border-[#12464e]/12 dark:border-[#24362c] text-[#12464e] dark:text-slate-200'
                        }`}
                        title={locationText}
                      >
                        <MapPin className="w-3 h-3 opacity-60 shrink-0" />
                        <span className="truncate">{locationText}</span>
                      </span>
                    </td>

                    {/* AI Surface Area */}
                    <td className="px-4 py-4 text-right tabular-nums">
                      {item.woundAreaCm2 ? (
                        <div className="inline-flex items-baseline gap-1 font-mono">
                          <span className="text-[13.5px] font-extrabold text-[#12464e] dark:text-[#aceba7]">
                            {item.woundAreaCm2.toFixed(2)}
                          </span>
                          <span className="text-[10.5px] font-semibold text-slate-400">cm²</span>
                        </div>
                      ) : (
                        <span className="text-xs font-mono text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>

                    {/* ConvNeXt Sepsis Probability */}
                    <td className="px-5 py-4 text-center">
                      {riskPct !== null ? (
                        <div className="flex flex-col items-center gap-1.5">
                          <span
                            className={`text-[12px] font-extrabold font-mono tabular-nums ${
                              isHighRisk
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-[#12464e] dark:text-teal-300'
                            }`}
                          >
                            {riskPct.toFixed(1)}%
                          </span>
                          <div className="w-24 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden ring-1 ring-inset ring-black/5 dark:ring-white/5">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                isHighRisk
                                  ? 'bg-gradient-to-r from-amber-500 via-rose-500 to-rose-600'
                                  : 'bg-gradient-to-r from-teal-500 to-emerald-400'
                              }`}
                              style={{ width: `${Math.min(Math.max(riskPct, 4), 100)}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs font-mono text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>

                    {/* SINBAD Severity Score with 6-Pip Visual Meter */}
                    <td className="px-4 py-4 text-center">
                      <div className="inline-flex flex-col items-center gap-1.5">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-lg font-mono font-extrabold text-[11.5px] tabular-nums tracking-tight border ${
                            isUrgent
                              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border-rose-200/90 dark:border-rose-900'
                              : isModerate
                              ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border-amber-200/90 dark:border-amber-900'
                              : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border-emerald-200/90 dark:border-emerald-900'
                          }`}
                        >
                          {score} / 6
                        </span>
                        <div className="flex items-center gap-1" aria-hidden="true">
                          {[1, 2, 3, 4, 5, 6].map((pip) => (
                            <span
                              key={pip}
                              className={`w-2 h-1 rounded-full transition-colors ${
                                pip <= score
                                  ? isUrgent
                                    ? 'bg-rose-500'
                                    : isModerate
                                    ? 'bg-amber-400'
                                    : 'bg-emerald-500'
                                  : 'bg-slate-200 dark:bg-slate-700/80'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    </td>

                    {/* Semantic Triage Status Pill */}
                    <td className="px-4 py-4 text-center">
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold tracking-tight border whitespace-nowrap shadow-2xs ${triage.pillClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${triage.dotClass}`} />
                        <span>{triage.label}</span>
                      </span>
                    </td>

                    {/* Action Button */}
                    <td className="pl-3 pr-6 py-4 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          onSelectPatient(item.id)
                        }}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-[#12464e]/8 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] group-hover:bg-[#12464e] group-hover:text-white dark:group-hover:bg-[#aceba7] dark:group-hover:text-[#0e120f] font-bold text-xs border border-[#12464e]/15 dark:border-[#aceba7]/25 transition-all duration-200 cursor-pointer shadow-2xs"
                      >
                        <span>Examine</span>
                        <ChevronRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
