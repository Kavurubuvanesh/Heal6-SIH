import React from 'react'
import { FluidModal, MetricBadge } from './fluid'
import {
  Pill,
  WarningCircle,
  CheckCircle,
  Printer,
  Clock,
  X
} from '@phosphor-icons/react'

export default function RxModal({ isOpen, onClose, data }) {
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
    <FluidModal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      ariaLabel="Prescriptions and Medication Orders"
      backdropClassName="printable-modal-root"
      panelClassName="rounded-[28px] max-h-[90vh] flex flex-col bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900 printable-modal-card"
    >
      {/* Deep Teal Signature Header (matched to Doctor Portal screenshots) */}
      <div className="bg-[#12464e] px-6 py-4 flex justify-between items-center gap-3 shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
            isVerified
              ? 'bg-white/12 border-white/15 text-[#aceba7]'
              : 'bg-white/10 border-white/15 text-amber-300'
          }`}>
            <Pill weight="fill" className="text-xl" />
          </div>
          <div className="min-w-0">
            <h2 className="font-extrabold text-[15.5px] text-white tracking-[-0.015em] leading-snug">
              {isVerified ? 'Physician-Signed Medication Directives' : 'Prescriptions & Medication Orders'}
            </h2>
            <p className="text-[12px] text-[#cfe5e2]/85 font-medium mt-0.5">
              {isVerified
                ? `Reviewed by: ${data?.reviewingPhysician || 'Attending Physician'}`
                : 'Awaiting Attending Physician Review'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors text-white/85 hover:text-white fluid-pressable cursor-pointer shrink-0"
        >
          <X weight="bold" className="text-base" />
        </button>
      </div>

      {/* Modal Body */}
      <div className="p-6 overflow-y-auto space-y-5 bg-gradient-to-b from-[#f8fcfb] via-[#fbfefd] to-white printable-modal-body">
        {!isVerified ? (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-amber-50/95 border border-amber-200/90 text-amber-950 flex gap-3 items-start">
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

            <div className="spotlight-card p-4 rounded-2xl bg-white border border-[#12464e]/10 text-xs text-slate-700 space-y-1.5">
              <p className="font-bold text-[#0f3d44] relative z-10">While You Wait for Physician Review:</p>
              <ul className="list-disc list-inside space-y-1 text-slate-600 relative z-10">
                <li>Do not start leftover antibiotics or apply unprescribed medicated creams without medical advice.</li>
                <li>Keep pressure off the affected foot and keep the area clean and dry.</li>
                <li>If you develop fever, chills, spreading redness, or sudden severe pain, seek urgent medical care immediately.</li>
              </ul>
            </div>
          </div>
        ) : (
          <>
            {/* Verified Physician Header */}
            <div className="border-b border-[#12464e]/10 pb-3 flex justify-between items-center gap-3 text-xs">
              <div>
                <p className="font-extrabold text-slate-900">{data?.reviewingPhysician || 'Attending Physician'}</p>
                <p className="text-slate-500 text-[11px]">
                  Status: {data?.reviewStatus || 'Verified by Physician'}
                </p>
              </div>
              <MetricBadge tone="low" dot>
                <CheckCircle weight="fill" className="text-xs" />
                Physician Signed
              </MetricBadge>
            </div>

            {/* Prescribed Items List */}
            <div>
              <h4 className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider mb-2.5">
                Physician-Authorized Regimen &amp; Dressings:
              </h4>
              {medsList.length === 0 ? (
                <div className="p-4 rounded-2xl bg-white border border-[#12464e]/10 text-xs text-slate-600">
                  Your reviewing physician did not attach specific prescriptions to this screening. Follow the written care instructions and follow-up plan on your report.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {medsList.map((med, index) => (
                    <div key={index} className="spotlight-card flex gap-3 items-start bg-white p-3.5 rounded-2xl border border-[#12464e]/10 shadow-[0_6px_18px_-12px_rgba(15,42,54,0.14)]">
                      <div className="relative z-10 mt-0.5 w-6 h-6 rounded-full bg-[#12464e] text-[#aceba7] flex items-center justify-center shrink-0 text-xs font-bold fluid-metric">
                        {index + 1}
                      </div>
                      <div className="relative z-10">
                        <p className="text-xs font-bold text-slate-900 leading-snug">{med}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Confirm exact dosing and fulfillment with your clinic or licensed pharmacist.
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Allergy & Fulfillment Safety Notice */}
            <div className="bg-amber-50/90 p-3.5 rounded-2xl flex gap-2.5 items-start border border-amber-200/90 text-amber-900 text-xs">
              <WarningCircle weight="fill" className="text-amber-600 text-lg shrink-0 mt-0.5" />
              <div className="flex-1 space-y-1">
                <p className="font-bold">Allergy, Kidney &amp; Pharmacy Safety Notice</p>
                <p className="text-[11px] text-amber-800 leading-snug">
                  Always confirm drug allergies (including penicillin or sulfa), kidney function, and current medications with your physician and pharmacist before taking any medication. Official prescriptions must be fulfilled through your clinic&apos;s authorized pharmacy network.
                </p>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Modal Footer Actions */}
      <div className="px-6 py-4 bg-white/95 border-t border-[#12464e]/[0.08] flex gap-3 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 py-2.5 bg-white border border-slate-200/90 hover:bg-slate-50 text-slate-700 font-bold rounded-full text-xs fluid-pressable cursor-pointer"
        >
          Close
        </button>
        {isVerified && (
          <button
            type="button"
            onClick={handlePrintDirectives}
            className="flex-1 py-2.5 bg-[#12464e] hover:bg-[#0e373e] text-white font-bold rounded-full text-xs shadow-[0_10px_24px_-10px_rgba(18,70,78,0.55),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] flex items-center justify-center gap-2 cursor-pointer"
          >
            <Printer weight="bold" className="text-base text-[#aceba7]" />
            <span>Print Care Directives</span>
          </button>
        )}
      </div>
    </FluidModal>
  )
}
