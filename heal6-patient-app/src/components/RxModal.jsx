import React, { useEffect } from 'react'
import {
  Pill,
  WarningCircle,
  CheckCircle,
  Printer,
  Clock,
  X
} from '@phosphor-icons/react'

export default function RxModal({ isOpen, onClose, data }) {
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const isVerified = Boolean(data?.verifiedByDoctor)
  const medsList = isVerified && Array.isArray(data?.medications) ? data.medications.filter(Boolean) : []

  const handlePrintDirectives = () => {
    document.body.classList.add('printing-modal')
    const cleanup = () => {
      document.body.classList.remove('printing-modal')
      window.removeEventListener('afterprint', cleanup)
    }
    window.addEventListener('afterprint', cleanup)
    window.print()
    setTimeout(cleanup, 1000)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Prescriptions and Medication Orders"
      onClick={onClose}
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in printable-modal-root"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl border border-blue-200 max-h-[90vh] flex flex-col printable-modal-card"
      >

        {/* Modal Header */}
        <div className={`px-6 py-4 flex justify-between items-center text-white shrink-0 ${isVerified ? 'bg-blue-700' : 'bg-slate-800'}`}>
          <div className="flex items-center gap-2.5">
            <Pill weight="fill" className="text-2xl" />
            <div>
              <h2 className="font-extrabold text-base tracking-tight">
                {isVerified ? 'Physician-Signed Medication Directives' : 'Prescriptions & Medication Orders'}
              </h2>
              <p className="text-xs text-white/80">
                {isVerified
                  ? `Reviewed by: ${data?.reviewingPhysician || 'Attending Physician'}`
                  : 'Awaiting Attending Physician Review'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors text-white font-bold cursor-pointer"
          >
            <X weight="bold" className="text-lg" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {!isVerified ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 flex gap-3 items-start">
                <Clock weight="fill" className="text-2xl text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-extrabold text-sm">Pending Attending Physician Review — No Prescriptions Issued Yet</p>
                  <p className="text-xs text-amber-900 leading-relaxed">
                    Heal6 is an automated screening aid and <strong>does not issue prescriptions or antibiotic dosages</strong>.
                    Your wound scan has been queued for clinician review. Once a licensed physician reviews your case, checks
                    your drug allergies and kidney function, and signs off, any prescribed dressings or medications will appear here automatically.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1.5">
                <p className="font-bold text-slate-900">While You Wait for Physician Review:</p>
                <ul className="list-disc list-inside space-y-1 text-slate-600">
                  <li>Do not start leftover antibiotics or apply unprescribed medicated creams without medical advice.</li>
                  <li>Keep pressure off the affected foot and keep the area clean and dry.</li>
                  <li>If you develop fever, chills, spreading redness, or sudden severe pain, seek urgent medical care immediately.</li>
                </ul>
              </div>
            </div>
          ) : (
            <>
              {/* Verified Physician Header */}
              <div className="border-b border-slate-100 pb-3 flex justify-between items-center text-xs">
                <div>
                  <p className="font-extrabold text-slate-900">{data?.reviewingPhysician || 'Attending Physician'}</p>
                  <p className="text-slate-500 text-[11px]">
                    Status: {data?.reviewStatus || 'Verified by Physician'}
                  </p>
                </div>
                <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2.5 py-1 rounded-lg border border-emerald-200 flex items-center gap-1">
                  <CheckCircle weight="fill" className="text-xs" />
                  Physician Signed
                </span>
              </div>

              {/* Prescribed Items List */}
              <div>
                <h4 className="text-[10.5px] font-extrabold text-slate-400 uppercase tracking-wider mb-2.5">
                  Physician-Authorized Regimen &amp; Dressings:
                </h4>
                {medsList.length === 0 ? (
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                    Your reviewing physician did not attach specific prescriptions to this screening. Follow the written care instructions and follow-up plan on your report.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {medsList.map((med, index) => (
                      <div key={index} className="flex gap-3 items-start bg-blue-50/60 p-3.5 rounded-2xl border border-blue-100">
                        <div className="mt-0.5 w-6 h-6 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0 text-xs font-bold">
                          {index + 1}
                        </div>
                        <div>
                          <p className="text-xs font-bold text-slate-900 leading-snug">{med}</p>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            Confirm exact dosing and fulfillment with your clinic or licensed pharmacist.
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Allergy & Fulfillment Safety Notice */}
              <div className="bg-yellow-50 p-3.5 rounded-2xl flex gap-2.5 items-start border border-yellow-200 text-yellow-900 text-xs">
                <WarningCircle weight="fill" className="text-yellow-600 text-lg shrink-0 mt-0.5" />
                <div className="flex-1 space-y-1">
                  <p className="font-bold">Allergy, Kidney &amp; Pharmacy Safety Notice</p>
                  <p className="text-[11px] text-yellow-800 leading-snug">
                    Always confirm drug allergies (including penicillin or sulfa), kidney function, and current medications with your physician and pharmacist before taking any medication. Official prescriptions must be fulfilled through your clinic&apos;s authorized pharmacy network.
                  </p>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Modal Footer Actions */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex gap-2.5 shrink-0">
          <button
            onClick={onClose}
            className="flex-1 py-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            Close
          </button>
          {isVerified && (
            <button
              onClick={handlePrintDirectives}
              className="flex-1 py-3 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Printer weight="bold" className="text-base text-blue-400" />
              <span>Print Care Directives</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
