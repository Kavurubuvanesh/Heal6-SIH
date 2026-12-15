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
  ArrowDownWideNarrow,
  RefreshCw,
  Archive,
  ArchiveRestore,
  Plus,
  Clock,
  X,
  ChevronLeft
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

function toLocalIsoDate(d = new Date()) {
  return d.toLocaleDateString('en-CA')
}

export default function MasterTriageQueue({
  cases = [],
  appointments = [],
  loggedInDoctor,
  selectedDate = 'ALL',
  onSelectDate,
  streamStatus,
  showArchived = false,
  onToggleShowArchived,
  queueLoading = false,
  queueError = '',
  onRefreshQueue,
  onArchivePatient,
  onUnarchivePatient,
  onSelectPatient,
  onNewAssessment,
  onOpenArchitectureModal,
  onUpdateAppointmentStatus,
  onRescheduleAppointment,
  onCreateAppointment
}) {
  const [searchTerm, setSearchTerm] = useState('')
  const [activeFilter, setActiveFilter] = useState('all')
  const [sortBy, setSortBy] = useState('severity') // 'severity' | 'newest' | 'area'
  const [currentPage, setCurrentPage] = useState(1)
  const PAGE_SIZE = 20

  const [showAllAppointments, setShowAllAppointments] = useState(false)
  const [apptDateFilter, setApptDateFilter] = useState('')
  const [apptStatusFilter, setApptStatusFilter] = useState('ALL')
  const [updatingApptId, setUpdatingApptId] = useState(null)
  const [apptError, setApptError] = useState('')
  const [archivingPatientId, setArchivingPatientId] = useState(null)

  // Reschedule Appointment Modal state
  const [rescheduleTarget, setRescheduleTarget] = useState(null)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleTime, setRescheduleTime] = useState('')
  const [rescheduleNotes, setRescheduleNotes] = useState('')
  const [rescheduleSaving, setRescheduleSaving] = useState(false)

  // Book Follow-Up Appointment Modal state
  const [bookModalOpen, setBookModalOpen] = useState(false)
  const [bookPatientId, setBookPatientId] = useState('')
  const [bookPatientName, setBookPatientName] = useState('')
  const [bookDate, setBookDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 7)
    return toLocalIsoDate(d)
  })
  const [bookTime, setBookTime] = useState('10:00 AM')
  const [bookReason, setBookReason] = useState('Diabetic Foot Follow-Up Review')
  const [bookNotes, setBookNotes] = useState('')
  const [bookSaving, setBookSaving] = useState(false)

  const todayIso = toLocalIsoDate()

  useEffect(() => {
    if (!rescheduleTarget && !bookModalOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (!rescheduleSaving) setRescheduleTarget(null)
        if (!bookSaving) setBookModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [rescheduleTarget, bookModalOpen, rescheduleSaving, bookSaving])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchTerm, activeFilter, sortBy, showArchived])

  const handleApptAction = async (e, apptId, nextStatus) => {
    e.stopPropagation()
    if (!onUpdateAppointmentStatus || !apptId) return
    setApptError('')
    setUpdatingApptId(apptId)
    try {
      await onUpdateAppointmentStatus(apptId, nextStatus)
    } catch (err) {
      setApptError(err?.message || 'Failed to update appointment status. Please retry.')
    } finally {
      setUpdatingApptId(null)
    }
  }

  const openRescheduleModal = (e, appt) => {
    e.stopPropagation()
    setApptError('')
    setRescheduleTarget(appt)
    setRescheduleDate((appt.preferredDate || todayIso).slice(0, 10))
    setRescheduleTime(appt.preferredTime || '10:00 AM')
    setRescheduleNotes(appt.notes || '')
  }

  const handleConfirmReschedule = async (e) => {
    e.preventDefault()
    if (!rescheduleTarget?.id || !onRescheduleAppointment) return
    setRescheduleSaving(true)
    setApptError('')
    try {
      await onRescheduleAppointment(rescheduleTarget.id, {
        preferredDate: rescheduleDate,
        preferredTime: rescheduleTime,
        notes: rescheduleNotes
      })
      setRescheduleTarget(null)
    } catch (err) {
      setApptError(err?.message || 'Could not reschedule appointment.')
    } finally {
      setRescheduleSaving(false)
    }
  }

  const handleConfirmBookFollowUp = async (e) => {
    e.preventDefault()
    if (!onCreateAppointment || !bookDate) return
    setBookSaving(true)
    setApptError('')
    try {
      await onCreateAppointment({
        patientIdentifier: bookPatientId.trim(),
        patientName: bookPatientName.trim() || 'Clinic Patient',
        preferredDate: bookDate,
        preferredTime: bookTime.trim() || '10:00 AM',
        reason: bookReason.trim() || 'Diabetic Foot Follow-Up Review',
        notes: bookNotes.trim()
      })
      setBookModalOpen(false)
      setBookPatientId('')
      setBookPatientName('')
      setBookNotes('')
    } catch (err) {
      setApptError(err?.message || 'Could not schedule follow-up appointment.')
    } finally {
      setBookSaving(false)
    }
  }

  const handleArchiveToggle = async (e, patientItem) => {
    e.stopPropagation()
    if (!patientItem?.id) return
    setArchivingPatientId(patientItem.id)
    try {
      if (showArchived || patientItem.isArchived) {
        if (onUnarchivePatient) await onUnarchivePatient(patientItem.id)
      } else {
        if (onArchivePatient) await onArchivePatient(patientItem.id)
      }
    } catch (err) {
      setApptError(err?.message || 'Could not update patient archive state.')
    } finally {
      setArchivingPatientId(null)
    }
  }

  const getAppointmentBadgeClass = (rawStatus) => {
    const s = String(rawStatus || 'REQUESTED').toUpperCase()
    if (s === 'CONFIRMED') return 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60'
    if (s === 'RESCHEDULED') return 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-800/60'
    if (s === 'COMPLETED') return 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border-teal-200/80 dark:border-teal-800/60'
    if (s === 'CANCELLED') return 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-800/60'
    return 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60'
  }

  const filteredAppointments = appointments.filter((appt) => {
    const st = String(appt.status || 'REQUESTED').toUpperCase()
    if (apptStatusFilter !== 'ALL' && st !== apptStatusFilter) return false
    if (apptDateFilter && !String(appt.preferredDate || '').startsWith(apptDateFilter)) return false
    return true
  })

  // Sort cases according to clinician selection
  const sortedCases = [...cases].sort((a, b) => {
    if (sortBy === 'newest') {
      return String(b.timestamp || b.generatedAt || '').localeCompare(String(a.timestamp || a.generatedAt || ''))
    }
    if (sortBy === 'area') {
      return Number(b.woundAreaCm2 || 0) - Number(a.woundAreaCm2 || 0)
    }
    const diff = (b.calculatedSinbad || 0) - (a.calculatedSinbad || 0)
    if (diff !== 0) return diff
    return String(b.timestamp || b.generatedAt || '').localeCompare(String(a.timestamp || a.generatedAt || ''))
  })

  const criticalCount = sortedCases.filter((c) => (c.calculatedSinbad || 0) >= 4).length
  const infectedCount = sortedCases.filter((c) => (c.infectionRiskPercent || 0) >= 60).length
  const avgWoundArea = (
    sortedCases.reduce((acc, c) => acc + (c.woundAreaCm2 || 0), 0) / (sortedCases.length || 1)
  ).toFixed(2)

  const lowRiskCases = sortedCases.filter((c) => (c.calculatedSinbad || 0) <= 1)
  const modRiskCases = sortedCases.filter((c) => (c.calculatedSinbad || 0) >= 2 && (c.calculatedSinbad || 0) <= 3)
  const urgentRiskCases = sortedCases.filter((c) => (c.calculatedSinbad || 0) >= 4)
  const verifiedCasesCount = sortedCases.filter((c) => Boolean(c.verifiedByDoctor)).length
  const reverifyCount = sortedCases.filter((c) => Boolean(c.reverificationRequested)).length

  const totalCount = sortedCases.length
  const lowPercent = totalCount > 0 ? Math.round((lowRiskCases.length / totalCount) * 100) : 0
  const modPercent = totalCount > 0 ? Math.round((modRiskCases.length / totalCount) * 100) : 0
  const urgentPercent = totalCount > 0 ? Math.max(0, 100 - lowPercent - modPercent) : 0

  const DONUT_C = 2 * Math.PI * 40
  const lowArc = totalCount > 0 ? (lowRiskCases.length / totalCount) * DONUT_C : 0
  const modArc = totalCount > 0 ? (modRiskCases.length / totalCount) * DONUT_C : 0
  const urgentArc = totalCount > 0 ? (urgentRiskCases.length / totalCount) * DONUT_C : 0

  const qLower = searchTerm.trim().toLowerCase()
  const filteredQueue = sortedCases.filter((item) => {
    const matchesSearch =
      !qLower ||
      String(item.name || '').toLowerCase().includes(qLower) ||
      String(item.id || '').toLowerCase().includes(qLower) ||
      String(item.locationLabel || '').toLowerCase().includes(qLower)

    if (!matchesSearch) return false
    const sc = Number(item.calculatedSinbad || 0)
    if (activeFilter === 'critical') return sc >= 4
    if (activeFilter === 'moderate') return sc >= 2 && sc < 4
    if (activeFilter === 'low') return sc < 2
    if (activeFilter === 'pending') return !item.verifiedByDoctor
    if (activeFilter === 'verified') return Boolean(item.verifiedByDoctor)
    if (activeFilter === 'reverify') return Boolean(item.reverificationRequested)
    return true
  })

  const totalPages = Math.max(1, Math.ceil(filteredQueue.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const pagedQueue = filteredQueue.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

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
              <span>Clinic Appointments Schedule</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={apptDateFilter}
                onChange={(e) => setApptDateFilter(e.target.value)}
                aria-label="Filter appointments by date"
                className="text-[11px] font-mono px-2 py-1 rounded-lg bg-white dark:bg-[#141e18] border border-[#12464e]/20 text-slate-700 dark:text-slate-200"
              />
              {apptDateFilter && (
                <button
                  type="button"
                  onClick={() => setApptDateFilter('')}
                  className="text-[10.5px] font-bold px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  All Dates
                </button>
              )}
              <button
                type="button"
                onClick={() => setApptDateFilter(apptDateFilter === todayIso ? '' : todayIso)}
                className={`text-[10.5px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer ${
                  apptDateFilter === todayIso
                    ? 'bg-[#12464e] text-white border-[#12464e]'
                    : 'bg-white dark:bg-[#141e18] border-[#12464e]/20 text-[#12464e] dark:text-[#aceba7]'
                }`}
              >
                Today
              </button>
              <select
                value={apptStatusFilter}
                onChange={(e) => setApptStatusFilter(e.target.value)}
                aria-label="Filter appointments by status"
                className="text-[11px] font-bold px-2 py-1 rounded-lg bg-white dark:bg-[#141e18] border border-[#12464e]/20 text-slate-700 dark:text-slate-200"
              >
                <option value="ALL">All Statuses</option>
                <option value="REQUESTED">Requested</option>
                <option value="CONFIRMED">Confirmed</option>
                <option value="RESCHEDULED">Rescheduled</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
              {onCreateAppointment && (
                <button
                  type="button"
                  onClick={() => {
                    setApptError('')
                    setBookModalOpen(true)
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#12464e] hover:opacity-90 text-white cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Book Follow-Up</span>
                </button>
              )}
              <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-[#12464e]/10 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]">
                {filteredAppointments.length} shown
              </span>
              {filteredAppointments.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllAppointments((prev) => !prev)}
                  className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white dark:bg-[#141e18] border border-[#12464e]/20 text-[#12464e] dark:text-[#aceba7] hover:bg-slate-100 cursor-pointer"
                >
                  {showAllAppointments ? 'Show Top 6' : `View All (${filteredAppointments.length})`}
                </button>
              )}
            </div>
          </div>

          {apptError && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
              <span>{apptError}</span>
              <button type="button" onClick={() => setApptError('')} className="cursor-pointer p-0.5">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {filteredAppointments.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {appointments.length === 0
                ? 'No upcoming clinic appointments booked yet. Patient requests and doctor-scheduled follow-ups appear here live.'
                : 'No appointments match the selected date or status filter.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
              {(showAllAppointments ? filteredAppointments : filteredAppointments.slice(0, 6)).map((appt) => {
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
                    <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-100 dark:border-white/5">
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
                      {onRescheduleAppointment && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={(e) => openRescheduleModal(e, appt)}
                          className="text-[10px] font-bold px-2 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 disabled:opacity-50 cursor-pointer"
                        >
                          Reschedule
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

      {/* 3. Filter, Sort & Archive Controls Bar */}
      <div className="relative z-10 glass-panel-luxury p-4 rounded-3xl shadow-xs flex flex-col gap-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="relative w-full md:w-96">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Filter by patient name, MRN, ulcer site..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-11 pr-4 py-2.5 rounded-2xl border border-slate-200 dark:border-[#223229] dark:bg-[#15221b] dark:text-white text-xs focus:outline-hidden focus:border-[#aceba7] focus:ring-1 focus:ring-[#aceba7] font-medium transition-all"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 justify-end">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Sort triage queue"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-white dark:bg-[#15221b] text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <option value="severity">Sort: SINBAD Severity</option>
              <option value="newest">Sort: Newest Scan</option>
              <option value="area">Sort: Largest Wound Area</option>
            </select>

            {onToggleShowArchived && (
              <button
                type="button"
                onClick={() => onToggleShowArchived(!showArchived)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  showArchived
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white dark:bg-[#15221b] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#223229] hover:border-[#12464e]/40'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{showArchived ? 'Viewing Archived' : 'Archived Cases'}</span>
              </button>
            )}

            {onRefreshQueue && (
              <button
                type="button"
                disabled={queueLoading}
                onClick={onRefreshQueue}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-white dark:bg-[#15221b] text-[#12464e] dark:text-[#aceba7] border border-slate-200 dark:border-[#223229] hover:border-[#12464e]/40 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${queueLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-[#12464e]/5 dark:bg-[#15221b] p-1.5 rounded-2xl border border-[#12464e]/10 dark:border-[#223229]">
          {[
            { id: 'all', label: `All (${sortedCases.length})`, activeClass: 'bg-[#12464e] dark:bg-[#aceba7] text-white dark:text-[#0e120f]' },
            { id: 'critical', label: `Critical ≥4 (${urgentRiskCases.length})`, activeClass: 'bg-rose-600 text-white' },
            { id: 'moderate', label: `Moderate 2–3 (${modRiskCases.length})`, activeClass: 'bg-amber-600 text-white' },
            { id: 'low', label: `Low 0–1 (${lowRiskCases.length})`, activeClass: 'bg-emerald-600 text-white' },
            { id: 'pending', label: `Pending (${totalCount - verifiedCasesCount})`, activeClass: 'bg-sky-700 text-white' },
            { id: 'verified', label: `Verified (${verifiedCasesCount})`, activeClass: 'bg-teal-700 text-white' },
            { id: 'reverify', label: `Re-Verify (${reverifyCount})`, activeClass: 'bg-amber-700 text-white' }
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setActiveFilter(f.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeFilter === f.id
                  ? `${f.activeClass} shadow-xs`
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#12464e] dark:hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {queueError && (
        <div className="relative z-10 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{queueError}</span>
          </div>
          {onRefreshQueue && (
            <button
              type="button"
              onClick={onRefreshQueue}
              className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
            >
              Retry Connection
            </button>
          )}
        </div>
      )}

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
              {queueLoading && filteredQueue.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                    Synchronizing live clinical triage queue...
                  </td>
                </tr>
              ) : filteredQueue.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
                      <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                        {showArchived ? 'No archived patient cases found' : 'No patients match the current triage filter'}
                      </p>
                      <p className="text-xs max-w-md">
                        {searchTerm || activeFilter !== 'all'
                          ? 'Try clearing your search query or switching back to All Cases.'
                          : showArchived
                          ? 'Discharged or archived patient charts will appear here.'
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
              ) : pagedQueue.map((item, pageIdx) => {
                const index = (safePage - 1) * PAGE_SIZE + pageIdx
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

                    {/* Action Buttons */}
                    <td className="pl-3 pr-6 py-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {(onArchivePatient || onUnarchivePatient) && (
                          <button
                            type="button"
                            disabled={archivingPatientId === item.id}
                            onClick={(e) => handleArchiveToggle(e, item)}
                            title={showArchived || item.isArchived ? 'Restore to Active Queue' : 'Archive / Discharge Patient'}
                            className="p-1.5 rounded-xl bg-slate-100 dark:bg-[#16231c] text-slate-500 dark:text-slate-300 hover:bg-amber-100 hover:text-amber-700 dark:hover:bg-amber-950/60 dark:hover:text-amber-300 border border-slate-200/80 dark:border-[#24352b] transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {showArchived || item.isArchived ? (
                              <ArchiveRestore className="w-3.5 h-3.5" />
                            ) : (
                              <Archive className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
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
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div className="px-6 py-3.5 border-t border-[#12464e]/10 dark:border-[#223229] flex items-center justify-between text-xs bg-slate-50/70 dark:bg-[#131d17]">
            <span className="text-slate-500 dark:text-slate-400 font-medium">
              Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredQueue.length)} of {filteredQueue.length} patients
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-[#15221b] border border-slate-200 dark:border-[#223229] font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <span className="font-mono font-bold text-[#12464e] dark:text-[#aceba7] px-2">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-[#15221b] border border-slate-200 dark:border-[#223229] font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Reschedule Appointment Modal */}
      {rescheduleTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setRescheduleTarget(null)}
        >
          <form
            onSubmit={handleConfirmReschedule}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#0e1511] rounded-3xl max-w-md w-full p-6 border border-slate-200 dark:border-[#223229] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#12464e] dark:text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
                <span>Reschedule Visit — {formatPatientName(rescheduleTarget.name || rescheduleTarget.patientId)}</span>
              </h3>
              <button type="button" onClick={() => { setApptError(''); setRescheduleTarget(null) }} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {apptError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {apptError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">New Date</label>
                <input
                  type="date"
                  required
                  min={todayIso}
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">Time Slot</label>
                <input
                  type="text"
                  value={rescheduleTime}
                  onChange={(e) => setRescheduleTime(e.target.value)}
                  placeholder="10:30 AM"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white font-semibold"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">Clinic Notes</label>
              <textarea
                rows={2}
                value={rescheduleNotes}
                onChange={(e) => setRescheduleNotes(e.target.value)}
                placeholder="Instructions or reason for reschedule..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={rescheduleSaving}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-[#12464e] text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {rescheduleSaving ? 'Saving...' : 'Save Reschedule'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Book Follow-Up Appointment Modal */}
      {bookModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setBookModalOpen(false)}
        >
          <form
            onSubmit={handleConfirmBookFollowUp}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#0e1511] rounded-3xl max-w-md w-full p-6 border border-slate-200 dark:border-[#223229] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#12464e] dark:text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
                <span>Book Confirmed Follow-Up Visit</span>
              </h3>
              <button type="button" onClick={() => { setApptError(''); setBookModalOpen(false) }} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {apptError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {apptError}
              </div>
            )}

            {sortedCases.length > 0 && (
              <div className="text-xs">
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">Select Patient from Queue</label>
                <select
                  value={bookPatientId}
                  onChange={(e) => {
                    const pid = e.target.value
                    setBookPatientId(pid)
                    const found = sortedCases.find((c) => c.id === pid)
                    if (found) setBookPatientName(found.name || '')
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white font-semibold"
                >
                  <option value="">-- Or enter manually below --</option>
                  {sortedCases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {formatPatientName(c.name)} ({c.id})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">Patient Name</label>
                <input
                  type="text"
                  required
                  value={bookPatientName}
                  onChange={(e) => setBookPatientName(e.target.value)}
                  placeholder="Patient full name"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">MRN / Patient ID</label>
                <input
                  type="text"
                  value={bookPatientId}
                  onChange={(e) => setBookPatientId(e.target.value)}
                  placeholder="PT-... or DFU-..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">Visit Date</label>
                <input
                  type="date"
                  required
                  min={todayIso}
                  value={bookDate}
                  onChange={(e) => setBookDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">Time Slot</label>
                <input
                  type="text"
                  value={bookTime}
                  onChange={(e) => setBookTime(e.target.value)}
                  placeholder="10:00 AM"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white font-semibold"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">Reason for Visit</label>
              <input
                type="text"
                required
                value={bookReason}
                onChange={(e) => setBookReason(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white"
              />
            </div>

            <div className="text-xs">
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">Notes (Visible to Patient)</label>
              <textarea
                rows={2}
                value={bookNotes}
                onChange={(e) => setBookNotes(e.target.value)}
                placeholder="Bring offloading footwear and blood glucose log..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#223229] bg-slate-50 dark:bg-[#15221b] text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBookModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={bookSaving}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-[#12464e] text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {bookSaving ? 'Scheduling...' : 'Confirm & Sync to Mobile'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
