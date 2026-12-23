import React from 'react'
import { MetricBadge } from './fluid'

export default function PatientHeader({ data }) {
  const sinbad = Number(data?.sinbadScore ?? 0)
  const sinbadTone = sinbad >= 4 ? 'critical' : sinbad >= 2 ? 'moderate' : 'low'

  return (
    <>
      <header className="px-4 sm:px-8 md:px-10 pt-6 sm:pt-9 pb-5 sm:pb-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="w-48 sm:w-64 md:w-72 flex items-center">
          <img
            src="/Heal6_LOGO.jpeg"
            onError={(e) => { e.currentTarget.src = '/logo.jpeg' }}
            alt="Heal6 - Diabetic Foot Risk Analysis"
            className="h-12 sm:h-15 w-auto object-contain mix-blend-multiply"
          />
        </div>

        <div className="text-left sm:text-right flex flex-col items-start sm:items-end justify-center w-full sm:w-auto">
          <h1 className="text-xl sm:text-2xl font-extrabold text-[#0f3d44] tracking-tight">Diabetic Foot Risk Analysis</h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 font-medium">Automated AI Assessment &amp; Physician Review</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <MetricBadge tone="accent" className="px-3 py-1">
              <span>Report Date:</span>
              <span className="font-bold text-[#0f3d44]">{data?.reportDate || new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
            </MetricBadge>
            <MetricBadge tone={sinbadTone} dot className="px-3 py-1 font-mono font-bold">
              <span>SINBAD: {sinbad} / 6</span>
            </MetricBadge>
          </div>
          {data?.isOfflineEdge && (
            <div className="mt-2">
              <MetricBadge tone="moderate" dot pulse>
                Offline Preliminary Screening (Queued for Cloud Sync)
              </MetricBadge>
            </div>
          )}
          <p className="text-xs text-slate-400 font-mono mt-2 fluid-metric">Report ID: {data?.reportId || data?.id || 'H6-DFU-LIVE'}</p>
        </div>
      </header>

      <div className="px-4 sm:px-8 md:px-10 mb-6 sm:mb-8">
        <div className="spotlight-card bg-gradient-to-br from-[#f4faf9]/95 via-white to-[#edf7f6]/75 rounded-2xl p-4 sm:p-5 border border-[#12464e]/10 shadow-[0_8px_24px_-14px_rgba(12,46,58,0.12)] grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6">
          <div className="relative z-10">
            <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wider mb-1">Patient Name</p>
            <p className="font-extrabold text-slate-900">{data.name}</p>
          </div>
          <div className="relative z-10">
            <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wider mb-1">Patient ID</p>
            <p className="font-mono font-bold text-[#0f3d44] fluid-metric">{data.id}</p>
          </div>
          <div className="relative z-10">
            <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wider mb-1">Age / Gender</p>
            <p className="font-semibold text-slate-800 fluid-metric">
              {data?.age ? `${data.age} Y` : 'Age N/A'} / {data?.gender || 'Not recorded'}
            </p>
          </div>
          <div className="relative z-10">
            <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wider mb-1">Diabetes History</p>
            <p className="font-semibold text-slate-800">{data?.diabetesType || 'Not recorded'}</p>
          </div>
        </div>
      </div>
    </>
  )
}
