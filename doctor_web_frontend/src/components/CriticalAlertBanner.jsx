import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ChevronRight,
  X,
  Volume2,
  VolumeX,
  ShieldAlert,
  AlertTriangle,
  Activity,
  UserPlus,
  MapPin,
  Clock
} from 'lucide-react'

// Synthesizes a clean dual-frequency clinical chime (A5 -> E6) via Web Audio API
function playMedicalAlertChime(isCritical) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime

    const osc1 = ctx.createOscillator()
    const gain1 = ctx.createGain()
    osc1.type = 'sine'
    osc1.frequency.setValueAtTime(isCritical ? 987.77 : 880, now)
    gain1.gain.setValueAtTime(0.08, now)
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
    osc1.connect(gain1)
    gain1.connect(ctx.destination)
    osc1.start(now)
    osc1.stop(now + 0.28)

    const osc2 = ctx.createOscillator()
    const gain2 = ctx.createGain()
    osc2.type = 'sine'
    osc2.frequency.setValueAtTime(isCritical ? 1479.98 : 1318.5, now + 0.12)
    gain2.gain.setValueAtTime(0.09, now + 0.12)
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.5)
    osc2.connect(gain2)
    gain2.connect(ctx.destination)
    osc2.start(now + 0.12)
    osc2.stop(now + 0.5)
    window.setTimeout(() => {
      ctx.close().catch(() => {})
    }, 650)
  } catch {
    // Audio autoplay restrictions will silently bypass
  }
}

