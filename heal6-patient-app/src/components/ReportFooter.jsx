import React from 'react'

export default function ReportFooter({ data, onOpenLegal }) {
  // Use today's dynamic date for the signature line
  const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  return (
    <div className="px-4 sm:px-8 md:px-10 pb-8 sm:pb-10 mt-8 sm:mt-10 border-t border-gray-200 pt-6 sm:pt-8 flex flex-col md:flex-row justify-between items-start md:items-end gap-6 no-print-break">

      {/* Dynamic Model Architecture Details */}
      <div className="w-full md:w-1/2">
        <h3 className="font-extrabold text-gray-900 text-lg">Heal6 Screening Support Engine</h3>
        <p className="text-xs text-gray-500 mt-1">Automated Visual Screening Aid (ConvNeXt &amp; UNet++ — Not a Standalone Medical Diagnosis)</p>
        <p className="text-[11.5px] text-slate-600 mt-4 leading-relaxed pr-4 border-l-2 border-teal-500 pl-3">
          <strong>Medical Disclaimer:</strong>{' '}
          {data?.verifiedByDoctor
            ? `This screening report has been reviewed by ${data?.reviewingPhysician || 'an attending physician'}. Automated visual measurements (wound area, tissue ratios, and illustrative timelines) remain decision-support estimates and should be correlated with in-person examination.`
            : 'Preliminary AI screening report — NOT YET REVIEWED BY A PHYSICIAN and NOT a medical diagnosis. Automated visual scores, tissue estimates, and uncalibrated area measurements cannot replace an in-person clinical exam.'}{' '}
          If you experience sudden severe pain, fever, chills, or red streaks spreading from the foot, seek emergency medical care immediately.
        </p>
        {onOpenLegal && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-500 no-print">
            <button type="button" onClick={() => onOpenLegal('/privacy')} className="hover:text-teal-700 underline cursor-pointer">Privacy</button>
            <button type="button" onClick={() => onOpenLegal('/terms')} className="hover:text-teal-700 underline cursor-pointer">Terms</button>
            <button type="button" onClick={() => onOpenLegal('/disclaimer')} className="hover:text-teal-700 underline cursor-pointer">Disclaimer</button>
            <button type="button" onClick={() => onOpenLegal('/account-deletion')} className="text-rose-600 hover:text-rose-700 underline cursor-pointer">Delete My Data</button>
          </div>
        )}
      </div>

      {/* Dynamic Doctor Signature Block */}
      <div className="w-full md:w-1/3 text-right">
        {data?.verifiedByDoctor ? (
          <>
            <div className="inline-block border-b-2 border-gray-300 pb-2 mb-2 min-w-[200px]">
              <span className="font-signature text-3xl text-gray-800 opacity-80">
                {data?.reviewingPhysician || 'Attending Physician'}
              </span>
            </div>
            <p className="font-bold text-gray-900 text-sm">{data?.reviewingPhysician || 'Attending Physician'}</p>
            <p className="text-xs text-emerald-700 font-semibold">Physician Reviewed • {today}</p>
          </>
        ) : (
          <>
            <div className="inline-block border-b-2 border-dashed border-amber-300 pb-2 mb-2 min-w-[200px]">
              <span className="text-xs font-mono uppercase tracking-wider text-amber-600 font-bold">
                Pending Physician Sign-Off
              </span>
            </div>
            <p className="font-bold text-gray-700 text-sm">Preliminary AI Screening (Unverified)</p>
            <p className="text-xs text-gray-500">Generated {today} • Awaiting Clinician Review</p>
          </>
        )}
      </div>

    </div>
  )
}