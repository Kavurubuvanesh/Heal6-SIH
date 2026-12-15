import React from 'react'
import {
  WarningCircle, CalendarPlus, Stethoscope, CheckCircle, Hospital,
  Circle, ShieldCheck, Check, Pill, FirstAid, CalendarCheck, CaretRight
} from '@phosphor-icons/react'

export default function EmergencyAlert({ onOpenSchedule, onOpenRx, onOpenCare, onOpenAppt, data, recommendation, hasActiveConsult = false }) {
  // Explicitly require physician verification flag (never treat offline Edge queue as verified!)
  const isVerified = Boolean(data?.verifiedByDoctor);
  const isPending = !isVerified;
  const isOfflineOnly = Boolean(data?.isOfflineEdge);

  return (
    <div className="space-y-6">

      {/* 1. DYNAMIC: Risk Alert Badge */}
      <div
        className="bg-white border-2 rounded-xl p-5 text-center relative overflow-hidden group transition-colors duration-500"
        style={{ borderColor: data?.triageColor, boxShadow: `0 4px 20px ${data?.triageColor}25` }}
      >
        <div className="absolute top-0 right-0 w-16 h-16 rounded-bl-full transition-transform group-hover:scale-110" style={{ backgroundColor: `${data?.triageColor}15` }}></div>

        <div
          className="inline-flex items-center justify-center w-12 h-12 rounded-full mb-3 animate-pulse-ring"
          style={{ backgroundColor: `${data?.triageColor}20`, color: data?.triageColor }}
        >
          <WarningCircle weight="fill" className="text-2xl" />
        </div>

        <h2 className="text-sm font-bold text-gray-500 uppercase tracking-widest mb-1">Emergency Level</h2>
        <div className="text-2xl sm:text-3xl font-extrabold tracking-tight" style={{ color: data?.triageColor }}>
          {data?.triageLabel || "ANALYZING..."}
        </div>
        <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-800 text-xs font-mono font-bold">
          <span>SINBAD Score: {Number(data?.sinbadScore ?? 0)} / 6</span>
        </div>
        <p className="text-xs text-gray-600 mt-2 mb-4">{recommendation}</p>

        <button
          onClick={onOpenSchedule}
          disabled={isOfflineOnly}
          title={isOfflineOnly ? 'Appointment booking requires an internet connection after cloud sync.' : 'Request a clinic consultation'}
          className="w-full relative z-10 py-2.5 text-white rounded-lg font-bold shadow-md transition-all flex items-center justify-center gap-2 text-sm hover:opacity-90 disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer"
          style={{ backgroundColor: data?.triageColor }}
        >
          <CalendarPlus weight="bold" className="text-lg" />
          <span>{isOfflineOnly ? 'Sync Online to Book Consult' : 'Request Clinic Consultation'}</span>
        </button>
      </div>

      {/* 2. DYNAMIC: Doctor's Direct Feedback Section */}
      <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden flex flex-col h-full">

        {/* Status Header & Progress Tracker */}
        <div className="bg-gray-50 border-b border-gray-200 px-5 py-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Stethoscope weight="fill" className="text-heal6-dark text-xl" />
              <h2 className="font-bold text-gray-900">Physician Review Status</h2>
            </div>
            {/* Dynamic Verification Badge */}
            <span className={`inline-flex items-center text-xs font-bold px-2.5 py-1 rounded-full border ${isPending ? 'bg-yellow-100 text-yellow-700 border-yellow-200' : 'bg-green-100 text-green-700 border-green-200'}`}>
              {isPending ? <Circle weight="fill" className="mr-1 text-sm animate-pulse" /> : <CheckCircle weight="bold" className="mr-1 text-sm" />}
              {data?.verificationStatus}
            </span>
          </div>

          {/* Dynamic Progress Timeline */}
          <div className="flex items-center text-xs font-medium text-gray-400">
            <span className="flex items-center text-heal6-teal"><CheckCircle weight="fill" className="mr-1" /> AI Scanned</span>
            <div className="flex-1 border-t border-gray-300 mx-2 border-dashed"></div>
            <span className={`flex items-center ${!isPending ? 'text-heal6-teal' : 'text-gray-400'}`}>
              {isPending ? <Circle weight="bold" className="mr-1" /> : <CheckCircle weight="fill" className="mr-1" />} Doctor Reviewed
            </span>
            <div className="flex-1 border-t border-gray-300 mx-2 border-dashed"></div>
            <span className={`flex items-center ${hasActiveConsult ? 'text-heal6-teal' : 'text-gray-400'}`}>
              {hasActiveConsult ? <CheckCircle weight="fill" className="mr-1" /> : <Circle weight="bold" className="mr-1" />}
              {hasActiveConsult ? 'Consult Scheduled' : 'Pending Consult'}
            </span>
          </div>
        </div>

        <div className="p-5 flex-grow space-y-5">

          {/* DYNAMIC: AI Verification Status */}
          <div className="bg-teal-50 border border-teal-100 p-3 rounded-lg flex items-start gap-3">
            <ShieldCheck weight="fill" className="text-heal6-teal text-xl mt-0.5 shrink-0" />
            <div>
              <h3 className="text-xs font-bold text-teal-900 uppercase tracking-wider">
                {isPending ? 'Preliminary AI Screening — Awaiting Physician Review' : 'Attending Physician Verified'}
              </h3>
              <p className="text-sm text-teal-800 mt-1">
                {isPending
                  ? `This ${data?.triageLabel || 'preliminary'} screening report has been routed to the clinic review queue. A licensed physician must review and confirm these findings.`
                  : `${data?.reviewingPhysician || 'Your attending physician'} has reviewed your screening and signed off on the clinical assessment and care directives below.`}
              </p>
            </div>
          </div>

          {/* DYNAMIC: Clinical Notes / Preliminary Summary */}
          <div>
            <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">
              {isPending ? 'Preliminary AI Screening Note (Unverified)' : "Physician's Clinical Notes"}
            </h3>
            <p className="text-sm text-gray-700 bg-gray-50 p-3 rounded-lg border-l-4 italic" style={{ borderColor: data?.triageColor }}>
              {data?.doctorFeedback
                ? <>&ldquo;{data.doctorFeedback}&rdquo;</>
                : 'No additional written notes recorded by physician.'}
            </p>
          </div>

          {/* DYNAMIC: Physician Precautions if verified */}
          {Array.isArray(data?.precautions) && data.precautions.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-lg">
              <h3 className="text-xs font-bold text-amber-900 uppercase tracking-wider mb-1.5">Physician Precautions</h3>
              <ul className="list-disc list-inside text-xs text-amber-900 space-y-1">
                {data.precautions.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {/* DYNAMIC: Action Required Timeline */}
          <div>
            <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Recommended Next Step</h3>
            <div className="flex items-center gap-3 p-3 rounded-lg border" style={{ backgroundColor: `${data?.triageColor}10`, borderColor: `${data?.triageColor}30` }}>
              <Hospital weight="fill" className="text-xl shrink-0" style={{ color: data?.triageColor }} />
              <div>
                <p className="text-sm font-bold text-gray-900">
                  {isPending ? 'Preliminary Triage Guidance' : 'Physician Clinical Directive'}
                </p>
                <p className="text-xs font-medium" style={{ color: data?.triageColor }}>{data?.actionDeadline}</p>
              </div>
            </div>
          </div>

          {/* Care Directives & Resources Menu */}
          <div className={`border p-4 rounded-lg relative overflow-hidden ${isPending ? 'border-amber-200 bg-amber-50/70' : 'border-blue-100 bg-blue-50'}`}>
            <div className="flex items-center justify-between mb-3 relative z-10 gap-2">
              <h3 className={`text-xs font-bold uppercase tracking-wider ${isPending ? 'text-amber-900' : 'text-blue-900'}`}>
                {isPending ? 'Care & Follow-Up Resources' : 'Physician Directives Ready'}
              </h3>
              <span className={`inline-flex items-center text-[11px] font-bold px-2.5 py-1 rounded-md ${isPending ? 'text-amber-800 bg-amber-200/80' : 'text-green-800 bg-green-200'}`}>
                {isPending ? (
                  <>
                    <Circle weight="fill" className="mr-1 text-[8px] animate-pulse" /> Pending Sign-Off
                  </>
                ) : (
                  <>
                    <Check weight="bold" className="mr-1 text-sm" /> Signed by MD
                  </>
                )}
              </span>
            </div>
            <p className={`text-[13px] leading-relaxed mb-3 relative z-10 ${isPending ? 'text-amber-900' : 'text-blue-800'}`}>
              {isPending
                ? 'No prescriptions have been issued yet. Your scan is awaiting attending physician review. You can review home care safety steps or request a clinic visit below.'
                : `${data?.reviewingPhysician || 'Your attending physician'} has issued your reviewed care plan. Review your directives and appointments below.`}
            </p>

            <div className="space-y-2 relative z-10">
              <button onClick={onOpenRx} className="w-full text-left bg-white border border-blue-200 hover:border-blue-400 p-2.5 rounded-lg flex items-center justify-between transition-all group shadow-sm cursor-pointer">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded bg-blue-50 flex items-center justify-center text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors"><Pill weight="fill" className="text-lg" /></div>
                  <div>
                    <span className="text-sm font-bold text-gray-800 block">
                      {isPending ? 'Medications & Prescriptions' : 'Prescribed Medications & Dressings'}
                    </span>
                    {isPending && (
                      <span className="text-[11px] text-amber-800 font-semibold">Pending physician review — none issued yet</span>
                    )}
                  </div>
                </div>
                <CaretRight weight="bold" className="text-gray-400 group-hover:text-blue-600" />
              </button>

              <button onClick={onOpenCare} className="w-full text-left bg-white border border-blue-200 hover:border-blue-400 p-2.5 rounded-lg flex items-center justify-between transition-all group shadow-sm cursor-pointer">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded bg-blue-50 flex items-center justify-center text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors"><FirstAid weight="fill" className="text-lg" /></div>
                  <span className="text-sm font-bold text-gray-800">Home Care &amp; Warning Signs Guide</span>
                </div>
                <CaretRight weight="bold" className="text-gray-400 group-hover:text-blue-600" />
              </button>

              <button onClick={onOpenAppt} className="w-full text-left bg-white border border-blue-200 hover:border-blue-400 p-2.5 rounded-lg flex items-center justify-between transition-all group shadow-sm cursor-pointer">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded bg-blue-50 flex items-center justify-center text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors"><CalendarCheck weight="fill" className="text-lg" /></div>
                  <span className="text-sm font-bold text-gray-800">Manage Clinic Appointments</span>
                </div>
                <CaretRight weight="bold" className="text-gray-400 group-hover:text-blue-600" />
              </button>
            </div>
          </div>
        </div>

        {/* Consultation Request Footer */}
        <div className="p-5 border-t border-gray-100 bg-gray-50">
          <div className="flex items-center justify-between mb-3 text-sm">
            <span className="text-gray-500 font-medium">Review Queue Status:</span>
            <span className={`font-bold flex items-center gap-1.5 text-xs ${isPending ? 'text-amber-700' : 'text-emerald-700'}`}>
              <span className={`w-2 h-2 rounded-full ${isPending ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`}></span>
              {isPending ? 'Awaiting Clinician Review' : 'Reviewed by Physician'}
            </span>
          </div>
          <button onClick={onOpenSchedule} className="w-full py-3 bg-heal6-dark hover:bg-heal6-teal text-white rounded-lg font-bold shadow-md transition-colors flex items-center justify-center gap-2 cursor-pointer">
            <CalendarPlus weight="bold" className="text-lg" /> Request Clinic Consultation
          </button>
        </div>
      </div>
    </div>
  )
}