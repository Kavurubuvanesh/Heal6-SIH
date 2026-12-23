import React, { useState, useEffect } from 'react'
import {
  User,
  RefreshCw,
  Clock,
  Calendar,
  Tag,
  MapPin,
  Flame,
  Plus,
  Sparkles,
  Lock,
  FileText,
  Pencil
} from 'lucide-react'
import { GlassNav, MetricBadge } from './fluid'

export default function Header({
  patient,
  loggedInDoctor,
  onOpenAuthModal,
  onReset,
  onOpenReportModal,
  onOpenReferralModal,
  onOpenFhirModal,
  onOpenScribeModal,
  canEditDemographics = false,
  onOpenEditDemographics = null,
  isAnalyzing,
  isLiveBackend = false,
  streamStatus = { isConnected: false, protocol: 'DISCONNECTED', latencyMs: 0 }
}) {
  const [currentDateTime, setCurrentDateTime] = useState(new Date())

  // Live real-time clock ticker
  useEffect(() => {
    const timer = setInterval(() => setCurrentDateTime(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

  const formattedDate = currentDateTime.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })

  const formattedTime = currentDateTime.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  })

  const reportId =
    patient.reportNumber ||
    patient.reportId ||
    patient.actionPlan?.reportNumber ||
    (patient.assessmentId ? `ASMT-${String(patient.assessmentId).slice(0, 8).toUpperCase()}` : 'Pending')

  // Format triage string to clean Sentence case (e.g. "Urgent attention")
  const formatTriageText = (str) => {
    if (!str) return 'Assessment recorded'
    const cleaned = String(str).replace(/_/g, ' ').trim()
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase()
  }

  const triageScore = Number(patient.calculatedSinbad ?? patient.sinbadScore ?? 0)
  const rawTriageUpper = String(patient.triageLevel || '').toUpperCase()
  const isCriticalTriage =
    triageScore >= 4 ||
    rawTriageUpper.includes('CRITICAL') ||
    rawTriageUpper.includes('EMERGENCY') ||
    rawTriageUpper.includes('SURGICAL')
  const isModerateTriage =
    !isCriticalTriage &&
    (triageScore >= 2 ||
      rawTriageUpper.includes('MODERATE') ||
      rawTriageUpper.includes('URGENT') ||
      rawTriageUpper.includes('HIGH'))

  const triageTone = isCriticalTriage ? 'critical' : isModerateTriage ? 'moderate' : 'low'

  const doctorDisplayName = loggedInDoctor?.name || 'Attending Physician'
  const doctorCredentialBadge =
    loggedInDoctor?.license_id || loggedInDoctor?.license || loggedInDoctor?.credential || 'MD'

  const formatMetaValue = (val) => {
    if (!val) return null
    const cleaned = String(val).replace(/_/g, ' ').trim()
    if (!cleaned || cleaned.toLowerCase() === 'none' || cleaned.toLowerCase() === 'n/a') return null
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
  }

  const formattedDiabetes = formatMetaValue(patient.diabetesType)
  const formattedLocation = formatMetaValue(patient.locationLabel)

  return (
    <GlassNav
      as="header"
      position="header"
      className="md:sticky md:top-3 z-20 mx-4 sm:mx-6 mt-3 rounded-[24px] p-3.5 sm:p-4 flex flex-col gap-3 transition-all duration-300"
    >

        {/* ROW 1: Identity & Status Up Top + Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">

          {/* Left: Avatar + Identity + Status Badges */}
          <div className="flex items-center gap-3 flex-wrap min-w-0">
            {/* Avatar with Status Dot */}
            <div className="relative shrink-0">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 dark:bg-[#1f3a2c] border border-emerald-500/30 text-emerald-600 dark:text-[#aceba7] flex items-center justify-center font-bold text-sm shadow-2xs">
                <User className="w-5 h-5 text-emerald-600 dark:text-[#aceba7]" />
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-500 dark:bg-[#aceba7] border-2 border-white dark:border-[#141c17] rounded-full shadow-[0_0_6px_#aceba7]" />
            </div>

            {/* Patient Name */}
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight shrink-0">
              {patient.name}
            </h1>

            {/* Badges Inline Strip */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* Triage Level Badge (WCAG AA Semantic Tone) */}
              <MetricBadge tone={triageTone} dot>
                {formatTriageText(patient.triageLevel)}
              </MetricBadge>

              {/* Simulation / AI Status Badge */}
              <MetricBadge tone={isLiveBackend ? 'low' : 'moderate'} dot pulse={isLiveBackend}>
                {isLiveBackend ? 'PyTorch AI active' : 'Backend offline'}
              </MetricBadge>

              {/* Doctor Status Badge */}
              <button
                onClick={onOpenAuthModal}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border bg-slate-100 dark:bg-[#101813] border-slate-300/80 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/20 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-all cursor-pointer shrink-0"
                title={`Physician: ${doctorDisplayName}\nClick to switch doctor profile`}
              >
                <User className="w-3 h-3 text-slate-400 dark:text-slate-400" />
                <span className="font-semibold">{doctorDisplayName}</span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-sky-100 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border border-sky-300 dark:border-sky-800/80 font-bold">
                  {doctorCredentialBadge}
                </span>
              </button>
            </div>
          </div>

          {/* Right: Date/Time + Reset + Clinical Report CTA */}
          <div className="flex items-center gap-2.5 shrink-0 ml-auto">
            {/* Live Date & Time */}
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-100/80 border border-slate-200/80 text-xs text-slate-600 font-medium fluid-metric">
              <div className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>{formattedDate}</span>
              </div>
              <span className="text-slate-300">|</span>
              <div className="flex items-center gap-1 font-mono">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span>{formattedTime}</span>
              </div>
            </div>

            {/* Refresh live patient data without resetting active selection */}
            <button
              onClick={onReset}
              disabled={isAnalyzing}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white/90 border border-slate-200/90 hover:border-slate-300 rounded-full fluid-pressable shadow-2xs disabled:opacity-50 cursor-pointer"
              title="Refresh live chart and queue data"
              aria-label="Refresh chart data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isAnalyzing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            {canEditDemographics && onOpenEditDemographics && (
              <button
                type="button"
                onClick={onOpenEditDemographics}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#12464e] bg-white/90 border border-slate-200/90 hover:border-[#12464e]/40 rounded-full fluid-pressable shadow-2xs cursor-pointer"
                title="Edit patient demographics and wound site"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit Profile</span>
              </button>
            )}

            {/* Primary CTA: Clinical Report */}
            <button
              onClick={onOpenReportModal}
              className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-white bg-[#12464e] hover:bg-[#175761] border border-[#12464e] rounded-full fluid-pressable shadow-[0_8px_18px_-8px_rgba(18,70,78,0.5)] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#aceba7]" />
              <span>Clinical Report</span>
            </button>
          </div>
        </div>

        {/* ROW 2: Metadata as a Single Aligned Strip */}
        <div className="flex items-center gap-3.5 flex-wrap text-xs text-slate-600 dark:text-slate-300 pt-2.5 border-t border-slate-200/80 dark:border-white/10">
          {/* MRN */}
          <div className="inline-flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="text-slate-500 dark:text-slate-400 font-medium">MRN</span>
            <span className="font-bold text-slate-900 dark:text-white font-mono">{patient.id}</span>
          </div>

          <span className="text-slate-300 dark:text-slate-700 select-none">|</span>

          {/* Report ID */}
          <div className="inline-flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="text-slate-500 dark:text-slate-400 font-medium">Report</span>
            <span className="font-bold text-slate-900 dark:text-white font-mono">{reportId}</span>
          </div>

          <span className="text-slate-300 dark:text-slate-700 select-none">|</span>

          {/* Age & Sex */}
          <span className="font-bold text-slate-900 dark:text-white">
            {patient.age} yrs · {patient.gender}
          </span>

          <span className="text-slate-300 dark:text-slate-700 select-none">|</span>

          {/* HbA1c */}
          <div className="inline-flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="text-amber-600 dark:text-amber-400 font-medium">HbA1c</span>
            <span className="font-bold text-amber-700 dark:text-amber-300 font-mono">{patient.hba1c}</span>
          </div>

          {formattedDiabetes && (
            <>
              <span className="text-slate-300 dark:text-slate-700 select-none">|</span>

              {/* Diabetes Type */}
              <span className="text-slate-700 dark:text-slate-300 font-medium">
                {formattedDiabetes}
              </span>
            </>
          )}

          {formattedLocation && (
            <>
              <span className="text-slate-300 dark:text-slate-700 select-none">|</span>

              {/* Location */}
              <div className="inline-flex items-center gap-1.5 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                  {formattedLocation}
                </span>
              </div>
            </>
          )}
        </div>

    </GlassNav>
  )
}

