import React from 'react'
import {
  Scan,
  ChartDonut,
  Translate,
  HourglassHigh,
  FilePdf,
  DownloadSimple
} from '@phosphor-icons/react'

const GAUGE_RADIUS = 34
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS

const FALLBACK_IMG_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='400' viewBox='0 0 400 400'%3E%3Crect width='400' height='400' fill='%23f1f5f9'/%3E%3Ctext x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' fill='%2394a3b8' font-family='sans-serif' font-size='16'%3EImage Unavailable%3C/text%3E%3C/svg%3E"

function CircularGauge({ value, color, label, subtitle }) {
  const safeValue = Math.min(Math.max(Number(value) || 0, 0), 100)
  const strokeDashoffset = GAUGE_CIRCUMFERENCE - (safeValue / 100) * GAUGE_CIRCUMFERENCE

  return (
    <div className="spotlight-card fluid-clinical-surface rounded-[20px] p-4 text-center flex flex-col items-center justify-center hover:-translate-y-[1px] hover:shadow-[0_16px_34px_-16px_rgba(18,70,78,0.22)] transition-all">
      <div className="relative w-20 h-20 flex items-center justify-center mb-2 z-10">
        <svg className="absolute inset-0 w-full h-full transform -rotate-90">
          <circle cx="40" cy="40" r="34" stroke="#edf2f7" strokeWidth="7" fill="none" />
          <circle
            cx="40" cy="40" r="34"
            stroke={color} strokeWidth="7" fill="none"
            strokeDasharray={GAUGE_CIRCUMFERENCE}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            className="transition-all duration-1000 ease-out"
          />
        </svg>
        <span className="text-base font-extrabold text-slate-900 absolute tracking-tight fluid-metric">{safeValue.toFixed(1)}%</span>
      </div>
      <h4 className="text-[11px] font-extrabold text-[#0f3d44] uppercase tracking-wide relative z-10">{label}</h4>
      {subtitle && (
        <span className="text-[11px] text-slate-500 font-mono mt-0.5 relative z-10">{subtitle}</span>
      )}
    </div>
  )
}

