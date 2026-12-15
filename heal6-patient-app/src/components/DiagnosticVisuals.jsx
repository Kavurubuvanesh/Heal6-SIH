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
    <div className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm text-center flex flex-col items-center justify-center hover:shadow-md transition-shadow">
      <div className="relative w-20 h-20 flex items-center justify-center mb-2">
        <svg className="absolute inset-0 w-full h-full transform -rotate-90">
          <circle cx="40" cy="40" r="34" stroke="#f3f4f6" strokeWidth="7" fill="none" />
          <circle
            cx="40" cy="40" r="34"
            stroke={color} strokeWidth="7" fill="none"
            strokeDasharray={GAUGE_CIRCUMFERENCE}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            className="transition-all duration-1000 ease-out"
          />
        </svg>
        <span className="text-base font-extrabold text-gray-800 absolute tracking-tight">{safeValue.toFixed(1)}%</span>
      </div>
      <h4 className="text-[11px] font-extrabold text-gray-900 uppercase tracking-wide">{label}</h4>
      {subtitle && (
        <span className="text-[11px] text-slate-600 font-mono mt-0.5">{subtitle}</span>
      )}
    </div>
  )
}

export default function DiagnosticVisuals({ data, onOpenToolkit }) {
  const isIntact = Number(data?.currentArea ?? 0) <= 0.0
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
          {isIntact
            ? 'Computer vision verified intact skin with no open ulcerative breach. Continue daily visual inspection and preventive foot care.'
            : 'The image on the right shows our AI segmentation map overlaid on your original scan, highlighting active tissue boundaries.'}
        </p>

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
              {isIntact ? 'Intact Epithelium Verified' : 'AI Label Overlap'}
            </div>
            <div className="relative w-full aspect-square bg-slate-950 rounded-lg flex items-center justify-center border-2 border-heal6-coral overflow-hidden shadow-inner">
              <img
                src={data.originalImage || fallbackImg}
                className="absolute inset-0 w-full h-full object-contain"
                alt="Scan Base"
              />

              {!isIntact && data.aiMaskImage && (
                <img
                  src={data.aiMaskImage}
                  className="absolute inset-0 w-full h-full object-contain mix-blend-screen opacity-90 transition-opacity duration-300"
                  alt="AI Infection Heatmap"
                  onError={(e) => {
                    e.target.style.display = 'none'
                  }}
                />
              )}

              <div className="absolute inset-0 border-2 border-heal6-coral rounded-lg z-10 pointer-events-none"></div>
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

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 mb-4">
          <CircularGauge
            value={isIntact ? data.ulcerationRisk : (Number(data.ulcerProbabilityPercent || 0) > 0 ? data.ulcerProbabilityPercent : data.ulcerationRisk)}
            color="#f43f5e"
            label={isIntact ? 'Ulcer / Infection Signal' : 'Ulcer Detection Signal'}
            subtitle={Number(data.ulcerationRisk || 0) >= 60 ? 'High Biofilm / Confirm Clinically' : 'Confirm Clinically'}
          />
          <CircularGauge value={isIntact ? 0.0 : data.infectionSpread} color="#eab308" label="Slough Tissue" subtitle="Visual Estimate" />
          <CircularGauge value={isIntact ? 0.0 : data.tissueDamage} color="#f43f5e" label="Necrotic Tissue" subtitle="Visual Estimate" />
          <CircularGauge
            value={isIntact ? 100.0 : data.granulationTissue}
            color="#10b981"
            label={isIntact ? 'Intact Skin' : 'Granulation Tissue'}
            subtitle={isIntact ? 'No Breach Flagged' : 'Visual Estimate'}
          />
        </div>

        {!isIntact && data?.areaIsUncalibrated && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            <strong>Uncalibrated Area Estimate:</strong> No 25mm ArUco calibration marker was detected in this photo. Surface area ({Number(data.currentArea || 0).toFixed(2)} cm²) is an approximate estimate and must be confirmed by physical measurement.
          </div>
        )}

        <div className="bg-gray-50 rounded-lg p-4 text-sm border-l-4 border-heal6-teal">
          <p className="font-bold text-gray-800 mb-1 flex items-center gap-2">
            <Translate weight="fill" className="text-heal6-teal text-lg" /> What does this mean for you?
          </p>
          <p className="text-gray-600 leading-relaxed">
            {isIntact ? (
              <>
                Preliminary visual screening did not detect an open ulcerative skin breach (<span className="font-semibold text-emerald-600">0.00 cm²</span>; baseline visual signal <span className="font-semibold text-emerald-600">{Number(data.ulcerationRisk ?? 0).toFixed(1)}%</span>). This is a screening aid only — not a medical diagnosis — and has been logged for clinician review.
              </>
            ) : (
              <>
                Preliminary visual screening flagged an active ulcer signal of <span className="font-semibold text-heal6-coral">{Number((Number(data.ulcerProbabilityPercent || 0) > 0 ? data.ulcerProbabilityPercent : data.ulcerationRisk) || 0).toFixed(1)}%</span> (visual bacterial/biofilm signal: <span className="font-semibold text-slate-800">{Number(data.ulcerationRisk || 0).toFixed(1)}%</span> — clinical exam is required to confirm bacterial infection). Estimated granulation tissue is <span className="font-semibold text-emerald-600">{Number(data.granulationTissue || 0).toFixed(1)}%</span> and necrotic tissue is <span className="font-semibold text-heal6-coral">{Number(data.tissueDamage || 0).toFixed(1)}%</span>. This report has been logged for physician review.
              </>
            )}
          </p>
        </div>
      </section>

      {/* 3. Estimated Healing Timeline */}
      <section className="bg-heal6-light rounded-xl p-5 border border-heal6-teal/30">
        <div className="flex items-center gap-3 mb-3">
          <div className="bg-heal6-teal text-white p-2 rounded-lg">
            <HourglassHigh weight="regular" className="text-xl" />
          </div>
          <div>
            <h3 className="font-bold text-heal6-dark text-sm">Estimated Healing Timeline</h3>
            <p className="text-xs text-gray-600">Based on AI area mapping & IWGDF protocols</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-heal6-teal/20 pt-4">
          <div className="text-center bg-white/70 rounded-lg p-2.5 border border-heal6-teal/15">
            <p className="text-[11px] text-gray-500">Current Assessment</p>
            <p className="font-bold text-gray-900 text-sm truncate">{data.currentPhase}</p>
          </div>
          <div className="text-center bg-white/70 rounded-lg p-2.5 border border-heal6-teal/15">
            <p className="text-[11px] text-gray-500">Estimated Duration</p>
            <p className="font-bold text-heal6-dark text-sm sm:text-base">{data.healingEstimate}</p>
          </div>
          <div className="text-center bg-white/70 rounded-lg p-2.5 border border-heal6-teal/15">
            <p className="text-[11px] text-gray-500">Next Review</p>
            <p className="font-bold text-gray-900 text-sm">{data.followUpDate || defaultFollowUpCadence}</p>
          </div>
        </div>
      </section>

      {/* 4. Guiding Toolkit Section */}
      <section className="bg-white border border-gray-200 rounded-xl p-5 flex flex-col sm:flex-row items-center justify-between shadow-sm relative overflow-hidden group hover:border-heal6-teal transition-colors gap-4">
        <div className="relative z-10 flex gap-4 items-center w-full">
          <div className="w-12 h-12 shrink-0 bg-heal6-light rounded-lg flex items-center justify-center text-heal6-teal border border-heal6-teal/20">
            <FilePdf weight="fill" className="text-2xl" />
          </div>
          <div>
            <h3 className="font-bold text-gray-900 text-sm">
              Guiding Toolkit: <span className="text-heal6-teal">{data.currentPhase} Protocol</span>
            </h3>
            <p className="text-xs text-gray-500 mt-1 leading-snug">
              {isIntact
                ? 'Includes daily preventive foot checks, safe washing, and footwear protection tips.'
                : 'Includes clinician-aligned hygiene reminders, offloading tips, and red-flag warning signs.'}
            </p>
          </div>
        </div>

        <button
          onClick={onOpenToolkit}
          className="relative z-10 w-full sm:w-auto shrink-0 px-5 py-2.5 bg-white border-2 border-heal6-teal text-heal6-teal rounded-lg font-bold shadow-sm hover:bg-heal6-teal hover:text-white transition-all flex items-center justify-center gap-2 text-xs cursor-pointer"
        >
          <DownloadSimple weight="bold" className="text-lg" /> Download Guide
        </button>
      </section>
    </div>
  )
}