function formatName(name) {
  if (!name) return 'New Patient'
  return String(name)
    .trim()
    .split(/\s+/)
    .map((w) => (w.includes('-') || w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ')
}

function getInitials(name) {
  const parts = formatName(name).replace(/^Patient\s+/i, '').split(/\s+/).filter(Boolean)
  if (!parts.length) return 'PT'
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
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

function formatStatusLabel(status) {
  if (!status) return 'New Screening'
  return String(status)
    .replace(/_/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function resolvePriority(alert) {
  const score = alert?.sinbadScore ?? alert?.calculatedSinbad ?? 0
  const risk = Number(alert?.infectionRiskPercent ?? 0)
  const raw = String(alert?.triageLevel || '').replace(/_/g, ' ').toUpperCase()

  if (
    alert?.isCritical ||
    score >= 4 ||
    raw.includes('CRITICAL') ||
    raw.includes('EMERGENCY') ||
    raw.includes('SURGICAL')
  ) {
    return {
      tier: 'critical',
      label: 'Critical Priority',
      railClass: 'bg-rose-500',
      borderClass: 'border-rose-200/90 dark:border-rose-800/70',
      shadowClass: 'shadow-[0_20px_50px_-14px_rgba(244,63,94,0.28)]',
      avatarClass: 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 ring-rose-200/80 dark:ring-rose-800/60',
      badgeClass: 'bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/80',
      dotClass: 'bg-rose-500 animate-pulse',
      ctaClass: 'bg-rose-600 hover:bg-rose-700 text-white shadow-[0_8px_20px_-6px_rgba(225,29,72,0.5)]',
      Icon: ShieldAlert,
      autoDismissMs: null // Critical stays until doctor acknowledges
    }
  }

  if (
    alert?.eventKind === 'reverify' ||
    (alert?.eventKind === 'appointment' && alert?.isPriority) ||
    raw.includes('URGENT') ||
    raw.includes('PRIORITY') ||
    raw.includes('RE-VERIFY') ||
    raw.includes('HIGH') ||
    risk >= 60
  ) {
    return {
      tier: 'high',
      label:
        alert?.eventKind === 'appointment'
          ? 'Priority Consultation'
          : alert?.eventKind === 'reverify'
            ? 'Re-Verify Requested'
            : 'High Priority',
      railClass: 'bg-amber-500',
      borderClass: 'border-amber-200/90 dark:border-amber-800/70',
      shadowClass: 'shadow-[0_20px_50px_-14px_rgba(245,158,11,0.22)]',
      avatarClass: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 ring-amber-200/80 dark:ring-amber-800/60',
      badgeClass: 'bg-amber-50 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/80',
      dotClass: 'bg-amber-500',
      ctaClass: 'bg-[#12464e] hover:bg-[#175862] text-white shadow-[0_8px_20px_-6px_rgba(18,70,78,0.45)]',
      Icon: AlertTriangle,
      autoDismissMs: 20000
    }
  }

  if (raw.includes('MODERATE') || score >= 2) {
    return {
      tier: 'moderate',
      label: 'Moderate Priority',
      railClass: 'bg-amber-400',
      borderClass: 'border-[#12464e]/15 dark:border-[#223229]',
      shadowClass: 'shadow-[0_20px_50px_-14px_rgba(18,70,78,0.18)]',
      avatarClass: 'bg-amber-50/80 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 ring-amber-200/70 dark:ring-amber-800/50',
      badgeClass: 'bg-amber-50/80 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60',
      dotClass: 'bg-amber-400',
      ctaClass: 'bg-[#12464e] hover:bg-[#175862] text-white shadow-[0_8px_20px_-6px_rgba(18,70,78,0.4)]',
      Icon: Activity,
      autoDismissMs: 16000
    }
  }

  return {
    tier: 'routine',
    label: 'Standard Priority',
    railClass: 'bg-emerald-500',
    borderClass: 'border-[#12464e]/15 dark:border-[#223229]',
    shadowClass: 'shadow-[0_20px_50px_-14px_rgba(18,70,78,0.16)]',
    avatarClass: 'bg-[#12464e]/8 dark:bg-[#182921] text-[#12464e] dark:text-[#aceba7] ring-[#12464e]/15 dark:ring-[#283e32]',
    badgeClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70',
    dotClass: 'bg-emerald-500',
    ctaClass: 'bg-[#12464e] hover:bg-[#175862] text-white shadow-[0_8px_20px_-6px_rgba(18,70,78,0.4)]',
    Icon: Activity,
    autoDismissMs: 14000
  }
}

export default function CriticalAlertBanner({ alert, onReview, onDismiss }) {
  const [isMuted, setIsMuted] = useState(false)
  const onDismissRef = useRef(onDismiss)
  useEffect(() => {
    onDismissRef.current = onDismiss
  }, [onDismiss])

  const priority = alert ? resolvePriority(alert) : null
  const alertKey = alert?.id || alert?.patientId || null
  const autoDismissMs = priority?.autoDismissMs ?? null

  useEffect(() => {
    if (alertKey && !isMuted) {
      playMedicalAlertChime(priority?.tier === 'critical')
    }
  }, [alertKey])

  useEffect(() => {
    if (alertKey && autoDismissMs) {
      const timer = window.setTimeout(() => {
        onDismissRef.current?.()
      }, autoDismissMs)
      return () => window.clearTimeout(timer)
    }
  }, [alertKey, autoDismissMs])

  const bannerTree = (
    <AnimatePresence>
      {alert && priority && (
        <motion.aside
          key={alert.id || alert.patientId}
          aria-label="Incoming Patient Clinical Notification"
          initial={{ y: -32, opacity: 0, scale: 0.97 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: -24, opacity: 0, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 350, damping: 30, mass: 1 }}
          className="fixed top-5 right-5 z-[95] w-[calc(100%-2.5rem)] max-w-[540px] pointer-events-auto"
        >
          <div
            className={`relative overflow-hidden rounded-[22px] fluid-glass-elevated border ${priority.borderClass} ${priority.shadowClass} transition-colors`}
          >
            {/* Left 4px Semantic Severity Rail */}
            <span className={`absolute left-0 top-0 bottom-0 w-1 ${priority.railClass}`} />

            <div className="pl-5 pr-4 py-4 flex flex-col gap-3">
              {/* Top Row: Source / Event label + Mute + Close */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-[#12464e]/70 dark:text-[#aceba7]/80">
                  <span className={`w-2 h-2 rounded-full ${priority.dotClass}`} />
                  <span>
                    {alert.eventKind === 'reverify'
                      ? 'Patient Re-Verification Request'
                      : alert.eventKind === 'appointment'
                        ? (alert.isPriority ? 'Priority Consultation Request' : 'Patient Consultation Request')
                        : 'Incoming Patient Submission'}
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setIsMuted(!isMuted)}
                    title={isMuted ? 'Unmute notification chime' : 'Mute notification chime'}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-[#12464e] dark:hover:text-[#aceba7] hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={onDismiss}
                    title="Dismiss notification"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Middle Row: Avatar + Patient Name + New Patient Badge + Priority Pill */}
              <div className="flex items-start gap-3.5">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ring-1 ${priority.avatarClass}`}
                >
                  {getInitials(alert.patientName)}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-[15px] font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                      {formatName(alert.patientName)}
                    </h4>

                    {/* New Patient Indicator */}
                    {alert.isNewPatient && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-[#12464e] text-[#aceba7] dark:bg-[#aceba7] dark:text-[#0e120f] shadow-2xs">
                        <UserPlus className="w-2.5 h-2.5" />
                        New Patient
                      </span>
                    )}

                    {/* Issue-Status Driven Priority Badge */}
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${priority.badgeClass}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${priority.dotClass}`} />
                      {priority.label}
                    </span>
                  </div>

                  {/* Clinical Context Strip */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                      <MapPin className="w-3 h-3 text-[#12464e]/60 dark:text-[#aceba7]/70" />
                      {formatLocation(alert.locationLabel)}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">•</span>
                    <span className="font-mono font-bold text-[#12464e] dark:text-[#aceba7] tabular-nums">
                      SINBAD {alert.sinbadScore ?? 0}/6
                    </span>
                    {Number(alert.woundAreaCm2) > 0 && (
                      <>
                        <span className="text-slate-300 dark:text-slate-700">•</span>
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                          {Number(alert.woundAreaCm2).toFixed(2)} cm²
                        </span>
                      </>
                    )}
                    <span className="text-slate-300 dark:text-slate-700">•</span>
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      {formatStatusLabel(alert.triageLevel)}
                    </span>
                  </div>

                  {alert.patientNotes && (
                    <p className="mt-1.5 text-[11.5px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10 rounded-lg px-2.5 py-1.5 line-clamp-2 italic">
                      "{alert.patientNotes}"
                    </p>
                  )}
                </div>
              </div>

              {/* Bottom Action Bar */}
              <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-slate-100 dark:border-[#1e2d24]">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400 dark:text-slate-500">
                  <Clock className="w-3 h-3" />
                  <span>MRN: {alert.patientId}</span>
                  {alert.age ? <span>• {alert.age}y</span> : null}
                </span>

                <button
                  onClick={() => onReview(alert.patientId, alert.patientData)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-[0.98] ${priority.ctaClass}`}
                >
                  <span>
                    {priority.tier === 'critical' ? 'Examine Immediately' : 'Open Patient Case'}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )

  return typeof document !== 'undefined' ? createPortal(bannerTree, document.body) : bannerTree
}
