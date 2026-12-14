import React from 'react'

export default function PatientHeader({ data }) {
  return (
    <>
      <header className="px-4 sm:px-8 md:px-10 pt-6 sm:pt-10 pb-5 sm:pb-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="w-48 sm:w-64 md:w-80 flex items-center">
          <img
            src="/Heal6_LOGO.jpeg"
            onError={(e) => { e.currentTarget.src = '/logo.jpeg' }}
            alt="Heal6 - Diabetic Foot Risk Analysis"
            className="h-12 sm:h-16 w-auto object-contain mix-blend-multiply"
          />
        </div>

        <div className="text-left sm:text-right flex flex-col items-start sm:items-end justify-center w-full sm:w-auto">
          <h1 className="text-xl sm:text-2xl font-bold text-heal6-dark tracking-tight">Diabetic Foot Risk Analysis</h1>
          <p className="text-xs sm:text-sm text-gray-500 mt-1">Automated AI Assessment &amp; Physician Review</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 bg-heal6-light px-3 py-1.5 rounded-md border border-heal6-teal/20">
              <span className="text-xs sm:text-sm font-semibold text-heal6-dark">
                Report Date: <span className="font-normal text-gray-700">{data?.reportDate || new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5 bg-slate-900 text-white px-3 py-1.5 rounded-md text-xs sm:text-sm font-bold font-mono">
              <span>SINBAD: {Number(data?.sinbadScore ?? 0)} / 6</span>
            </div>
          </div>
          {data?.isOfflineEdge && (
            <div className="mt-1.5 inline-flex items-center gap-1.5 bg-amber-50 px-2.5 py-0.5 rounded border border-amber-200 text-amber-700 font-mono text-[11px] font-bold">
              <span>Offline Preliminary Screening (Queued for Cloud Sync)</span>
            </div>
          )}
          <p className="text-xs text-gray-400 mt-2">Report ID: {data?.reportId || data?.id || 'H6-DFU-LIVE'}</p>
        </div>
      </header>

      <div className="px-4 sm:px-8 md:px-10 mb-6 sm:mb-8">
        <div className="bg-gray-50 rounded-lg p-4 sm:p-6 border border-gray-100 grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6">
          <div>
            <p className="text-xs text-gray-500 font-semibold uppercase tracking-wider mb-1">Patient Name</p>
            <p className="font-bold text-gray-900">{data.name}</p>
          </div>
          <div>
            <p className="text-xs text-gray-500 font-semibold uppercase tracking-wider mb-1">Patient ID</p>
            <p className="font-medium text-gray-800">{data.id}</p>
          </div>
          <div>
            <p className="text-xs text-gray-500 font-semibold uppercase tracking-wider mb-1">Age / Gender</p>
            <p className="font-medium text-gray-800">
              {data?.age ? `${data.age} Y` : 'Age N/A'} / {data?.gender || 'Not recorded'}
            </p>
          </div>
          <div>
            <p className="text-xs text-gray-500 font-semibold uppercase tracking-wider mb-1">Diabetes History</p>
            <p className="font-medium text-gray-800">{data?.diabetesType || 'Not recorded'}</p>
          </div>
        </div>
      </div>
    </>
  )
}