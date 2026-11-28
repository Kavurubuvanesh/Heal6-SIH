import React from 'react'
import {
  Activity,
  ShieldCheck,
  HeartPulse,
  Crosshair,
  Download
} from 'lucide-react'

function getTissuePct(tissue, key, shortKey) {
  if (!tissue || typeof tissue !== 'object') return 0
  const val = tissue[key] ?? tissue[shortKey] ?? 0
  return Number.isFinite(Number(val)) ? Number(val) : 0
}

export default function AnalyticsView({ cases = [] }) {
  // Strictly use live authenticated patient records — never merge synthetic demo datasets
  const cohortMap = new Map()
  ;(Array.isArray(cases) ? cases : []).forEach((c) => {
    if (c && c.id) cohortMap.set(c.id, c)
  })
  const liveCohort = Array.from(cohortMap.values())
  const count = liveCohort.length

  const pct = (n) => (count > 0 ? Math.round((n / count) * 100) : 0)

  // 1. Mean SINBAD Score
  const totalSinbadSum = liveCohort.reduce((acc, c) => acc + (Number(c.calculatedSinbad) || 0), 0)
  const meanSinbad = count > 0 ? (totalSinbadSum / count).toFixed(1) : '0.0'

  // 2. Mean Wound Area (cm²)
  const totalAreaSum = liveCohort.reduce((acc, c) => acc + (Number(c.woundAreaCm2) || 0), 0)
  const meanArea = count > 0 ? (totalAreaSum / count).toFixed(2) : '0.00'

  // 3. Physician Verification Rate
  const verifiedCases = liveCohort.filter((c) => Boolean(c.verifiedByDoctor))
  const verifiedPct = pct(verifiedCases.length)

  // 4. SINBAD Stratified Distribution
  const sinbad0to1 = liveCohort.filter((c) => (Number(c.calculatedSinbad) || 0) <= 1)
  const sinbad2to3 = liveCohort.filter((c) => {
    const s = Number(c.calculatedSinbad) || 0
    return s >= 2 && s <= 3
  })
  const sinbad4to5 = liveCohort.filter((c) => {
    const s = Number(c.calculatedSinbad) || 0
    return s >= 4 && s <= 5
  })
  const sinbad6 = liveCohort.filter((c) => (Number(c.calculatedSinbad) || 0) >= 6)

  const pct0to1 = pct(sinbad0to1.length)
  const pct2to3 = pct(sinbad2to3.length)
  const pct4to5 = pct(sinbad4to5.length)
  const pct6 = pct(sinbad6.length)

  // 5. Clinical Etiology Breakdown (mutually exclusive)
  const pureNeuropathic = liveCohort.filter((c) => c.neuropathyScore === 1 && c.ischemiaScore !== 1)
  const neuroIschemic = liveCohort.filter((c) => c.neuropathyScore === 1 && c.ischemiaScore === 1)
  const pureIschemic = liveCohort.filter((c) => c.neuropathyScore !== 1 && c.ischemiaScore === 1)
  const neitherOrUnrecorded = liveCohort.filter((c) => c.neuropathyScore !== 1 && c.ischemiaScore !== 1)

  const pctNeuropathic = pct(pureNeuropathic.length)
  const pctNeuroIschemic = pct(neuroIschemic.length)
  const pctIschemic = pct(pureIschemic.length)
  const pctOther = pct(neitherOrUnrecorded.length)

  // 6. Mean Ulcer / Visual Risk Signal
  const totalInfectionSum = liveCohort.reduce((acc, c) => acc + (Number(c.infectionRiskPercent) || 0), 0)
  const meanInfectionRisk = count > 0 ? (totalInfectionSum / count).toFixed(1) : '0.0'

  // 7. Tissue Composition Averages (only among active ulcer cases with area > 0)
  const ulcerCases = liveCohort.filter((c) => Number(c.woundAreaCm2 || 0) > 0)
  const ulcerCount = ulcerCases.length
  const avgGranulation = ulcerCount > 0
    ? Math.round(ulcerCases.reduce((acc, c) => acc + getTissuePct(c.tissueBreakdown, 'granulation', 'gran'), 0) / ulcerCount)
    : 0
  const avgSlough = ulcerCount > 0
    ? Math.round(ulcerCases.reduce((acc, c) => acc + getTissuePct(c.tissueBreakdown, 'slough', 'slough'), 0) / ulcerCount)
    : 0
  const avgNecrotic = ulcerCount > 0
    ? Math.round(ulcerCases.reduce((acc, c) => acc + getTissuePct(c.tissueBreakdown, 'necrotic', 'necr'), 0) / ulcerCount)
    : 0

  // 8. ArUco Calibration Coverage
  const calibratedCount = liveCohort.filter((c) => Boolean(c.arucoDetected)).length
  const uncalibratedCount = count - calibratedCount

  const exportAnalyticsData = () => {
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      'Metric,Value\n' +
      `Total Live Cases,${count}\n` +
      `Physician Verified Cases,${verifiedCases.length} (${verifiedPct}%)\n` +
      `Mean SINBAD Severity,${meanSinbad} / 6\n` +
      `Mean Wound Area,${meanArea} cm2\n` +
      `Mean Visual Ulcer/Infection Signal,${meanInfectionRisk}%\n` +
      `Urgent Cases (SINBAD >= 4),${sinbad4to5.length + sinbad6.length} (${pct(sinbad4to5.length + sinbad6.length)}%)\n` +
      `Active Ulcer Mean Granulation,${avgGranulation}%\n` +
      `Active Ulcer Mean Slough,${avgSlough}%\n` +
      `Active Ulcer Mean Necrotic,${avgNecrotic}%\n` +
      `ArUco Calibrated Scans,${calibratedCount}\n` +
      `Uncalibrated Estimate Scans,${uncalibratedCount}\n`

    const encodedUri = encodeURI(csvContent)
    const link = document.createElement('a')
    link.setAttribute('href', encodedUri)
    link.setAttribute('download', `heal6_live_cohort_analytics_${new Date().toISOString().slice(0, 10)}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6 max-w-7xl mx-auto w-full">
      {/* 1. Header Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-serif-luxury font-bold text-slate-900 dark:text-white tracking-tight">
            Population Health & Clinical Telemetry
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Computed strictly from live authenticated patient records in your clinic database.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 bg-white/80 dark:bg-[#0e120f]/80 backdrop-blur-xl px-4 py-2 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-xs text-xs font-mono">
            <span className={`w-2 h-2 rounded-full ${count > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            <span className="text-slate-800 dark:text-slate-200 font-bold">
              {count} Live Tracked {count === 1 ? 'Case' : 'Cases'}
            </span>
          </div>

          <button
            onClick={exportAnalyticsData}
            disabled={count === 0}
            className="flex items-center gap-2 px-4 py-2 text-xs font-serif-luxury font-bold text-slate-700 dark:text-slate-200 bg-white/80 dark:bg-[#0e120f]/80 border border-slate-200/80 dark:border-white/10 hover:border-[#aceba7]/50 rounded-2xl hover:bg-slate-50 dark:hover:bg-[#12464e]/30 transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5 text-[#12464e] dark:text-[#aceba7]" />
            <span>Export Live Analytics (CSV)</span>
          </button>
        </div>
      </div>

      {count === 0 ? (
        <div className="glass-panel-luxury p-10 rounded-3xl border border-slate-200/80 dark:border-white/10 text-center space-y-2">
          <p className="text-base font-bold text-slate-800 dark:text-white">No Live Patient Assessments Recorded Yet</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Cohort metrics will populate automatically as real screenings arrive from the Patient Mobile App, Patient Web Portal, or Clinic Intake Assessment.
          </p>
        </div>
      ) : (
        <>
          {/* 2. Top 4 Clinical Outcome KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="spotlight-card glass-panel-luxury p-5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-sm flex items-center justify-between transition-all hover:border-[#aceba7]/40">
              <div>
                <span className="text-[10px] font-mono uppercase font-bold text-slate-400 dark:text-slate-500">Live Cohort Size</span>
                <div className="text-3xl font-bold font-serif-luxury text-slate-900 dark:text-white mt-1">
                  {count} {count === 1 ? 'Case' : 'Cases'}
                </div>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] flex items-center justify-center font-bold border border-[#aceba7]/30">
                <Activity className="w-6 h-6" />
              </div>
            </div>

            <div className="spotlight-card glass-panel-luxury p-5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-sm flex items-center justify-between transition-all hover:border-[#aceba7]/40">
              <div>
                <span className="text-[10px] font-mono uppercase font-bold text-slate-400 dark:text-slate-500">Physician Sign-Off Rate</span>
                <div className="text-3xl font-bold font-serif-luxury text-[#12464e] dark:text-[#aceba7] mt-1">
                  {verifiedCases.length}/{count} ({verifiedPct}%)
                </div>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] flex items-center justify-center font-bold border border-[#aceba7]/30">
                <HeartPulse className="w-6 h-6" />
              </div>
            </div>

            <div className="spotlight-card glass-panel-luxury p-5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-sm flex items-center justify-between transition-all hover:border-rose-400/40">
              <div>
                <span className="text-[10px] font-mono uppercase font-bold text-slate-400 dark:text-slate-500">Urgent SINBAD (≥4)</span>
                <div className="text-3xl font-bold font-serif-luxury text-rose-600 dark:text-rose-400 mt-1">
                  {sinbad4to5.length + sinbad6.length} ({pct(sinbad4to5.length + sinbad6.length)}%)
                </div>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center font-bold border border-rose-500/20">
                <ShieldCheck className="w-6 h-6" />
              </div>
            </div>

            <div className="spotlight-card glass-panel-luxury p-5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-sm flex items-center justify-between transition-all hover:border-[#aceba7]/40">
              <div>
                <span className="text-[10px] font-mono uppercase font-bold text-slate-400 dark:text-slate-500">Mean Wound Area</span>
                <div className="text-3xl font-bold font-serif-luxury text-slate-900 dark:text-white mt-1">
                  {meanArea} cm²
                </div>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] flex items-center justify-center font-bold border border-[#aceba7]/30">
                <Crosshair className="w-6 h-6" />
              </div>
            </div>
          </div>

          {/* 3. Tissue Composition, Visual Signal & Calibration Coverage */}
          <div className="spotlight-card glass-panel-luxury p-5.5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-sm flex flex-col gap-4">
            <div className="flex items-center justify-between border-b border-slate-200/60 dark:border-white/5 pb-3">
              <h3 className="text-base font-serif-luxury font-semibold text-slate-900 dark:text-white">
                Active Ulcer Tissue Morphometry & Calibration Telemetry
              </h3>
              <span className="text-xs font-mono font-bold text-[#12464e] dark:text-[#aceba7] bg-[#aceba7]/15 px-3 py-1 rounded-full border border-[#aceba7]/30">
                Mean SINBAD: {meanSinbad} / 6
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-2xl bg-white/70 dark:bg-[#0e120f]/60 border border-slate-200/70 dark:border-white/5 flex flex-col justify-between gap-2.5 shadow-xs">
                <span className="text-xs font-serif-luxury text-slate-700 dark:text-slate-300 font-semibold">
                  Mean Tissue Composition ({ulcerCount} active {ulcerCount === 1 ? 'ulcer' : 'ulcers'})
                </span>
                <div className="flex items-center gap-2 flex-wrap mt-0.5">
                  <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    {avgGranulation}% Granulation
                  </span>
                  <span className="text-xs text-slate-300 dark:text-slate-600">•</span>
                  <span className="text-xs font-mono font-bold text-amber-500">
                    {avgSlough}% Slough
                  </span>
                  <span className="text-xs text-slate-300 dark:text-slate-600">•</span>
                  <span className="text-xs font-mono font-bold text-rose-500">
                    {avgNecrotic}% Necrotic
                  </span>
                </div>
                <div className="w-full h-3 rounded-full bg-slate-100 dark:bg-slate-800 flex overflow-hidden shadow-inner">
                  <div style={{ width: `${avgGranulation}%` }} className="bg-emerald-500 h-full" />
                  <div style={{ width: `${avgSlough}%` }} className="bg-amber-400 h-full" />
                  <div style={{ width: `${avgNecrotic}%` }} className="bg-rose-500 h-full" />
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white/70 dark:bg-[#0e120f]/60 border border-slate-200/70 dark:border-white/5 flex flex-col justify-between gap-2.5 shadow-xs">
                <span className="text-xs font-serif-luxury text-slate-700 dark:text-slate-300 font-semibold">
                  Mean Visual Ulcer / Infection Signal
                </span>
                <div className="text-2xl font-bold font-serif-luxury text-[#12464e] dark:text-[#aceba7] mt-0.5">
                  {meanInfectionRisk}%
                </div>
                <span className="text-[10px] text-slate-400 dark:text-slate-500">
                  Visual screening score — requires bedside confirmation
                </span>
              </div>

              <div className="p-4 rounded-2xl bg-white/70 dark:bg-[#0e120f]/60 border border-slate-200/70 dark:border-white/5 flex flex-col justify-between gap-2.5 shadow-xs">
                <span className="text-xs font-serif-luxury text-slate-700 dark:text-slate-300 font-semibold">
                  ArUco Scale Calibration Status
                </span>
                <div className="flex items-center gap-2 flex-wrap text-xs font-mono mt-0.5">
                  <span className="px-2.5 py-1 rounded-lg bg-[#aceba7]/20 text-[#12464e] dark:text-[#aceba7] font-bold">
                    Calibrated: {calibratedCount}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold">
                    Uncalibrated Est.: {uncalibratedCount}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 4. Score Distribution & Etiology */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-6 spotlight-card glass-panel-luxury p-5.5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-sm flex flex-col justify-between gap-4">
              <div>
                <h3 className="text-base font-serif-luxury font-semibold text-slate-900 dark:text-white">
                  SINBAD Score Distribution
                </h3>
              </div>

              <div className="space-y-3">
                {[
                  {
                    score: 'Score 0 - 1',
                    label: 'Low Risk',
                    count: sinbad0to1.length,
                    percent: pct0to1,
                    color: 'bg-[#aceba7]',
                    badgeColor: 'bg-[#aceba7]/20 text-[#12464e] dark:text-[#aceba7] border-[#aceba7]/40'
                  },
                  {
                    score: 'Score 2 - 3',
                    label: 'Moderate Risk',
                    count: sinbad2to3.length,
                    percent: pct2to3,
                    color: 'bg-amber-400',
                    badgeColor: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400 border-amber-200 dark:border-amber-800'
                  },
                  {
                    score: 'Score 4 - 5',
                    label: 'Urgent Triage',
                    count: sinbad4to5.length,
                    percent: pct4to5,
                    color: 'bg-[#f43f5e]',
                    badgeColor: 'bg-[#fff1f2] text-[#f43f5e] dark:bg-rose-950/60 dark:text-rose-400 border-[#f43f5e]/30 dark:border-rose-800'
                  },
                  {
                    score: 'Score 6',
                    label: 'Critical / Multi-Domain',
                    count: sinbad6.length,
                    percent: pct6,
                    color: 'bg-red-700',
                    badgeColor: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300 border-red-200 dark:border-red-800'
                  }
                ].map((item, idx) => (
                  <div key={idx} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold font-serif-luxury text-slate-900 dark:text-slate-100">{item.score}</span>
                        <span className={`text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full border ${item.badgeColor}`}>
                          {item.label}
                        </span>
                      </div>
                      <span className="text-slate-600 dark:text-slate-300 font-mono font-bold">
                        {item.count} ({item.percent}%)
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${item.count > 0 ? Math.max(item.percent, 4) : 0}%` }}
                        className={`h-full ${item.color} rounded-full transition-all duration-500`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 spotlight-card glass-panel-luxury p-5.5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-sm flex flex-col justify-between gap-4">
              <div>
                <h3 className="text-base font-serif-luxury font-semibold text-slate-900 dark:text-white">
                  Etiology & Recorded Vascular/Neuropathy Factors
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <div className="p-4 bg-white/70 dark:bg-[#0e120f]/60 rounded-2xl border border-slate-200/70 dark:border-white/5 flex flex-col justify-between shadow-xs">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-mono uppercase font-bold text-slate-500 dark:text-slate-400">Pure Neuropathic</span>
                    <span className="w-2.5 h-2.5 rounded-full bg-[#aceba7]" />
                  </div>
                  <div className="text-2xl font-bold font-serif-luxury text-slate-900 dark:text-white">
                    {pureNeuropathic.length} ({pctNeuropathic}%)
                  </div>
                </div>

                <div className="p-4 bg-white/70 dark:bg-[#0e120f]/60 rounded-2xl border border-slate-200/70 dark:border-white/5 flex flex-col justify-between shadow-xs">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-mono uppercase font-bold text-slate-500 dark:text-slate-400">Neuro-Ischemic</span>
                    <span className="w-2.5 h-2.5 rounded-full bg-[#f43f5e]" />
                  </div>
                  <div className="text-2xl font-bold font-serif-luxury text-rose-600 dark:text-rose-400">
                    {neuroIschemic.length} ({pctNeuroIschemic}%)
                  </div>
                </div>

                <div className="p-4 bg-white/70 dark:bg-[#0e120f]/60 rounded-2xl border border-slate-200/70 dark:border-white/5 flex flex-col justify-between shadow-xs">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-mono uppercase font-bold text-slate-500 dark:text-slate-400">Pure Ischemic</span>
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  </div>
                  <div className="text-2xl font-bold font-serif-luxury text-amber-600 dark:text-amber-400">
                    {pureIschemic.length} ({pctIschemic}%)
                  </div>
                </div>

                <div className="p-4 bg-white/70 dark:bg-[#0e120f]/60 rounded-2xl border border-slate-200/70 dark:border-white/5 flex flex-col justify-between shadow-xs">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-mono uppercase font-bold text-slate-500 dark:text-slate-400">No Deficit Recorded</span>
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                  </div>
                  <div className="text-2xl font-bold font-serif-luxury text-slate-700 dark:text-slate-300">
                    {neitherOrUnrecorded.length} ({pctOther}%)
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