export default function DiagnosticVisuals({ data, onOpenToolkit }) {
  const isQueuedOffline = Boolean(data?.queuedWithoutEdgeAi)
  const doctorCleared = Boolean(data?.doctorClearedUlcer)
  const doctorConfirmedOverride = Boolean(data?.doctorConfirmedUlcerOverride)
  const isIntact = !isQueuedOffline && (doctorCleared || (!doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0))
  const hasClinicalInfection = Boolean(data?.clinicalInfectionReported)
  const hasRealCalipers = !isIntact && Number(data?.majorAxisCm || 0) > 0 && Number(data?.minorAxisCm || 0) > 0
  const filteredWarnings = (Array.isArray(data?.modelWarnings) ? data.modelWarnings : []).filter(
    (w) => !(data?.areaIsUncalibrated && /aruco|uncalibrated/i.test(String(w)))
  )
  const fallbackImg = FALLBACK_IMG_SVG
  const sinbadScore = Number(data?.sinbadScore ?? 0)
  const phaseUpper = String(data?.currentPhase || '').toUpperCase()
  const defaultFollowUpCadence =
    sinbadScore >= 4 || phaseUpper.includes('CRITICAL') || phaseUpper.includes('EMERGENCY') || phaseUpper.includes('SURGICAL')
      ? 'Within 24 Hours (Urgent)'
      : sinbadScore >= 3 || phaseUpper.includes('URGENT') || phaseUpper.includes('HIGH')
        ? 'Within 48–72 Hours'
        : sinbadScore >= 2 || phaseUpper.includes('MODERATE')
          ? 'Within 7 Days'
          : 'Routine Check (2–4 Wks)'

  return (
    <div className="space-y-8">
      {/* 1. AI Visual Overlap Analysis */}
      <section>
        <div className="flex items-center border-b-2 border-heal6-light pb-2 mb-4">
          <Scan weight="fill" className="text-heal6-teal text-xl mr-2" />
          <h2 className="text-base font-bold text-heal6-dark">AI Visual Overlap Analysis</h2>
        </div>

        <p className="text-sm text-gray-600 mb-4 leading-relaxed">
          <strong>Patient Guidance:</strong>{' '}
          {isQueuedOffline
            ? 'Your foot photograph and intake answers have been saved on this device. Full AI ulcer analysis did not run offline and will execute automatically as soon as internet reconnects.'
            : doctorCleared
              ? 'Your attending physician reviewed this screening and ruled out an active ulcer. Follow your physician’s preventive care guidance below.'
              : doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0
                ? 'Your attending physician overrode the preliminary AI screening and confirmed active clinical foot involvement. Follow the verified care plan and scheduled follow-up below.'
                : isIntact
                  ? hasClinicalInfection
                    ? 'No open skin ulcer was detected by image screening, but you reported possible signs of infection (redness, swelling, warmth, or drainage). Seek an in-person clinical foot exam promptly.'
                    : 'Computer vision verified intact skin with no open ulcerative breach. Continue daily visual inspection and preventive foot care.'
                  : 'The image on the right shows our AI segmentation map overlaid on your original scan, highlighting active tissue boundaries.'}
        </p>

        {Boolean(data?.doctorOverrideSummary) && (
          <div className={`mb-4 px-3.5 py-2.5 rounded-lg border text-xs leading-relaxed ${doctorCleared ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
            <strong>Physician Override Update:</strong> {data.doctorOverrideSummary}
          </div>
        )}

        {!isQueuedOffline && hasClinicalInfection && isIntact && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950 leading-relaxed">
            <strong>Reported Signs of Infection:</strong> Even without a visible open ulcer in this photo, redness, warmth, swelling, pain, or drainage can indicate a skin infection (such as cellulitis). Contact your doctor promptly for an in-person examination.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-center text-gray-500 uppercase">Original Scan</div>
            <div className="relative w-full aspect-square bg-slate-950 rounded-lg flex items-center justify-center border-2 border-gray-200 overflow-hidden shadow-inner">
              <img
                src={data.originalImage || fallbackImg}
                className="w-full h-full object-contain"
                alt="Original Patient Foot Scan"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-center text-heal6-coral uppercase">
              {isQueuedOffline
                ? 'Queued Offline — AI Analysis Pending'
                : doctorCleared
                  ? 'Physician Cleared — No Active Ulcer'
                  : doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0
                    ? 'Physician Confirmed Involvement'
                    : isIntact
                      ? (hasClinicalInfection ? 'No Open Breach — Infection Flagged' : 'Intact Epithelium Verified')
                      : 'AI Label Overlap'}
            </div>
            <div className={`relative w-full aspect-square bg-slate-950 rounded-lg flex items-center justify-center border-2 overflow-hidden shadow-inner ${isQueuedOffline ? 'border-amber-400' : 'border-heal6-coral'}`}>
              <img
                src={data.originalImage || fallbackImg}
                className="absolute inset-0 w-full h-full object-contain"
                alt="Scan Base"
              />

              {!isQueuedOffline && !isIntact && data.aiMaskImage && (
                <img
                  src={data.aiMaskImage}
                  className="absolute inset-0 w-full h-full object-contain mix-blend-screen opacity-90 transition-opacity duration-300"
                  alt="AI Infection Heatmap"
                  onError={(e) => {
                    e.target.style.display = 'none'
                  }}
                />
              )}

              {isQueuedOffline && (
                <div className="relative z-10 m-4 px-3.5 py-2.5 rounded-xl bg-amber-950/85 border border-amber-400/60 text-amber-100 text-center backdrop-blur-sm">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">Saved Offline · No AI Run</div>
                  <div className="text-xs mt-1">Will analyze automatically on reconnect.</div>
                </div>
              )}

              <div className={`absolute inset-0 border-2 rounded-lg z-10 pointer-events-none ${isQueuedOffline ? 'border-amber-400' : 'border-heal6-coral'}`}></div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. AI Diagnostics Telemetry Gauges */}
      <section>
        <div className="flex items-center border-b-2 border-heal6-light pb-2 mb-4">
          <ChartDonut weight="fill" className="text-heal6-teal text-xl mr-2" />
          <h2 className="text-base font-bold text-heal6-dark">Visual Wound Screening Summary</h2>
        </div>

        {isQueuedOffline ? (
          <div className="mb-4 p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-1.5">
            <div className="font-extrabold uppercase tracking-wider text-amber-900">AI Image Screening Pending Internet Connection</div>
            <p className="leading-relaxed">
              No wound area or tissue percentage has been measured yet because on-device AI models are unavailable offline. Your SINBAD checklist flags are preserved and this photo is queued for automatic cloud analysis upon reconnection.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 mb-4">
            <CircularGauge
              value={isIntact ? (data.biofilmSignalPercent ?? data.ulcerationRisk) : (Number(data.ulcerProbabilityPercent || 0) > 0 ? data.ulcerProbabilityPercent : data.ulcerationRisk)}
              color="#f43f5e"
              label={isIntact ? (hasClinicalInfection ? 'Visual Biofilm Signal' : 'Ulcer / Infection Signal') : 'Ulcer Detection Signal'}
              subtitle={isIntact && hasClinicalInfection ? 'Clinical Infection Reported — Seek Exam' : (Number(data.ulcerationRisk || 0) >= 60 ? 'High Biofilm / Confirm Clinically' : 'Confirm Clinically')}
            />
            <CircularGauge value={isIntact ? 0.0 : data.infectionSpread} color="#eab308" label="Slough Tissue" subtitle="Visual Estimate" />
            <CircularGauge value={isIntact ? 0.0 : data.tissueDamage} color="#f43f5e" label="Necrotic Tissue" subtitle="Visual Estimate" />
            <CircularGauge
              value={isIntact ? 100.0 : (doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0 ? 0.0 : data.granulationTissue)}
              color={doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0 ? '#f59e0b' : '#10b981'}
              label={isIntact ? 'Intact Skin' : (doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0 ? 'Bedside Exam Needed' : 'Granulation Tissue')}
              subtitle={isIntact ? (hasClinicalInfection ? 'Reported Symptoms Active' : 'No Breach Flagged') : (doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0 ? 'Physician Confirmed' : 'Visual Estimate')}
            />
          </div>
        )}

        {!isQueuedOffline && hasRealCalipers && (
          <div className="mb-3 px-3.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800">
            <strong>Measured Dimensions:</strong> {Number(data.majorAxisCm).toFixed(1)} cm &times; {Number(data.minorAxisCm).toFixed(1)} cm ({data?.areaIsUncalibrated ? 'uncalibrated estimate' : 'ArUco calibrated'}).
          </div>
        )}

        {!isQueuedOffline && !isIntact && Number(data?.currentArea || 0) > 0 && data?.areaIsUncalibrated && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            <strong>Uncalibrated Area Estimate:</strong> No 25mm ArUco calibration marker was detected in this photo. Surface area ({Number(data.currentArea || 0).toFixed(2)} cm²) is an approximate estimate and must be confirmed by physical measurement.
          </div>
        )}

        {!isQueuedOffline && data?.depthVisualAlert && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            <strong>Depth Assessment Notice:</strong> 2D visual shading suggests a potentially deeper lesion. A clinician bedside examination is required to evaluate true depth.
          </div>
        )}

        {!isQueuedOffline && filteredWarnings.length > 0 && (
          <div className="mb-4 space-y-1.5">
            {filteredWarnings.map((warning, idx) => (
              <div key={idx} className="px-3.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                {String(warning)}
              </div>
            ))}
          </div>
        )}

        <div className="bg-gray-50 rounded-lg p-4 text-sm border-l-4 border-heal6-teal">
          <p className="font-bold text-gray-800 mb-1 flex items-center gap-2">
            <Translate weight="fill" className="text-heal6-teal text-lg" /> What does this mean for you?
          </p>
          <p className="text-gray-600 leading-relaxed">
            {isQueuedOffline ? (
              <>
                Your foot scan and clinical symptom flags have been safely queued on this device (<span className="font-semibold text-amber-700">AI analysis pending internet reconnection</span>). If you notice fever, spreading redness, warmth, pus, or sudden worsening pain, seek immediate in-person medical care without waiting for sync.
              </>
            ) : doctorCleared ? (
              <>
                Your attending physician reviewed this photo and <span className="font-semibold text-emerald-700">ruled out an active diabetic foot ulcer</span>. Continue daily foot checks, protective footwear, and contact your clinic if new sores, swelling, or redness appear.
              </>
            ) : doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0 ? (
              <>
                Although the preliminary photo screen did not highlight a clear surface margin, your attending physician <span className="font-semibold text-rose-700">confirmed active clinical involvement</span>. Follow your doctor&apos;s care plan, dressing orders, and scheduled in-person visit.
              </>
            ) : isIntact ? (
              hasClinicalInfection ? (
                <>
                  No open ulcer breach was measured in this photo (<span className="font-semibold text-slate-800">0.00 cm²</span>), <strong>however you reported active signs of infection</strong>. Visual screening alone cannot rule out cellulitis or deeper infection — arrange a prompt in-person exam.
                </>
              ) : (
                <>
                  Preliminary visual screening did not detect an open ulcerative skin breach (<span className="font-semibold text-emerald-600">0.00 cm²</span>; baseline visual signal <span className="font-semibold text-emerald-600">{Number(data.ulcerationRisk ?? 0).toFixed(1)}%</span>). This is a screening aid only — not a medical diagnosis — and has been logged for clinician review.
                </>
              )
            ) : (
              <>
                Preliminary visual screening flagged an active ulcer signal of <span className="font-semibold text-heal6-coral">{Number((Number(data.ulcerProbabilityPercent || 0) > 0 ? data.ulcerProbabilityPercent : data.ulcerationRisk) || 0).toFixed(1)}%</span> (visual bacterial/biofilm signal: <span className="font-semibold text-slate-800">{Number(data.ulcerationRisk || 0).toFixed(1)}%</span> — clinical exam is required to confirm bacterial infection). Estimated granulation tissue is <span className="font-semibold text-emerald-600">{Number(data.granulationTissue || 0).toFixed(1)}%</span> and necrotic tissue is <span className="font-semibold text-heal6-coral">{Number(data.tissueDamage || 0).toFixed(1)}%</span>. This report has been logged for physician review.
              </>
            )}
          </p>
        </div>
      </section>

      {/* 3. Estimated Healing Timeline */}
      <section className="spotlight-card bg-gradient-to-br from-[#edf7f6]/95 via-[#f4faf9]/90 to-white rounded-[24px] p-5 border border-[#12464e]/14 shadow-[0_12px_30px_-16px_rgba(18,70,78,0.16)]">
        <div className="flex items-center gap-3 mb-3 relative z-10">
          <div className="bg-gradient-to-br from-[#16555f] to-[#0f3d44] text-[#aceba7] p-2.5 rounded-xl shadow-[0_6px_16px_-6px_rgba(15,61,68,0.45)]">
            <HourglassHigh weight="bold" className="text-xl" />
          </div>
          <div>
            <h3 className="font-extrabold text-[#0f3d44] text-sm">Estimated Healing Timeline</h3>
            <p className="text-xs text-slate-500">Based on AI area mapping &amp; IWGDF protocols</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-[#12464e]/10 pt-4 relative z-10">
          <div className="text-center bg-white/90 rounded-2xl p-3 border border-[#12464e]/10 shadow-2xs">
            <p className="text-[11px] text-slate-500 font-semibold">Current Assessment</p>
            <p className="font-extrabold text-slate-900 text-sm truncate mt-0.5">{data.currentPhase}</p>
          </div>
          <div className="text-center bg-white/90 rounded-2xl p-3 border border-[#12464e]/10 shadow-2xs">
            <p className="text-[11px] text-slate-500 font-semibold">Estimated Duration</p>
            <p className="font-extrabold text-[#12464e] text-sm sm:text-base fluid-metric mt-0.5">{data.healingEstimate}</p>
          </div>
          <div className="text-center bg-white/90 rounded-2xl p-3 border border-[#12464e]/10 shadow-2xs">
            <p className="text-[11px] text-slate-500 font-semibold">Next Review</p>
            <p className="font-extrabold text-slate-900 text-sm fluid-metric mt-0.5">{data.followUpDate || defaultFollowUpCadence}</p>
          </div>
        </div>
      </section>

      {/* 4. Guiding Toolkit Section */}
      <section className="spotlight-card bg-white border border-[#12464e]/12 rounded-[24px] p-5 flex flex-col sm:flex-row items-center justify-between shadow-[0_10px_28px_-14px_rgba(12,46,58,0.12)] group hover:border-[#12464e]/35 transition-all gap-4">
        <div className="relative z-10 flex gap-4 items-center w-full">
          <div className="w-12 h-12 shrink-0 bg-[#edf7f6] rounded-2xl flex items-center justify-center text-[#12464e] border border-[#12464e]/15">
            <FilePdf weight="fill" className="text-2xl" />
          </div>
          <div>
            <h3 className="font-extrabold text-slate-900 text-sm">
              Guiding Toolkit: <span className="text-[#12464e]">{data.currentPhase} Protocol</span>
            </h3>
            <p className="text-xs text-slate-500 mt-1 leading-snug">
              {isIntact
                ? 'Includes daily preventive foot checks, safe washing, and footwear protection tips.'
                : 'Includes clinician-aligned hygiene reminders, offloading tips, and red-flag warning signs.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenToolkit}
          className="relative z-10 w-full sm:w-auto shrink-0 px-5 py-2.5 bg-[#12464e] hover:bg-[#0e373e] text-white rounded-full font-bold shadow-[0_10px_22px_-8px_rgba(18,70,78,0.48),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] flex items-center justify-center gap-2 text-xs cursor-pointer"
        >
          <DownloadSimple weight="bold" className="text-base text-[#aceba7]" /> Download Guide
        </button>
      </section>
    </div>
  )
}