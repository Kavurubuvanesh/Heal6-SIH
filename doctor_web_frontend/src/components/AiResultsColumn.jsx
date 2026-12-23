import React, { useState } from 'react'
import {
  AlertTriangle,
  Activity,
  Maximize2,
  Sliders,
  TrendingDown,
  FileText,
  Siren,
  ShieldCheck,
  CheckCircle,
  HelpCircle,
  Clock,
  Layers,
  ChevronRight,
  Sparkles,
  Zap,
  Target,
  Eye,
  AlertCircle,
  TrendingUp,
  BarChart2
} from 'lucide-react'

export default function AiResultsColumn({
  patient,
  sinbadScore = 0,
  woundArea = 0,
  majorAxisCm = 0,
  minorAxisCm = 0,
  arucoScale = 42,
  infectionRisk = 0,
  convnextConfidence = 0,
  tissueBreakdown = { granulation: 0, slough: 0, necrotic: 0 },
  healingTime = 'Pending Analysis',
  triageLabel = 'AWAITING SCAN',
  triageColor = '#64748b',
  siteHindfoot = false,
  ischemia = false,
  neuropathy = false,
  hasInfection = false,
  depthDeep = false,
  arucoDetected = null,
  isAnalyzing = false,
  hasAnalyzed = false,
  onGenerateReport,
  onGenerateReferral
}) {
  // Safety alert acknowledgment state
  const [alertAcknowledged, setAlertAcknowledged] = useState(false)

  // Accurate tissue percentages (never overwrite valid 0% with fallback!)
  const granPct = Number(tissueBreakdown?.granulation ?? 0)
  const sloughPct = Number(tissueBreakdown?.slough ?? 0)
  const necrPct = Number(tissueBreakdown?.necrotic ?? 0)
  const fmtPct = (v) => (Number.isInteger(v) ? `${v}` : v.toFixed(1).replace(/\.0$/, ''))

  // Clean formatted triage label (no raw underscores)
  const formattedTriageLabel = String(triageLabel || 'Assessed')
    .replace(/_/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')

  // Dynamic visual ulcer / infection signal classification (confirm clinically)
  const isHighInfection = infectionRisk >= 60
  const isModInfection = infectionRisk >= 30 && infectionRisk < 60
  const infectionStroke = isHighInfection ? '#f43f5e' : isModInfection ? '#f59e0b' : '#10b981'
  const infectionStatusText = isHighInfection
    ? 'Elevated Ulcer/Infection Signal'
    : isModInfection
      ? 'Moderate Visual Signal'
      : 'Low Visual Signal'
  const infectionTierText = isHighInfection ? 'High Signal' : isModInfection ? 'Moderate Signal' : 'Low Signal'

  // Compute circular gauge parameters for Infection Risk
  const radius = 28
  const circumference = 2 * Math.PI * radius
  const strokeDashoffset = circumference - (Math.min(Math.max(infectionRisk, 0), 100) / 100) * circumference

  // Dynamic 6-Axis Radar Points aligned with IWGDF SINBAD clinical rules
  const hasWound = Number(woundArea) > 0
  const isBacterialInfected = Boolean(hasInfection)
  const isAreaSignificant = Boolean(hasWound && arucoDetected && Number(woundArea) >= 1.0)
  const isSiteActive = Boolean(hasWound && siteHindfoot)
  const isDepthActive = Boolean(hasWound && depthDeep)

  // Semantic radar polygon color
  const radarFill =
    sinbadScore >= 4
      ? 'rgba(244, 63, 94, 0.24)'
      : sinbadScore >= 2
        ? 'rgba(245, 158, 11, 0.24)'
        : 'rgba(172, 235, 167, 0.35)'
  const radarStroke =
    sinbadScore >= 4 ? '#f43f5e' : sinbadScore >= 2 ? '#f59e0b' : '#12464e'

  const radarPoints = [
    { name: 'Infection', val: isBacterialInfected ? 95 : 25, active: isBacterialInfected, pt: isBacterialInfected ? '1' : '0' },
    { name: 'Depth', val: isDepthActive ? 90 : 20, active: isDepthActive, pt: isDepthActive ? '1' : '0' },
    { name: 'Area', val: isAreaSignificant ? 85 : 20, active: isAreaSignificant, pt: isAreaSignificant ? '1' : '0' },
    { name: 'Ischemia', val: ischemia ? 90 : 20, active: ischemia, pt: ischemia ? '1' : '0' },
    { name: 'Site', val: isSiteActive ? 85 : 20, active: isSiteActive, pt: isSiteActive ? '1' : '0' },
    { name: 'Neuro', val: neuropathy ? 95 : 20, active: neuropathy, pt: neuropathy ? '1' : '0' },
  ]

  // True orthogonal caliper dimensions from segmentation mask (never fabricate ellipse factors)
  const numericArea = Number(woundArea) || 0
  const hasRealCalipers = numericArea > 0 && Number(majorAxisCm) > 0 && Number(minorAxisCm) > 0
  const majorAxis = numericArea <= 0 ? '0.0 cm' : (hasRealCalipers ? `${Number(majorAxisCm).toFixed(1)} cm` : 'Measure clinically')
  const minorAxis = numericArea <= 0 ? '0.0 cm' : (hasRealCalipers ? `${Number(minorAxisCm).toFixed(1)} cm` : 'Measure clinically')

  if (isAnalyzing) {
    return (
      <div className="bg-white dark:bg-[#0c1524]/85 backdrop-blur-xl rounded-2xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col justify-between gap-4 h-full animate-pulse select-none">
        <div className="bg-slate-100 dark:bg-slate-800 rounded-xl h-16" />
        <div className="bg-slate-100 dark:bg-slate-800 rounded-xl h-48" />
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-slate-100 dark:bg-slate-800 rounded-xl h-28" />
          <div className="bg-slate-100 dark:bg-slate-800 rounded-xl h-28" />
          <div className="bg-slate-100 dark:bg-slate-800 rounded-xl h-28" />
        </div>
      </div>
    )
  }

  if (!hasAnalyzed) {
    return (
      <div className="glass-panel-luxury rounded-3xl p-8 border border-slate-200/80 dark:border-white/10 shadow-lg text-center space-y-2.5">
        <div className="w-11 h-11 rounded-2xl bg-[#aceba7]/20 text-[#12464e] dark:text-[#aceba7] border border-[#aceba7]/40 mx-auto flex items-center justify-center">
          <Sparkles className="w-5 h-5" />
        </div>
        <h3 className="text-base font-serif-luxury font-bold text-slate-900 dark:text-white">
          Ready for Fresh Clinic Intake Analysis
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto leading-relaxed">
          Upload or capture today&apos;s foot photograph on the left, enter patient demographics (or link an existing patient for a follow-up visit), toggle clinical exam findings, and run <span className="font-bold text-[#12464e] dark:text-[#aceba7]">Run SINBAD Wound Analysis</span> to generate a live wound assessment.
        </p>
      </div>
    )
  }

  return (
    <div className="spotlight-card glass-panel-luxury rounded-3xl p-5 md:p-6 border border-slate-200/80 dark:border-white/10 shadow-xl flex flex-col gap-4.5 transition-all w-full relative overflow-hidden group">
      {/* 1. Clean Single-Line Header (No Subtitle, No SOTA strip) */}
      <div className="flex items-center justify-between border-b border-[#12464e]/10 dark:border-[#223229] pb-3.5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] flex items-center justify-center font-bold border border-[#aceba7]/30 shadow-inner">
            <Sparkles className="w-5 h-5" />
          </div>
          <h3 className="text-lg font-serif-luxury font-bold text-slate-900 dark:text-white tracking-wide">
            Clinical AI Diagnostics
          </h3>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-mono font-bold text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/20 dark:bg-[#aceba7]/10 px-3.5 py-1.5 rounded-full border border-[#aceba7]/30 shadow-xs">
            ConvNeXt: {convnextConfidence}%
          </span>
        </div>
      </div>

      {/* 2. Middle Row: Large SINBAD Radar (Left) + 3 Vertically Stacked Metric Cards (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Large SINBAD Radar Card (lg:col-span-7) */}
        <div className="lg:col-span-7 bg-slate-50/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-white/5 rounded-2xl p-5 flex flex-col justify-between gap-4 shadow-inner">
          <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/5 pb-2.5">
            <div className="flex items-center gap-2.5">
              <Activity className="w-5 h-5 text-[#12464e] dark:text-[#aceba7]" />
              <span className="text-sm font-serif-luxury font-bold text-slate-900 dark:text-slate-100 tracking-wide">
                SINBAD Clinical Radar
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/20 dark:bg-[#aceba7]/15 px-3 py-1 rounded-full tracking-tight font-mono border border-[#aceba7]/35">
                Score: {sinbadScore}/6
              </span>
              <span
                className="text-xs font-bold px-3 py-1 rounded-full border"
                style={{
                  color: triageColor,
                  backgroundColor: `${triageColor}15`,
                  borderColor: `${triageColor}35`
                }}
              >
                {formattedTriageLabel}
              </span>
            </div>
          </div>

          {/* Large Radar Chart (Centered) with Vertex Labels */}
          <div className="flex flex-col items-center justify-center py-1">
            <div className="w-60 h-60 sm:w-68 sm:h-68 md:w-72 md:h-72 relative flex items-center justify-center">
              <svg className="w-full h-full overflow-visible" viewBox="0 0 240 240">
                {/* Hexagon Grid Rings (centered at 120, 120, radius 76) */}
                {[0.33, 0.66, 1].map((scale, i) => (
                  <polygon
                    key={i}
                    points="120,44 186,82 186,158 120,196 54,158 54,82"
                    transform={`scale(${scale})`}
                    transformOrigin="120 120"
                    fill="none"
                    stroke="#cbd5e1"
                    className="dark:stroke-slate-700/70"
                    strokeWidth="1.2"
                  />
                ))}
                <line x1="120" y1="120" x2="120" y2="44" stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />
                <line x1="120" y1="120" x2="186" y2="82" stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />
                <line x1="120" y1="120" x2="186" y2="158" stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />
                <line x1="120" y1="120" x2="120" y2="196" stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />
                <line x1="120" y1="120" x2="54" y2="158" stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />
                <line x1="120" y1="120" x2="54" y2="82" stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />

                {/* Axis Vertex Labels */}
                <text x="120" y="32" textAnchor="middle" className="fill-slate-600 dark:fill-slate-300 text-[10px] font-bold">Bacterial</text>
                <text x="196" y="80" textAnchor="start" className="fill-slate-600 dark:fill-slate-300 text-[10px] font-bold">Depth</text>
                <text x="196" y="164" textAnchor="start" className="fill-slate-600 dark:fill-slate-300 text-[10px] font-bold">Area</text>
                <text x="120" y="214" textAnchor="middle" className="fill-slate-600 dark:fill-slate-300 text-[10px] font-bold">Ischemia</text>
                <text x="44" y="164" textAnchor="end" className="fill-slate-600 dark:fill-slate-300 text-[10px] font-bold">Site</text>
                <text x="44" y="80" textAnchor="end" className="fill-slate-600 dark:fill-slate-300 text-[10px] font-bold">Neuro</text>

                {/* Patient Dynamic Radar Polygon */}
                <polygon
                  points={`
                    120,${120 - (radarPoints[0].val / 100) * 76}
                    ${120 + (radarPoints[1].val / 100) * 66},${120 - (radarPoints[1].val / 100) * 38}
                    ${120 + (radarPoints[2].val / 100) * 66},${120 + (radarPoints[2].val / 100) * 38}
                    120,${120 + (radarPoints[3].val / 100) * 76}
                    ${120 - (radarPoints[4].val / 100) * 66},${120 + (radarPoints[4].val / 100) * 38}
                    ${120 - (radarPoints[5].val / 100) * 66},${120 - (radarPoints[5].val / 100) * 38}
                  `}
                  fill={radarFill}
                  stroke={radarStroke}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  className="transition-all duration-300 ease-out"
                />
              </svg>
            </div>

            {/* Clear & Legible 6 Factor Pills */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs font-mono font-bold text-center w-full mt-3">
              <span className={`py-1.5 px-2 rounded-xl border ${radarPoints[4].active ? 'text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/20 border-[#aceba7]/40 shadow-xs' : 'text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>Site: {radarPoints[4].pt}</span>
              <span className={`py-1.5 px-2 rounded-xl border ${radarPoints[3].active ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 shadow-xs' : 'text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>Ischemia: {radarPoints[3].pt}</span>
              <span className={`py-1.5 px-2 rounded-xl border ${radarPoints[5].active ? 'text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/20 border-[#aceba7]/40 shadow-xs' : 'text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>Neuro: {radarPoints[5].pt}</span>
              <span className={`py-1.5 px-2 rounded-xl border ${radarPoints[0].active ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 shadow-xs' : 'text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>Bacterial: {radarPoints[0].pt}</span>
              <span className={`py-1.5 px-2 rounded-xl border ${radarPoints[2].active ? 'text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/20 border-[#aceba7]/40 shadow-xs' : 'text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>Area: {radarPoints[2].pt}</span>
              <span className={`py-1.5 px-2 rounded-xl border ${radarPoints[1].active ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 shadow-xs' : 'text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>Depth: {radarPoints[1].pt}</span>
            </div>
          </div>
        </div>

        {/* Right: 3 Vertically Stacked Metric Cards (lg:col-span-5) */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-3.5">
          {/* Metric 1: Wound Area */}
          <div className="spotlight-card bg-white/90 dark:bg-[#0e120f]/90 backdrop-blur-md rounded-2xl p-4 border border-slate-200/90 dark:border-white/10 flex flex-col justify-between shadow-sm transition-all hover:border-[#aceba7]/50">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span className="text-xs font-bold uppercase tracking-wider font-mono">Wound Area</span>
              <span className="p-1.5 rounded-xl bg-[#aceba7]/20 text-[#12464e] dark:text-[#aceba7] border border-[#aceba7]/30">
                <Target className="w-4 h-4" />
              </span>
            </div>

            <div className="flex items-center justify-between my-2">
              <div className="text-2xl sm:text-3xl font-bold font-serif-luxury text-slate-900 dark:text-white tracking-tight">
                {woundArea} <span className="text-sm font-sans font-normal text-slate-500">cm²</span>
              </div>
              <p className="text-xs font-bold text-[#12464e] dark:text-[#aceba7] font-mono bg-[#aceba7]/15 px-2.5 py-1 rounded-lg border border-[#aceba7]/25">
                {arucoDetected === false ? 'Uncalibrated Est.' : !hasAnalyzed ? 'Pending Scan' : `${arucoScale} px/cm`}
              </p>
            </div>

            <div className="pt-2 border-t border-slate-200/70 dark:border-white/10 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between font-mono font-semibold">
              <span>Major: {majorAxis}</span>
              <span>Minor: {minorAxis}</span>
            </div>
          </div>

          {/* Metric 2: Ulcer / Infection Signal */}
          <div className="spotlight-card bg-white/90 dark:bg-[#0e120f]/90 backdrop-blur-md rounded-2xl p-4 border border-slate-200/90 dark:border-white/10 flex flex-col justify-between shadow-sm transition-all hover:border-rose-400/50">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span className="text-xs font-bold uppercase tracking-wider font-mono">Ulcer / Infection Signal</span>
              <span className="p-1.5 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25">
                <Activity className="w-4 h-4" />
              </span>
            </div>

            <div className="flex items-center justify-between my-2">
              <div className="flex flex-col">
                <div className={`text-2xl sm:text-3xl font-bold font-serif-luxury tracking-tight ${isHighInfection ? 'text-rose-600 dark:text-rose-400' : isModInfection ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                  {Number(infectionRisk || 0).toFixed(1).replace(/\.0$/, '')}%
                </div>
                <span className={`text-xs font-bold mt-0.5 ${isHighInfection ? 'text-amber-600 dark:text-amber-400' : isModInfection ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                  {infectionStatusText}
                </span>
              </div>

              {/* Circular Concentric Gauge */}
              <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
                <div className="absolute inset-0 rounded-full border border-dashed border-rose-400/40 animate-orbit-slow pointer-events-none" />
                <svg className="w-12 h-12 transform -rotate-90" viewBox="0 0 66 66">
                  <circle
                    cx="33"
                    cy="33"
                    r={radius}
                    stroke={`${infectionStroke}25`}
                    strokeWidth="5.5"
                    fill="transparent"
                  />
                  <circle
                    cx="33"
                    cy="33"
                    r={radius}
                    stroke={infectionStroke}
                    strokeWidth="5.5"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeDashoffset}
                    strokeLinecap="round"
                    fill="transparent"
                    className="transition-all duration-1000 ease-out"
                  />
                </svg>
                <span className="absolute text-xs font-bold font-mono text-slate-900 dark:text-slate-100">
                  {Math.round(infectionRisk)}%
                </span>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200/70 dark:border-white/10 text-xs text-slate-500 dark:text-slate-400 font-mono font-semibold flex items-center justify-between">
              <span>Visual Signal · Confirm Clinically</span>
              <span className={`font-bold ${isHighInfection ? 'text-rose-600 dark:text-rose-400' : isModInfection ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {infectionTierText}
              </span>
            </div>
          </div>

          {/* Metric 3: UNet++ SOTA Multiclass Tissue Breakdown */}
          <div className="spotlight-card bg-white/90 dark:bg-[#0e120f]/90 backdrop-blur-md rounded-2xl p-4 border border-slate-200/90 dark:border-white/10 flex flex-col justify-between shadow-sm transition-all hover:border-[#aceba7]/50">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span className="text-xs font-bold uppercase tracking-wider font-mono">UNet++ Margins</span>
              <span className="p-1.5 rounded-xl bg-[#aceba7]/20 text-[#12464e] dark:text-[#aceba7] border border-[#aceba7]/30">
                <Layers className="w-4 h-4" />
              </span>
            </div>

            <div className="my-2">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#aceba7] shadow-xs" />
                  <span className="font-serif-luxury font-bold text-sm">Tissue Segments</span>
                </div>
                <span className="text-xs font-mono text-[#12464e] dark:text-[#aceba7] font-bold">EffNet-B4</span>
              </div>

              {/* Multi-segmented 4-class tissue bar */}
              <div className="w-full h-3 rounded-full bg-slate-200 dark:bg-slate-800 flex overflow-hidden mt-2 border border-slate-300 dark:border-white/10 shadow-inner">
                <div
                  style={{ width: `${granPct}%` }}
                  className="bg-[#aceba7] h-full transition-all duration-500"
                  title={`Granulation: ${fmtPct(granPct)}%`}
                />
                <div
                  style={{ width: `${sloughPct}%` }}
                  className="bg-amber-400 h-full transition-all duration-500"
                  title={`Slough: ${fmtPct(sloughPct)}%`}
                />
                <div
                  style={{ width: `${necrPct}%` }}
                  className="bg-rose-600 h-full transition-all duration-500"
                  title={`Necrotic: ${fmtPct(necrPct)}%`}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200/70 dark:border-white/10 text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between font-mono font-bold">
              <span className="text-[#12464e] dark:text-[#aceba7]">{fmtPct(granPct)}% Gran</span>
              <span className="text-amber-600 dark:text-amber-400">{fmtPct(sloughPct)}% Slough</span>
              <span className="text-rose-600 dark:text-rose-400">{fmtPct(necrPct)}% Necr</span>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Action CTAs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
        <button
          onClick={onGenerateReport}
          className="w-full py-3.5 px-5 rounded-2xl bg-[#12464e] hover:bg-[#12464e]/90 text-white font-bold text-sm flex items-center justify-center gap-2.5 transition-all border border-[#aceba7]/30 shadow-lg shadow-[#12464e]/20 cursor-pointer group/btn"
        >
          <FileText className="w-5 h-5 text-[#aceba7] transition-transform group-hover/btn:scale-110" />
          <span className="font-serif-luxury tracking-wide text-sm text-[#aceba7]">Clinical Report</span>
        </button>

        <button
          onClick={onGenerateReferral}
          className="w-full py-3.5 px-5 rounded-2xl bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white font-bold text-sm flex items-center justify-center gap-2.5 transition-all shadow-lg shadow-rose-900/20 cursor-pointer group/btn border border-rose-400/30"
        >
          <Siren className="w-5 h-5 transition-transform group-hover/btn:rotate-12" />
          <span className="font-serif-luxury tracking-wide text-sm">Vascular Referral</span>
        </button>
      </div>
    </div>
  )
}
