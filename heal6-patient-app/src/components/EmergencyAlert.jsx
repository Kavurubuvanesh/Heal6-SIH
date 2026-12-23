import React from 'react'
import {
  WarningCircle, CalendarPlus, Stethoscope, CheckCircle, Hospital,
  Circle, ShieldCheck, Check, Pill, FirstAid, CalendarCheck, CaretRight
} from '@phosphor-icons/react'
import { MetricBadge } from './fluid'

export default function EmergencyAlert({ onOpenSchedule, onOpenRx, onOpenCare, onOpenAppt, data, recommendation, hasActiveConsult = false }) {
  // Explicitly require physician verification flag (never treat offline Edge queue as verified!)
  const isVerified = Boolean(data?.verifiedByDoctor)
  const isPending = !isVerified
  const isOfflineOnly = Boolean(data?.isOfflineEdge)
  const isQueuedOffline = Boolean(data?.queuedWithoutEdgeAi)

  return (
    <div className="space-y-6">
      {/* 1. DYNAMIC: Risk Alert Badge */}
      <div
        className="spotlight-card bg-white border-2 rounded-[24px] p-5 text-center relative group transition-all duration-300"
        style={{ borderColor: data?.triageColor, boxShadow: `0 18px 40px -18px ${data?.triageColor}45` }}
      >
        <div
          className="relative z-10 inline-flex items-center justify-center w-12 h-12 rounded-full mb-3 animate-pulse-ring"
          style={{ backgroundColor: `${data?.triageColor}1c`, color: data?.triageColor }}
        >
          <WarningCircle weight="fill" className="text-2xl" />
        </div>

        <h2 className="relative z-10 text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-1">Emergency Level</h2>
        <div className="relative z-10 text-2xl sm:text-[26px] font-extrabold tracking-tight" style={{ color: data?.triageColor }}>
          {data?.triageLabel || 'ANALYZING...'}
        </div>
        <div className="relative z-10 mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-800 text-xs font-mono font-bold fluid-metric">
          <span>SINBAD Score: {Number(data?.sinbadScore ?? 0)} / 6</span>
        </div>
        <p className="relative z-10 text-xs text-slate-600 mt-2.5 mb-4 leading-relaxed">{recommendation}</p>

        <button
          type="button"
          onClick={onOpenSchedule}
          disabled={isOfflineOnly}
          title={isOfflineOnly ? 'Appointment booking requires an internet connection after cloud sync.' : 'Request a clinic consultation'}
          className="w-full relative z-10 py-2.5 text-white rounded-full font-bold shadow-[0_10px_22px_-8px_rgba(12,38,48,0.35)] fluid-pressable hover:-translate-y-[1px] flex items-center justify-center gap-2 text-xs hover:opacity-95 disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer"
          style={{ backgroundColor: data?.triageColor }}
        >
          <CalendarPlus weight="bold" className="text-base" />
          <span>{isOfflineOnly ? 'Sync Online to Book Consult' : 'Request Clinic Consultation'}</span>
        </button>
      </div>

      {/* 2. DYNAMIC: Doctor's Direct Feedback Section */}
      <div className="spotlight-card bg-white border border-[#12464e]/12 rounded-[24px] shadow-[0_14px_34px_-16px_rgba(12,46,58,0.14)] overflow-hidden flex flex-col">
        {/* Status Header & Progress Tracker */}
        <div className="bg-gradient-to-b from-[#edf7f6]/90 to-[#f8fcfb] border-b border-[#12464e]/[0.09] px-5 py-4 relative z-10">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Stethoscope weight="fill" className="text-[#12464e] text-xl" />
              <h2 className="font-extrabold text-[#0f3d44] text-sm">Physician Review Status</h2>
            </div>
            <MetricBadge tone={isPending ? 'moderate' : 'low'} dot pulse={isPending}>
              {data?.verificationStatus}
            </MetricBadge>
          </div>

          {/* Dynamic Progress Timeline */}
          <div className="flex items-center text-[11px] font-semibold text-slate-400">
            <span className={`flex items-center ${isQueuedOffline ? 'text-amber-600' : 'text-[#12464e]'}`}>
              {isQueuedOffline ? <Circle weight="bold" className="mr-1" /> : <CheckCircle weight="fill" className="mr-1" />}
              {isQueuedOffline ? 'Queued Offline' : 'AI Scanned'}
            </span>
            <div className="flex-1 border-t border-slate-300 mx-2 border-dashed" />
            <span className={`flex items-center ${!isPending ? 'text-[#12464e]' : 'text-slate-400'}`}>
              {isPending ? <Circle weight="bold" className="mr-1" /> : <CheckCircle weight="fill" className="mr-1" />} Doctor Reviewed
            </span>
            <div className="flex-1 border-t border-slate-300 mx-2 border-dashed" />
            <span className={`flex items-center ${hasActiveConsult ? 'text-[#12464e]' : 'text-slate-400'}`}>
              {hasActiveConsult ? <CheckCircle weight="fill" className="mr-1" /> : <Circle weight="bold" className="mr-1" />}
              {hasActiveConsult ? 'Consult Booked' : 'Pending Consult'}
            </span>
          </div>
        </div>

        <div className="p-5 flex-grow space-y-5 relative z-10">
          {/* AI Verification Status */}
          <div className="bg-[#edf7f6]/85 border border-[#12464e]/15 p-3.5 rounded-2xl flex items-start gap-3">
            <ShieldCheck weight="fill" className="text-[#12464e] text-xl mt-0.5 shrink-0" />
            <div>
              <h3 className="text-[11px] font-extrabold text-[#0f3d44] uppercase tracking-wider">
                {isPending ? 'Preliminary AI Screening — Awaiting Physician Review' : 'Attending Physician Verified'}
              </h3>
              <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                {isPending
                  ? `This ${data?.triageLabel || 'preliminary'} screening report has been routed to the clinic review queue. A licensed physician must review and confirm these findings.`
                  : `${data?.reviewingPhysician || 'Your attending physician'} has reviewed your screening and signed off on the clinical assessment and care directives below.`}
              </p>
            </div>
          </div>

          {/* Clinical Notes / Preliminary Summary */}
          <div>
            <h3 className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider mb-2">
              {isPending ? 'Preliminary AI Screening Note (Unverified)' : "Physician's Clinical Notes"}
            </h3>
            <p className="text-xs text-slate-700 bg-[#f8fcfb] p-3.5 rounded-2xl border-l-4 italic leading-relaxed" style={{ borderColor: data?.triageColor }}>
              {data?.doctorFeedback
                ? <>&ldquo;{data.doctorFeedback}&rdquo;</>
                : 'No additional written notes recorded by physician.'}
            </p>
          </div>

          {/* Physician Precautions if verified */}
          {Array.isArray(data?.precautions) && data.precautions.length > 0 && (
            <div className="bg-amber-50/90 border border-amber-200/90 p-3.5 rounded-2xl">
              <h3 className="text-[11px] font-extrabold text-amber-900 uppercase tracking-wider mb-1.5">Physician Precautions</h3>
              <ul className="list-disc list-inside text-xs text-amber-900 space-y-1">
                {data.precautions.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Action Required Timeline */}
          <div>
            <h3 className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider mb-2">Recommended Next Step</h3>
            <div className="flex items-center gap-3 p-3.5 rounded-2xl border" style={{ backgroundColor: `${data?.triageColor}10`, borderColor: `${data?.triageColor}30` }}>
              <Hospital weight="fill" className="text-xl shrink-0" style={{ color: data?.triageColor }} />
              <div>
                <p className="text-sm font-bold text-slate-900">
                  {isPending ? 'Preliminary Triage Guidance' : 'Physician Clinical Directive'}
                </p>
                <p className="text-xs font-semibold" style={{ color: data?.triageColor }}>{data?.actionDeadline}</p>
              </div>
            </div>
          </div>

          {/* Care Directives & Resources Menu */}
          <div className={`border p-4 rounded-2xl relative ${isPending ? 'border-amber-200/90 bg-amber-50/60' : 'border-[#12464e]/15 bg-[#edf7f6]/60'}`}>
            <div className="flex items-center justify-between mb-3 gap-2">
              <h3 className={`text-[11px] font-extrabold uppercase tracking-wider ${isPending ? 'text-amber-900' : 'text-[#0f3d44]'}`}>
                {isPending ? 'Care & Follow-Up Resources' : 'Physician Directives Ready'}
              </h3>
              <MetricBadge tone={isPending ? 'moderate' : 'low'} dot pulse={isPending}>
                {isPending ? 'Pending Sign-Off' : (
                  <>
                    <Check weight="bold" className="text-xs" /> Signed by MD
                  </>
                )}
              </MetricBadge>
            </div>
            <p className={`text-xs leading-relaxed mb-3 ${isPending ? 'text-amber-900' : 'text-slate-700'}`}>
              {isPending
                ? 'No prescriptions have been issued yet. Your scan is awaiting attending physician review. You can review home care safety steps or request a clinic visit below.'
                : `${data?.reviewingPhysician || 'Your attending physician'} has issued your reviewed care plan. Review your directives and appointments below.`}
            </p>

            <div className="space-y-2">
              <button
                type="button"
                onClick={onOpenRx}
                className="w-full text-left bg-white border border-[#12464e]/12 hover:border-[#12464e]/40 p-3 rounded-2xl flex items-center justify-between fluid-pressable hover:-translate-y-[1px] hover:shadow-[0_10px_22px_-14px_rgba(18,70,78,0.28)] group cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-[#edf7f6] flex items-center justify-center text-[#12464e] group-hover:bg-[#12464e] group-hover:text-[#aceba7] transition-colors">
                    <Pill weight="fill" className="text-lg" />
                  </div>
                  <div>
                    <span className="text-xs font-extrabold text-slate-900 block">
                      {isPending ? 'Medications & Prescriptions' : 'Prescribed Medications & Dressings'}
                    </span>
                    {isPending && (
                      <span className="text-[11px] text-amber-800 font-semibold">Pending physician review — none issued yet</span>
                    )}
                  </div>
                </div>
                <CaretRight weight="bold" className="text-slate-400 group-hover:text-[#12464e] group-hover:translate-x-0.5 transition-all" />
              </button>

              <button
                type="button"
                onClick={onOpenCare}
                className="w-full text-left bg-white border border-[#12464e]/12 hover:border-[#12464e]/40 p-3 rounded-2xl flex items-center justify-between fluid-pressable hover:-translate-y-[1px] hover:shadow-[0_10px_22px_-14px_rgba(18,70,78,0.28)] group cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-[#edf7f6] flex items-center justify-center text-[#12464e] group-hover:bg-[#12464e] group-hover:text-[#aceba7] transition-colors">
                    <FirstAid weight="fill" className="text-lg" />
                  </div>
                  <span className="text-xs font-extrabold text-slate-900">Home Care &amp; Warning Signs Guide</span>
                </div>
                <CaretRight weight="bold" className="text-slate-400 group-hover:text-[#12464e] group-hover:translate-x-0.5 transition-all" />
              </button>

              <button
                type="button"
                onClick={onOpenAppt}
                className="w-full text-left bg-white border border-[#12464e]/12 hover:border-[#12464e]/40 p-3 rounded-2xl flex items-center justify-between fluid-pressable hover:-translate-y-[1px] hover:shadow-[0_10px_22px_-14px_rgba(18,70,78,0.28)] group cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-[#edf7f6] flex items-center justify-center text-[#12464e] group-hover:bg-[#12464e] group-hover:text-[#aceba7] transition-colors">
                    <CalendarCheck weight="fill" className="text-lg" />
                  </div>
                  <span className="text-xs font-extrabold text-slate-900">Manage Clinic Appointments</span>
                </div>
                <CaretRight weight="bold" className="text-slate-400 group-hover:text-[#12464e] group-hover:translate-x-0.5 transition-all" />
              </button>
            </div>
          </div>
        </div>

        {/* Consultation Request Footer */}
        <div className="p-5 border-t border-[#12464e]/[0.08] bg-[#f8fcfb] relative z-10">
          <div className="flex items-center justify-between mb-3 text-xs">
            <span className="text-slate-500 font-semibold">Review Queue Status:</span>
            <span className={`font-bold flex items-center gap-1.5 ${isPending ? 'text-amber-700' : 'text-emerald-700'}`}>
              <span className={`w-2 h-2 rounded-full ${isPending ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`} />
              {isPending ? 'Awaiting Clinician Review' : 'Reviewed by Physician'}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSchedule}
            disabled={isOfflineOnly}
            title={isOfflineOnly ? 'Appointment booking requires internet connection after cloud sync.' : 'Request a clinic consultation'}
            className="w-full py-3 bg-[#12464e] hover:bg-[#0e373e] text-white rounded-full font-bold text-xs shadow-[0_12px_26px_-10px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <CalendarPlus weight="bold" className="text-base text-[#aceba7]" />
            <span>{isOfflineOnly ? 'Sync Online to Book Consult' : 'Request Clinic Consultation'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
