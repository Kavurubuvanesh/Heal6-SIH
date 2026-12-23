import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import ClinicalSelect from './ClinicalSelect'
import ClinicalDatePicker from './ClinicalDatePicker'
import { FluidTabs, GlassCard } from './fluid'
import { FLUID_SPRING, FLUID_TAP, FLUID_TAP_SUBTLE, cappedItemTransition } from '../theme/fluidTokens'
import {
  Search,
  ChevronRight,
  ChevronLeft,
  ShieldAlert,
  Flame,
  AlertTriangle,
  Calendar,
  CalendarPlus,
  MapPin,
  CheckCircle2,
  RefreshCw,
  Archive,
  ArchiveRestore,
  Plus,
  Clock,
  X,
  Radio,
  Stethoscope,
  ClipboardCheck,
  Sparkles,
  Bell,
  BellOff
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

function formatRelativeWait(rawTs, nowMs) {
  if (!rawTs) return 'Synced'
  const parsed = Date.parse(rawTs)
  if (Number.isNaN(parsed)) return String(rawTs)
  const diffMin = Math.max(0, Math.floor((nowMs - parsed) / 60000))
  if (diffMin < 2) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  return new Date(parsed).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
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
  totalQueueCount = null,
  appointments = [],
  appointmentsTotalCount = null,
  loggedInDoctor,
  streamStatus,
  showArchived = false,
  onToggleShowArchived,
  queueLoading = false,
  queueError = '',
  onRefreshQueue,
  onServerSearchQueue,
  onLoadMoreCases,
  onServerFilterAppointments,
  desktopAlertsEnabled = false,
  onToggleDesktopAlerts,
  onArchivePatient,
  onUnarchivePatient,
  onSelectPatient,
  onNewAssessment,
  onUpdateAppointmentStatus,
  onRescheduleAppointment,
  onCreateAppointment
}) {
  const [searchTerm, setSearchTerm] = useState('')
  const [activeFilter, setActiveFilter] = useState('all')
  const [sortBy, setSortBy] = useState('urgency') // 'urgency' | 'unverified' | 'newest' | 'area'
  const [currentPage, setCurrentPage] = useState(1)
  const PAGE_SIZE = 15

  const [showAllAppointments, setShowAllAppointments] = useState(false)
  const [apptDateFilter, setApptDateFilter] = useState('')
  const [apptStatusFilter, setApptStatusFilter] = useState('ALL')
  const [loadingMoreCases, setLoadingMoreCases] = useState(false)
  const [updatingApptId, setUpdatingApptId] = useState(null)
  const [apptError, setApptError] = useState('')
  const [archivingPatientId, setArchivingPatientId] = useState(null)

  const appointmentsRailRef = useRef(null)
  const mountedQueueSearchRef = useRef(false)
  const mountedApptFilterRef = useRef(false)
  const serverQueryActiveRef = useRef(false)
  const onServerSearchQueueRef = useRef(onServerSearchQueue)
  const onServerFilterAppointmentsRef = useRef(onServerFilterAppointments)

  useEffect(() => {
    onServerSearchQueueRef.current = onServerSearchQueue
  }, [onServerSearchQueue])

  useEffect(() => {
    onServerFilterAppointmentsRef.current = onServerFilterAppointments
  }, [onServerFilterAppointments])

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

  // Debounced server-side queue search only when searching or when cohort exceeds loaded slice
  useEffect(() => {
    if (!onServerSearchQueueRef.current) return
    if (!mountedQueueSearchRef.current) {
      mountedQueueSearchRef.current = true
      return
    }
    const trimmed = searchTerm.trim()
    const needsServer =
      Boolean(trimmed) ||
      (totalQueueCount !== null &&
        totalQueueCount > cases.length &&
        (activeFilter !== 'all' || sortBy !== 'urgency'))

    if (needsServer) {
      const timer = setTimeout(() => {
        serverQueryActiveRef.current = true
        onServerSearchQueueRef.current?.({
          search: trimmed,
          risk: activeFilter === 'critical' ? 'critical' : undefined,
          verified: activeFilter === 'verified' ? true : activeFilter === 'pending' ? false : undefined,
          reverifyOnly: activeFilter === 'reverify' || undefined,
          sortBy
        })
      }, 320)
      return () => clearTimeout(timer)
    }

    if (serverQueryActiveRef.current) {
      const timer = setTimeout(() => {
        serverQueryActiveRef.current = false
        onServerSearchQueueRef.current?.({ search: '', sortBy })
      }, 200)
      return () => clearTimeout(timer)
    }
  }, [searchTerm, activeFilter, sortBy, showArchived])

  // Server-side appointment filter sync
  useEffect(() => {
    if (!onServerFilterAppointmentsRef.current) return
    if (!mountedApptFilterRef.current) {
      mountedApptFilterRef.current = true
      return
    }
    const timer = setTimeout(() => {
      onServerFilterAppointmentsRef.current?.({
        date: apptDateFilter || undefined,
        status: apptStatusFilter !== 'ALL' ? apptStatusFilter : undefined
      })
    }, 150)
    return () => clearTimeout(timer)
  }, [apptDateFilter, apptStatusFilter])

  const handleLoadMoreClick = async () => {
    if (!onLoadMoreCases || loadingMoreCases) return
    setLoadingMoreCases(true)
    try {
      await onLoadMoreCases({
        search: searchTerm.trim(),
        risk: activeFilter === 'critical' ? 'critical' : undefined,
        verified: activeFilter === 'verified' ? true : activeFilter === 'pending' ? false : undefined,
        reverifyOnly: activeFilter === 'reverify' || undefined,
        sortBy
      })
    } finally {
      setLoadingMoreCases(false)
    }
  }

  const [currentTime, setCurrentTime] = useState(new Date())

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000)
    return () => clearInterval(timer)
  }, [])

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

  const openBookModalForPatient = (e, patientItem = null) => {
    if (e) e.stopPropagation()
    setApptError('')
    if (patientItem) {
      setBookPatientId(patientItem.id || '')
      setBookPatientName(formatPatientName(patientItem.name || ''))
    }
    setBookModalOpen(true)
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

  const safeAppointments = Array.isArray(appointments) ? appointments : []
  const todayApptsCount = safeAppointments.filter(
    (a) =>
      String(a.preferredDate || '').startsWith(todayIso) &&
      String(a.status || '').toUpperCase() !== 'CANCELLED'
  ).length

  const filteredAppointments = safeAppointments.filter((appt) => {
    const st = String(appt.status || 'REQUESTED').toUpperCase()
    if (apptStatusFilter !== 'ALL' && st !== apptStatusFilter) return false
    if (apptDateFilter && !String(appt.preferredDate || '').startsWith(apptDateFilter)) return false
    return true
  })

  // Sort cases strictly for real-time shift priority
  const sortedCases = [...(Array.isArray(cases) ? cases : [])].sort((a, b) => {
    if (sortBy === 'newest') {
      return String(b.timestamp || b.generatedAt || '').localeCompare(String(a.timestamp || a.generatedAt || ''))
    }
    if (sortBy === 'area') {
      return Number(b.woundAreaCm2 || 0) - Number(a.woundAreaCm2 || 0)
    }
    if (sortBy === 'unverified') {
      const aNeed = !a.verifiedByDoctor || a.reverificationRequested ? 1 : 0
      const bNeed = !b.verifiedByDoctor || b.reverificationRequested ? 1 : 0
      if (bNeed !== aNeed) return bNeed - aNeed
    }
    const aReverify = a.reverificationRequested ? 1 : 0
    const bReverify = b.reverificationRequested ? 1 : 0
    if (bReverify !== aReverify) return bReverify - aReverify
    const diff = (b.calculatedSinbad || 0) - (a.calculatedSinbad || 0)
    if (diff !== 0) return diff
    return String(b.timestamp || b.generatedAt || '').localeCompare(String(a.timestamp || a.generatedAt || ''))
  })

  const criticalCount = sortedCases.filter((c) => (c.calculatedSinbad || 0) >= 4).length
  const pendingCount = sortedCases.filter((c) => !c.verifiedByDoctor).length
  const verifiedCasesCount = sortedCases.filter((c) => Boolean(c.verifiedByDoctor)).length
  const reverifyCount = sortedCases.filter((c) => Boolean(c.reverificationRequested)).length
  const needsActionCount = sortedCases.filter((c) => !c.verifiedByDoctor || Boolean(c.reverificationRequested)).length

  // Next highest-acuity patient waiting for immediate sign-off or re-verification
  const nextUrgentCase = !showArchived
    ? sortedCases.find((c) => Boolean(c.reverificationRequested) || ((c.calculatedSinbad || 0) >= 4 && !c.verifiedByDoctor))
    : null

  const qLower = searchTerm.trim().toLowerCase()
  const filteredQueue = sortedCases.filter((item) => {
    const matchesSearch =
      !qLower ||
      String(item.name || '').toLowerCase().includes(qLower) ||
      String(item.id || '').toLowerCase().includes(qLower) ||
      String(item.locationLabel || '').toLowerCase().includes(qLower)

    if (!matchesSearch) return false
    const sc = Number(item.calculatedSinbad || 0)
    if (activeFilter === 'needs_action') return !item.verifiedByDoctor || Boolean(item.reverificationRequested)
    if (activeFilter === 'critical') return sc >= 4
    if (activeFilter === 'reverify') return Boolean(item.reverificationRequested)
    if (activeFilter === 'pending') return !item.verifiedByDoctor
    if (activeFilter === 'verified') return Boolean(item.verifiedByDoctor)
    return true
  })

  const totalPages = Math.max(1, Math.ceil(filteredQueue.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const pagedQueue = filteredQueue.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const hour = currentTime.getHours()
  let greeting = 'Good Evening'
  if (hour >= 5 && hour < 12) greeting = 'Good Morning'
  else if (hour >= 12 && hour < 17) greeting = 'Good Afternoon'

  const nowMs = currentTime.getTime()

  return (
    <div className="relative flex flex-col gap-5 p-4 sm:p-6 md:p-8 max-w-7xl mx-auto w-full min-w-0 pb-12">
      {/* 1. Compact Shift Operations Command Banner */}
      <GlassCard variant="elevated" radius="sheet" className="relative z-10 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#12464e]/8 dark:border-white/5 pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#12464e] dark:text-white tracking-tight">
                {greeting}, {loggedInDoctor?.name || 'Doctor'}!
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 text-[10.5px] font-mono font-bold px-2.5 py-0.5 rounded-full border ${
                  streamStatus?.isConnected
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60'
                }`}
              >
                <Radio className={`w-3 h-3 ${streamStatus?.isConnected ? 'text-emerald-500 animate-pulse' : 'text-amber-500'}`} />
                {streamStatus?.isConnected ? 'Live Stream Active' : 'Auto-Sync Mode'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {loggedInDoctor?.department || 'Endocrinology & DFU Specialist'} · Real-time shift queue &amp; clinic visit dispatch
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onToggleDesktopAlerts && (
              <button
                type="button"
                onClick={onToggleDesktopAlerts}
                title={desktopAlertsEnabled ? 'Disable browser desktop alerts' : 'Enable browser desktop notifications for STAT alerts & bookings'}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold border backdrop-blur-md fluid-pressable transition-all cursor-pointer ${
                  desktopAlertsEnabled
                    ? 'bg-emerald-50/90 text-emerald-700 border-emerald-200/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]'
                    : 'bg-white/72 hover:bg-white/95 text-slate-700 border-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.92)]'
                }`}
              >
                {desktopAlertsEnabled ? <Bell className="w-3.5 h-3.5 text-emerald-600" /> : <BellOff className="w-3.5 h-3.5 text-slate-400" />}
                <span>{desktopAlertsEnabled ? 'Desktop Alerts On' : 'Desktop Alerts'}</span>
              </button>
            )}
            {onRefreshQueue && (
              <button
                type="button"
                disabled={queueLoading}
                onClick={onRefreshQueue}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold bg-white/72 hover:bg-white/95 text-[#12464e] border border-white/85 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.92)] fluid-pressable disabled:opacity-50 cursor-pointer transition-all"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${queueLoading ? 'animate-spin' : ''}`} />
                <span>Sync Shift</span>
              </button>
            )}
            {onNewAssessment && (
              <button
                type="button"
                onClick={onNewAssessment}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold bg-gradient-to-r from-[#0f3d44] to-[#12464e] text-white border border-[#12464e]/80 shadow-[0_10px_22px_-8px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.22)] hover:opacity-95 fluid-pressable cursor-pointer transition-all"
              >
                <Stethoscope className="w-3.5 h-3.5 text-[#aceba7]" />
                <span>New Clinic AI Scan</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 Interactive Operational Shift-Action Triggers (Apple Fluid tactile press + tabular-nums) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <motion.button
            type="button"
            whileTap={FLUID_TAP}
            transition={FLUID_SPRING}
            onClick={() => setActiveFilter(activeFilter === 'pending' ? 'all' : 'pending')}
            className={`text-left p-3.5 rounded-[20px] border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
              activeFilter === 'pending'
                ? 'bg-[#12464e] text-white border-[#12464e] shadow-[0_12px_28px_-10px_rgba(18,70,78,0.48)]'
                : 'fluid-glass hover:border-[#12464e]/35'
            }`}
          >
            <div className="min-w-0">
              <span className={`text-[10.5px] font-bold uppercase tracking-wider block truncate ${activeFilter === 'pending' ? 'text-[#aceba7]' : 'text-slate-500 dark:text-slate-400'}`}>
                Needs Sign-Off
              </span>
              <span className={`text-2xl font-black tabular-nums leading-tight ${activeFilter === 'pending' ? 'text-white' : 'text-[#12464e] dark:text-white'}`}>
                {pendingCount}
              </span>
            </div>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${activeFilter === 'pending' ? 'bg-white/15 text-[#aceba7]' : 'bg-[#12464e]/8 text-[#12464e]'}`}>
              <ClipboardCheck className="w-4 h-4" />
            </div>
          </motion.button>

          <motion.button
            type="button"
            whileTap={FLUID_TAP}
            transition={FLUID_SPRING}
            onClick={() => setActiveFilter(activeFilter === 'reverify' ? 'all' : 'reverify')}
            className={`text-left p-3.5 rounded-[20px] border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
              activeFilter === 'reverify'
                ? 'bg-amber-600 text-white border-amber-600 shadow-[0_12px_28px_-10px_rgba(217,119,6,0.45)]'
                : 'fluid-glass border-amber-200/80 hover:border-amber-400'
            }`}
          >
            <div className="min-w-0">
              <span className={`text-[10.5px] font-bold uppercase tracking-wider block truncate ${activeFilter === 'reverify' ? 'text-amber-100' : 'text-amber-700 dark:text-amber-400'}`}>
                Re-Verify Alerts
              </span>
              <span className={`text-2xl font-black tabular-nums leading-tight ${activeFilter === 'reverify' ? 'text-white' : 'text-amber-700 dark:text-amber-300'}`}>
                {reverifyCount}
              </span>
            </div>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${activeFilter === 'reverify' ? 'bg-white/20 text-white' : 'bg-amber-50 text-amber-600'}`}>
              <AlertTriangle className={`w-4 h-4 ${reverifyCount > 0 && activeFilter !== 'reverify' ? 'animate-pulse' : ''}`} />
            </div>
          </motion.button>

          <motion.button
            type="button"
            whileTap={FLUID_TAP}
            transition={FLUID_SPRING}
            onClick={() => setActiveFilter(activeFilter === 'critical' ? 'all' : 'critical')}
            className={`text-left p-3.5 rounded-[20px] border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
              activeFilter === 'critical'
                ? 'bg-rose-600 text-white border-rose-600 shadow-[0_12px_28px_-10px_rgba(225,29,72,0.45)]'
                : 'fluid-glass border-rose-200/80 hover:border-rose-400'
            }`}
          >
            <div className="min-w-0">
              <span className={`text-[10.5px] font-bold uppercase tracking-wider block truncate ${activeFilter === 'critical' ? 'text-rose-100' : 'text-rose-600 dark:text-rose-400'}`}>
                Immediate (≥4)
              </span>
              <span className={`text-2xl font-black tabular-nums leading-tight ${activeFilter === 'critical' ? 'text-white' : 'text-rose-600 dark:text-rose-400'}`}>
                {criticalCount}
              </span>
            </div>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${activeFilter === 'critical' ? 'bg-white/20 text-white' : 'bg-rose-50 text-rose-600'}`}>
              <ShieldAlert className="w-4 h-4" />
            </div>
          </motion.button>

          <motion.button
            type="button"
            whileTap={FLUID_TAP}
            transition={FLUID_SPRING}
            onClick={() => {
              setApptDateFilter((prev) => (prev === todayIso ? '' : todayIso))
              appointmentsRailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
            }}
            className={`text-left p-3.5 rounded-[20px] border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
              apptDateFilter === todayIso
                ? 'bg-emerald-700 text-white border-emerald-700 shadow-[0_12px_28px_-10px_rgba(4,120,87,0.45)]'
                : 'fluid-glass hover:border-emerald-500/40'
            }`}
          >
            <div className="min-w-0">
              <span className={`text-[10.5px] font-bold uppercase tracking-wider block truncate ${apptDateFilter === todayIso ? 'text-[#aceba7]' : 'text-slate-500 dark:text-slate-400'}`}>
                Today&apos;s Visits
              </span>
              <span className={`text-2xl font-black tabular-nums leading-tight ${apptDateFilter === todayIso ? 'text-white' : 'text-[#12464e] dark:text-[#aceba7]'}`}>
                {todayApptsCount}
              </span>
            </div>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${apptDateFilter === todayIso ? 'bg-white/15 text-[#aceba7]' : 'bg-[#aceba7]/25 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]'}`}>
              <Calendar className="w-4 h-4" />
            </div>
          </motion.button>
        </div>
      </GlassCard>

      {/* 2. Urgent Escalation Fast-Lane Banner */}
      {nextUrgentCase && (
        <div className="relative z-10 p-4 rounded-2xl bg-gradient-to-r from-rose-50 via-amber-50/70 to-white dark:from-rose-950/50 dark:via-amber-950/30 dark:to-[#111914] border border-rose-200 dark:border-rose-800/70 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-mono font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-rose-600 text-white">
                  {nextUrgentCase.reverificationRequested ? 'Re-Verification Escalation' : `Next Urgent • SINBAD ${nextUrgentCase.calculatedSinbad || 0}/6`}
                </span>
                <span className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                  {formatPatientName(nextUrgentCase.name)}
                </span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {nextUrgentCase.id} · {formatRelativeWait(nextUrgentCase.reverifyRequestedAt || nextUrgentCase.timestamp, nowMs)}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                {nextUrgentCase.reverificationRequested && (nextUrgentCase.reverifyNotes || nextUrgentCase.patientNotes)
                  ? `Patient note: "${nextUrgentCase.reverifyNotes || nextUrgentCase.patientNotes}"`
                  : `${formatLocationLabel(nextUrgentCase.locationLabel)} · Area ${Number(nextUrgentCase.woundAreaCm2 || 0).toFixed(2)} cm² · Awaiting physician action`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onSelectPatient && onSelectPatient(nextUrgentCase.id)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold shadow-xs shrink-0 cursor-pointer transition-colors"
          >
            <span>Examine Next Urgent</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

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

      {/* 3. Asymmetric 8 / 4 Operational Split: Left Priority Action Feed + Right Sticky Shift Schedule */}
      <div className="relative z-10 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT (8 cols): Action-First Priority Triage Feed */}
        <div className="xl:col-span-8 flex flex-col gap-3.5 min-w-0">
          {/* Search + Shift Lane Bar */}
          <div className="relative z-20 glass-panel-luxury p-4 rounded-[26px] flex flex-col gap-3">
            <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter active queue by patient, MRN, or site..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 rounded-full border border-white/85 bg-white/75 focus:bg-white/95 backdrop-blur-md text-xs focus:outline-hidden focus:border-[#12464e]/40 focus:ring-2 focus:ring-[#aceba7]/50 font-medium shadow-[inset_0_1px_2px_rgba(12,46,58,0.05)] transition-all"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <ClinicalSelect
                  size="sm"
                  value={sortBy}
                  onChange={setSortBy}
                  options={[
                    { value: 'urgency', label: 'Order: Urgency First' },
                    { value: 'unverified', label: 'Order: Needs Sign-Off' },
                    { value: 'newest', label: 'Order: Newest Scan' },
                    { value: 'area', label: 'Order: Largest Area' }
                  ]}
                  className="w-44"
                />

                {onToggleShowArchived && (
                  <button
                    type="button"
                    onClick={() => onToggleShowArchived(!showArchived)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold border backdrop-blur-md fluid-pressable transition-all cursor-pointer ${
                      showArchived
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white/75 hover:bg-white/95 text-slate-700 border-white/85 hover:border-[#12464e]/35'
                    }`}
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>{showArchived ? 'Viewing Archived' : 'Archived'}</span>
                  </button>
                )}
              </div>
            </div>

            <FluidTabs
              layoutId="triage-filter-pill"
              ariaLabel="Shift triage lanes"
              activeId={activeFilter}
              onChange={setActiveFilter}
              tabs={[
                { id: 'all', label: 'All', count: sortedCases.length },
                { id: 'needs_action', label: 'Needs Action', count: needsActionCount },
                { id: 'critical', label: 'Critical ≥4', count: criticalCount },
                { id: 'reverify', label: 'Re-Verify', count: reverifyCount },
                { id: 'verified', label: 'Signed Off', count: verifiedCasesCount }
              ]}
            />
          </div>

          {/* Priority Triage Cards Feed */}
          <div className="space-y-2.5">
            {queueLoading && filteredQueue.length === 0 ? (
              <div className="glass-panel-luxury rounded-3xl p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Synchronizing live clinical triage queue...
              </div>
            ) : filteredQueue.length === 0 ? (
              <div className="glass-panel-luxury rounded-3xl p-10 text-center flex flex-col items-center gap-2 text-slate-500 dark:text-slate-400">
                <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  {showArchived ? 'No archived patient cases found' : 'No patients match the current shift lane'}
                </p>
                <p className="text-xs max-w-md">
                  {searchTerm || activeFilter !== 'all'
                    ? 'Try clearing your search query or switching back to All.'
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
                    Reset Shift Filters
                  </button>
                )}
              </div>
            ) : (
              pagedQueue.map((item, pageIdx) => {
                const index = (safePage - 1) * PAGE_SIZE + pageIdx
                const score = Math.max(0, Math.min(6, item.calculatedSinbad || 0))
                const isUrgent = score >= 4
                const isModerate = score >= 2 && score < 4
                const displayName = formatPatientName(item.name)
                const initials = getInitials(item.name)
                const locationText = formatLocationLabel(item.locationLabel)
                const triage = getTriagePresentation(item.triageLevel, score)
                const riskPct = typeof item.infectionRiskPercent === 'number' ? item.infectionRiskPercent : null
                const isHighRisk = riskPct !== null && riskPct >= 60
                const waitLabel = formatRelativeWait(item.reverifyRequestedAt || item.timestamp || item.generatedAt, nowMs)
                const thumbUrl = typeof item.image === 'string' && (item.image.startsWith('data:image') || item.image.startsWith('http')) ? item.image : null

                return (
                  <motion.div
                    key={item.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={cappedItemTransition(pageIdx)}
                    whileTap={FLUID_TAP_SUBTLE}
                    tabIndex={0}
                    onClick={() => onSelectPatient && onSelectPatient(item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelectPatient && onSelectPatient(item.id)
                      }
                    }}
                    className="group relative overflow-hidden rounded-[22px] bg-white/76 hover:bg-white/92 backdrop-blur-xl border border-white/85 hover:border-[#12464e]/35 shadow-[0_14px_34px_-16px_rgba(12,46,58,0.14),inset_0_1px_0_rgba(255,255,255,0.95)] hover:-translate-y-0.5 transition-all duration-200 p-4 pl-5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#aceba7]"
                  >
                    <span className={`absolute left-0 top-2.5 bottom-2.5 w-1 rounded-r-full ${triage.railClass}`} />

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      {/* Identity & Clinical Trigger Badges */}
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div className="flex flex-col items-center gap-1 shrink-0 pt-0.5">
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-lg font-mono font-extrabold text-[10px] tabular-nums ${
                              isUrgent
                                ? 'bg-rose-600 text-white'
                                : isModerate
                                ? 'bg-amber-500 text-white'
                                : 'bg-slate-100 dark:bg-[#18251e] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          {thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt=""
                              className="w-10 h-10 rounded-xl object-cover ring-1 ring-[#12464e]/15 dark:ring-[#283e32]"
                            />
                          ) : (
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-xs ring-1 ${
                                isUrgent
                                  ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 ring-rose-200/80 dark:ring-rose-900/60'
                                  : isModerate
                                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 ring-amber-200/80 dark:ring-amber-900/60'
                                  : 'bg-[#12464e]/8 dark:bg-[#182921] text-[#12464e] dark:text-[#aceba7] ring-[#12464e]/15 dark:ring-[#283e32]'
                              }`}
                            >
                              {initials}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-extrabold text-[14.5px] text-slate-900 dark:text-white tracking-tight truncate group-hover:text-[#12464e] dark:group-hover:text-[#aceba7] transition-colors">
                              {displayName}
                            </span>

                            {item.reverificationRequested ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/70 px-2 py-0.5 rounded-full border border-amber-300 dark:border-amber-700 animate-pulse">
                                <AlertTriangle className="w-3 h-3" />
                                Re-Verify Requested
                              </span>
                            ) : item.verifiedByDoctor ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                                <CheckCircle2 className="w-3 h-3" />
                                Signed Off
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 px-2 py-0.5 rounded-full border border-sky-200 dark:border-sky-800">
                                <Clock className="w-3 h-3" />
                                Awaiting Sign-Off
                              </span>
                            )}

                            <span className="text-[10.5px] font-mono text-slate-400 dark:text-slate-500 ml-auto">
                              {waitLabel}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="font-mono font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-[#16231c] px-2 py-0.5 rounded-md border border-slate-200/70 dark:border-[#24352b]">
                              {item.id}
                            </span>

                            <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 bg-[#f4f8f6] dark:bg-[#16241d] px-2 py-0.5 rounded-md border border-[#12464e]/10 dark:border-[#24362c]">
                              <MapPin className="w-3 h-3 opacity-60 shrink-0" />
                              <span className="truncate max-w-[145px]">{locationText}</span>
                            </span>

                            <span
                              className={`inline-flex items-center gap-1.5 font-mono font-extrabold px-2 py-0.5 rounded-md border ${
                                isUrgent
                                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                  : isModerate
                                  ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                  : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              }`}
                            >
                              SINBAD {score}/6
                            </span>

                            {Number(item.woundAreaCm2 || 0) > 0 && (
                              <span className="font-mono font-bold text-[#12464e] dark:text-[#aceba7] bg-[#12464e]/6 dark:bg-[#aceba7]/10 px-2 py-0.5 rounded-md">
                                {Number(item.woundAreaCm2).toFixed(2)} cm²
                              </span>
                            )}

                            {riskPct !== null && (
                              <span
                                className={`inline-flex items-center gap-1 font-mono font-bold px-2 py-0.5 rounded-md ${
                                  isHighRisk
                                    ? 'bg-rose-100/80 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                    : 'bg-slate-100 dark:bg-[#16231c] text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <Flame className={`w-3 h-3 ${isHighRisk ? 'text-rose-500' : 'text-slate-400'}`} />
                                {riskPct.toFixed(0)}% signal
                              </span>
                            )}

                            {(item.scanCount || 1) > 1 && (
                              <span className="font-mono font-bold text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/20 dark:bg-[#aceba7]/10 px-2 py-0.5 rounded-md">
                                {item.scanCount} scans
                              </span>
                            )}
                          </div>

                          {item.reverificationRequested && (item.reverifyNotes || item.patientNotes) && (
                            <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/50 rounded-xl px-2.5 py-1.5 line-clamp-2">
                              Patient note: &ldquo;{item.reverifyNotes || item.patientNotes}&rdquo;
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Inline Action Controls */}
                      <div className="flex items-center justify-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-[#1e2d24]">
                        {onCreateAppointment && (
                          <button
                            type="button"
                            onClick={(e) => openBookModalForPatient(e, item)}
                            title="Schedule Follow-Up Appointment"
                            className="p-2 rounded-xl bg-slate-100 dark:bg-[#16231c] text-slate-600 dark:text-slate-300 hover:bg-[#aceba7]/30 hover:text-[#12464e] dark:hover:text-[#aceba7] border border-slate-200/80 dark:border-[#24352b] transition-colors cursor-pointer"
                          >
                            <CalendarPlus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(onArchivePatient || onUnarchivePatient) && (
                          <button
                            type="button"
                            disabled={archivingPatientId === item.id}
                            onClick={(e) => handleArchiveToggle(e, item)}
                            title={showArchived || item.isArchived ? 'Restore to Active Queue' : 'Archive / Discharge Patient'}
                            className="p-2 rounded-xl bg-slate-100 dark:bg-[#16231c] text-slate-500 dark:text-slate-300 hover:bg-amber-100 hover:text-amber-700 dark:hover:bg-amber-950/60 dark:hover:text-amber-300 border border-slate-200/80 dark:border-[#24352b] transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {showArchived || item.isArchived ? (
                              <ArchiveRestore className="w-3.5 h-3.5" />
                            ) : (
                              <Archive className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelectPatient && onSelectPatient(item.id)
                          }}
                          className={`inline-flex items-center gap-1 px-3.5 py-2 rounded-xl font-bold text-xs border transition-all duration-200 cursor-pointer shadow-2xs ${
                            !item.verifiedByDoctor
                              ? 'bg-[#12464e] text-white border-[#12464e] dark:bg-[#aceba7] dark:text-[#0e120f] dark:border-[#aceba7] hover:opacity-90'
                              : 'bg-[#12464e]/8 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] group-hover:bg-[#12464e] group-hover:text-white dark:group-hover:bg-[#aceba7] dark:group-hover:text-[#0e120f] border-[#12464e]/15 dark:border-[#aceba7]/25'
                          }`}
                        >
                          <span>{!item.verifiedByDoctor ? 'Review & Sign' : 'Examine'}</span>
                          <ChevronRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )
              })
            )}
          </div>

          {/* Pagination & Server Load-More Footer */}
          {(totalPages > 1 || (totalQueueCount !== null && totalQueueCount > cases.length && onLoadMoreCases)) && (
            <div className="glass-panel-luxury px-5 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-400 font-medium">
                Showing {filteredQueue.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredQueue.length)} of {filteredQueue.length} loaded
                {totalQueueCount !== null && totalQueueCount > cases.length ? ` (${totalQueueCount} total in clinic)` : ''}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {totalQueueCount !== null && totalQueueCount > cases.length && onLoadMoreCases && (
                  <button
                    type="button"
                    disabled={loadingMoreCases}
                    onClick={handleLoadMoreClick}
                    className="px-3 py-1.5 rounded-xl bg-[#12464e] text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {loadingMoreCases ? 'Loading...' : `Load More (${totalQueueCount - cases.length} remaining)`}
                  </button>
                )}
                {totalPages > 1 && (
                  <>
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
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT (4 cols): Sticky Live Clinic Appointments & Follow-Up Rail */}
        <aside
          ref={appointmentsRailRef}
          className="xl:col-span-4 xl:sticky xl:top-5 glass-panel-luxury rounded-[26px] p-4 sm:p-5 flex flex-col gap-3.5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#12464e]/8 dark:border-white/5 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#12464e]/10 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-[#12464e] dark:text-white leading-tight">
                  Shift Schedule
                </h3>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {filteredAppointments.length} {filteredAppointments.length === 1 ? 'visit' : 'visits'} shown
                  {appointmentsTotalCount !== null && appointmentsTotalCount > safeAppointments.length
                    ? ` (${appointmentsTotalCount} total)`
                    : ''}
                </span>
              </div>
            </div>

            {onCreateAppointment && (
              <button
                type="button"
                onClick={() => openBookModalForPatient(null, null)}
                className="inline-flex items-center gap-1 text-[11px] font-bold px-3.5 py-1.5 rounded-full bg-[#12464e] hover:opacity-90 text-white shadow-[0_6px_14px_-6px_rgba(18,70,78,0.48),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Book</span>
              </button>
            )}
          </div>

          {/* Compact Appointment Rail Filters */}
          <div className="relative z-20 flex flex-wrap items-center gap-1.5">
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
            {apptDateFilter && (
              <button
                type="button"
                onClick={() => setApptDateFilter('')}
                className="text-[10.5px] font-bold px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                All Dates
              </button>
            )}
            <ClinicalDatePicker
              size="sm"
              clearable
              value={apptDateFilter}
              onChange={setApptDateFilter}
              placeholder="Pick date"
              ariaLabel="Filter appointments by date"
              className="flex-1 min-w-[138px]"
            />
            <ClinicalSelect
              size="sm"
              value={apptStatusFilter}
              onChange={setApptStatusFilter}
              options={[
                { value: 'ALL', label: 'Status: All Visits' },
                { value: 'REQUESTED', label: 'Status: Requested' },
                { value: 'CONFIRMED', label: 'Status: Confirmed' },
                { value: 'RESCHEDULED', label: 'Status: Rescheduled' },
                { value: 'COMPLETED', label: 'Status: Completed' },
                { value: 'CANCELLED', label: 'Status: Cancelled' }
              ]}
            />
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
            <div className="p-5 rounded-2xl bg-slate-50/80 dark:bg-[#0e1612]/70 border border-dashed border-[#12464e]/15 dark:border-[#223229] text-center text-xs text-slate-500 dark:text-slate-400">
              {safeAppointments.length === 0
                ? 'No upcoming clinic appointments booked yet. Patient requests and follow-ups appear here live.'
                : 'No visits match the selected date or status filter.'}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-1">
              {(showAllAppointments ? filteredAppointments : filteredAppointments.slice(0, 6)).map((appt) => {
                const apptPid = appt.patientId || appt.patientIdentifier || ''
                const apptName = appt.name || appt.patientName || apptPid || 'Patient'
                const statusUpper = String(appt.status || 'REQUESTED').toUpperCase()
                const isBusy = updatingApptId === appt.id
                return (
                  <div
                    key={appt.id || `${apptPid}-${appt.preferredDate}`}
                    onClick={() => apptPid && onSelectPatient && onSelectPatient(apptPid)}
                    className={`p-3 rounded-2xl bg-white dark:bg-[#141e18] border transition-all cursor-pointer flex flex-col gap-2 ${
                      statusUpper === 'CANCELLED'
                        ? 'border-rose-200/70 dark:border-rose-900/50 opacity-75'
                        : 'border-[#12464e]/12 dark:border-[#223229] hover:border-[#12464e]/35'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                          {formatPatientName(apptName)}
                        </div>
                        <div className="text-[11px] font-mono font-bold text-[#12464e] dark:text-[#aceba7] mt-0.5">
                          {appt.preferredDate || 'TBD'}{appt.preferredTime ? ` · ${appt.preferredTime}` : ''}
                        </div>
                      </div>
                      <span className={`text-[9.5px] font-bold uppercase px-2 py-0.5 rounded-full border shrink-0 ${getAppointmentBadgeClass(statusUpper)}`}>
                        {statusUpper}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {appt.reason || 'Diabetic foot follow-up'}
                    </p>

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

          {(filteredAppointments.length > 6 || (appointmentsTotalCount !== null && appointmentsTotalCount > safeAppointments.length && onServerFilterAppointments)) && (
            <div className="flex flex-col gap-1.5">
              {filteredAppointments.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllAppointments((prev) => !prev)}
                  className="w-full py-2 rounded-xl text-[11px] font-bold bg-white dark:bg-[#141e18] border border-[#12464e]/20 text-[#12464e] dark:text-[#aceba7] hover:bg-slate-50 cursor-pointer"
                >
                  {showAllAppointments ? 'Show Top 6 Visits' : `View All Loaded Visits (${filteredAppointments.length})`}
                </button>
              )}
              {appointmentsTotalCount !== null && appointmentsTotalCount > safeAppointments.length && onServerFilterAppointments && (
                <button
                  type="button"
                  onClick={() =>
                    onServerFilterAppointments({
                      date: apptDateFilter || undefined,
                      status: apptStatusFilter !== 'ALL' ? apptStatusFilter : undefined,
                      limit: Math.min(500, safeAppointments.length + 100)
                    })
                  }
                  className="w-full py-2 rounded-xl text-[11px] font-bold bg-[#12464e] text-white cursor-pointer"
                >
                  Load More Visits ({appointmentsTotalCount - safeAppointments.length} remaining)
                </button>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Reschedule Appointment Modal */}
      {rescheduleTarget && createPortal(
        <div
          className="fixed inset-0 z-[100] fluid-modal-backdrop flex items-center justify-center p-4"
          onClick={() => setRescheduleTarget(null)}
        >
          <form
            onSubmit={handleConfirmReschedule}
            onClick={(e) => e.stopPropagation()}
            className="fluid-clinical-surface rounded-[24px] max-w-md w-full p-6 border border-white/80 shadow-[0_32px_80px_-18px_rgba(12,34,44,0.34)] space-y-4"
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
                <ClinicalDatePicker
                  required
                  min={todayIso}
                  value={rescheduleDate}
                  onChange={setRescheduleDate}
                  ariaLabel="New visit date"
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
                className="px-4 py-2 rounded-full text-xs font-bold text-slate-600 hover:bg-slate-100 fluid-pressable cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={rescheduleSaving}
                className="px-5 py-2 rounded-full text-xs font-bold bg-[#12464e] text-white shadow-[0_8px_18px_-8px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-95 fluid-pressable disabled:opacity-50 cursor-pointer"
              >
                {rescheduleSaving ? 'Saving...' : 'Save Reschedule'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Book Follow-Up Appointment Modal */}
      {bookModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[100] fluid-modal-backdrop flex items-center justify-center p-4"
          onClick={() => setBookModalOpen(false)}
        >
          <form
            onSubmit={handleConfirmBookFollowUp}
            onClick={(e) => e.stopPropagation()}
            className="fluid-clinical-surface rounded-[24px] max-w-md w-full p-6 border border-white/80 shadow-[0_32px_80px_-18px_rgba(12,34,44,0.34)] space-y-4"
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
                <ClinicalSelect
                  size="md"
                  value={bookPatientId}
                  onChange={(pid) => {
                    setBookPatientId(pid)
                    const found = sortedCases.find((c) => c.id === pid)
                    if (found) setBookPatientName(found.name || '')
                  }}
                  placeholder="-- Or enter manually below --"
                  ariaLabel="Select patient from queue"
                  options={[
                    { value: '', label: 'Enter manually below' },
                    ...sortedCases.map((c) => ({
                      value: c.id,
                      label: formatPatientName(c.name),
                      subtitle: c.id
                    }))
                  ]}
                  buttonClassName="bg-slate-50 font-semibold"
                />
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
                <ClinicalDatePicker
                  required
                  min={todayIso}
                  value={bookDate}
                  onChange={setBookDate}
                  ariaLabel="Follow-up visit date"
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
                className="px-4 py-2 rounded-full text-xs font-bold text-slate-600 hover:bg-slate-100 fluid-pressable cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={bookSaving}
                className="px-5 py-2 rounded-full text-xs font-bold bg-[#12464e] text-white shadow-[0_8px_18px_-8px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-95 fluid-pressable disabled:opacity-50 cursor-pointer"
              >
                {bookSaving ? 'Scheduling...' : 'Confirm & Sync to Mobile'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </div>
  )
}
