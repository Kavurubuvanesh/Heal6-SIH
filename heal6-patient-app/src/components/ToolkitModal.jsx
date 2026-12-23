import React from 'react'
import { FluidModal } from './fluid'
import { FilePdf, X, Printer, ShieldCheck, FirstAid, Warning, Heart } from '@phosphor-icons/react'

export default function ToolkitModal({ isOpen, onClose, data }) {
  const phase = data?.currentPhase || 'Routine Monitoring'
  const isQueuedOffline = Boolean(data?.queuedWithoutEdgeAi)
  const doctorCleared = Boolean(data?.doctorClearedUlcer)
  const doctorConfirmedOverride = Boolean(data?.doctorConfirmedUlcerOverride)
  const isIntact = !isQueuedOffline && (doctorCleared || (!doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0.0))
  const displaySignal = Number(
    !isIntact && Number(data?.ulcerProbabilityPercent || 0) > 0
      ? data.ulcerProbabilityPercent
      : (data?.biofilmSignalPercent ?? data?.ulcerationRisk ?? 0)
  )

  const handlePrintOrDownload = () => {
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
      maxWidthClass="max-w-2xl"
      ariaLabel="Preventive Foot Protection and Care Toolkit"
      backdropClassName="printable-modal-root"
      panelClassName="rounded-[28px] max-h-[90vh] flex flex-col bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900 printable-modal-card"
    >
      {/* Deep Teal Signature Header (matched to Doctor Portal screenshots) */}
      <div className="bg-[#12464e] px-6 py-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-white/12 border border-white/15 text-[#aceba7] flex items-center justify-center shrink-0">
            <FilePdf weight="fill" className="text-xl" />
          </div>
          <div className="min-w-0">
            <h3 className="font-extrabold text-[15.5px] text-white tracking-[-0.015em] leading-snug">
              {isQueuedOffline
                ? 'Safety Notice — Pending Cloud Analysis'
                : isIntact
                  ? 'Preventive Foot Protection Guide'
                  : 'Clinical Care Toolkit & Dressing Protocol'}
            </h3>
            <p className="text-[12px] text-[#cfe5e2]/85 font-medium mt-0.5">
              Personalized Protocol for: <span className="font-bold text-[#aceba7]">{phase}</span>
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

      {/* Modal Scrollable Content */}
      <div className="p-6 overflow-y-auto space-y-6 text-slate-700 text-sm bg-gradient-to-b from-[#f8fcfb] via-[#fbfefd] to-white printable-modal-body">
        {/* Summary Box */}
        <div className="bg-[#edf7f6]/85 border border-[#12464e]/15 rounded-2xl p-4 flex items-start gap-3.5">
          <ShieldCheck weight="fill" className="text-[#12464e] text-2xl shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs text-[#0f3d44]">
            <p className="font-extrabold text-sm">Patient-Specific Protocol Summary</p>
            <p className="fluid-metric">
              Patient: <strong>{data?.name || 'Patient'}</strong> (MRN: {data?.id})
              {isQueuedOffline ? (
                <> • Status: <strong>Queued Offline (AI Pending)</strong></>
              ) : (
                <>
                  {' '}• Ulcer Signal: <strong>{displaySignal.toFixed(1)}%</strong> •{' '}
                  {doctorConfirmedOverride && Number(data?.currentArea ?? 0) <= 0
                    ? <strong>Physician Confirmed Involvement</strong>
                    : <>Area: <strong>{Number(data?.currentArea ?? 0).toFixed(2)} cm²{data?.areaIsUncalibrated && Number(data?.currentArea ?? 0) > 0 ? ' (Uncalibrated)' : ''}</strong></>}
                </>
              )}
            </p>
            <p className="text-slate-600">
              General educational guidance only — not a substitute for personalized medical orders. Always follow your attending physician&apos;s specific dressing and offloading instructions.
            </p>
          </div>
        </div>

        {/* Step-by-Step Protocol */}
        {isQueuedOffline ? (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 text-xs text-amber-950 space-y-2 leading-relaxed">
            <p className="font-extrabold text-sm text-amber-900">Your foot photo has not been analyzed yet</p>
            <p>
              Because this screening was saved offline without on-device AI, we cannot yet distinguish intact skin from an open ulcer. <strong>Do not apply moisturizer to any open sore, blister, or draining area.</strong>
            </p>
            <p>
              Keep the foot clean, dry, and off-loaded until you reconnect for cloud analysis. If you notice fever, spreading redness, warmth, pus, or worsening pain, seek immediate in-person care.
            </p>
          </div>
        ) : isIntact ? (
          <>
            <div className="space-y-3">
              <h4 className="font-extrabold text-xs text-slate-600 uppercase tracking-wider flex items-center gap-2">
                <FirstAid weight="fill" className="text-[#12464e] text-base" />
                1. Daily Preventive Foot Care Routine
              </h4>

              <div className="space-y-2.5">
                {[
                  { n: 1, t: 'Daily Lukewarm Wash & Gentle Drying', d: 'Wash feet daily in lukewarm water (test temperature with your elbow first). Pat dry gently with a soft towel, especially between the toes.' },
                  { n: 2, t: 'Evening Visual Foot Check', d: "Inspect the tops, soles, heels, and spaces between toes each evening in good lighting using a mirror or with a family member's help." },
                  { n: 3, t: 'Moisturize Dry Skin Safely', d: 'Apply a gentle fragrance-free moisturizer to dry heels and soles to prevent cracking, but never apply lotion between the toes.' }
                ].map((s) => (
                  <div key={s.n} className="spotlight-card p-3.5 rounded-2xl border border-[#12464e]/10 bg-white flex items-start gap-3">
                    <span className="relative z-10 w-6 h-6 rounded-full bg-[#12464e] text-[#aceba7] font-bold text-xs flex items-center justify-center shrink-0 fluid-metric">{s.n}</span>
                    <div className="relative z-10">
                      <p className="font-bold text-slate-900 text-xs">{s.t}</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{s.d}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="font-extrabold text-xs text-slate-600 uppercase tracking-wider flex items-center gap-2">
                <Heart weight="fill" className="text-rose-500 text-base" />
                2. Everyday Footwear &amp; Injury Prevention
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="spotlight-card p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200/90 text-amber-900">
                  <p className="font-bold relative z-10">Avoid Walking Barefoot</p>
                  <p className="mt-1 text-amber-800 leading-relaxed relative z-10">
                    Wear clean, well-fitting slippers or supportive closed-toe shoes indoors and outdoors to prevent unnoticed cuts or blisters.
                  </p>
                </div>
                <div className="spotlight-card p-3.5 rounded-2xl bg-sky-50/90 border border-sky-200/90 text-sky-900">
                  <p className="font-bold relative z-10">Check Inside Shoes &amp; Socks</p>
                  <p className="mt-1 text-sky-800 leading-relaxed relative z-10">
                    Wear light-colored seamless cotton socks and always feel inside your shoes with your hand for pebbles or rough seams before putting them on.
                  </p>
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-3">
              <h4 className="font-extrabold text-xs text-slate-600 uppercase tracking-wider flex items-center gap-2">
                <FirstAid weight="fill" className="text-[#12464e] text-base" />
                1. General Wound Hygiene &amp; Dressing Reference
              </h4>

              <div className="space-y-2.5">
                {[
                  { n: 1, t: 'Gentle Sterile Cleansing', d: 'Cleanse only as instructed by your clinician using sterile 0.9% Normal Saline wash. Avoid hydrogen peroxide or harsh alcohol scrubs.' },
                  { n: 2, t: 'Physician-Ordered Dressing', d: 'Apply only the specific topical treatment or sterile primary dressing prescribed by your doctor after clinical examination.' },
                  { n: 3, t: 'Protective Secondary Cover', d: 'Keep the dressing clean, dry, and secure without wrapping tightly around toes or restricting circulation.' }
                ].map((s) => (
                  <div key={s.n} className="spotlight-card p-3.5 rounded-2xl border border-[#12464e]/10 bg-white flex items-start gap-3">
                    <span className="relative z-10 w-6 h-6 rounded-full bg-[#12464e] text-[#aceba7] font-bold text-xs flex items-center justify-center shrink-0 fluid-metric">{s.n}</span>
                    <div className="relative z-10">
                      <p className="font-bold text-slate-900 text-xs">{s.t}</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{s.d}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="font-extrabold text-xs text-slate-600 uppercase tracking-wider flex items-center gap-2">
                <Heart weight="fill" className="text-rose-500 text-base" />
                2. Mechanical Pressure Offloading Rules
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="spotlight-card p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200/90 text-amber-900">
                  <p className="font-bold relative z-10">Zero Barefoot Walking</p>
                  <p className="mt-1 text-amber-800 leading-relaxed relative z-10">
                    Never walk barefoot, even indoors on soft carpets. Keep weight off the affected area until reviewed by your clinician.
                  </p>
                </div>
                <div className="spotlight-card p-3.5 rounded-2xl bg-sky-50/90 border border-sky-200/90 text-sky-900">
                  <p className="font-bold relative z-10">Prescribed Offloading Footwear</p>
                  <p className="mt-1 text-sky-800 leading-relaxed relative z-10">
                    Use any offloading boot, cast, or specialized footwear recommended by your podiatry or diabetic foot clinic during all walking.
                  </p>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Red Flag Warning Signs */}
        <div className="p-4 rounded-2xl bg-rose-50/90 border border-rose-200/90 flex items-start gap-3.5">
          <Warning weight="fill" className="text-rose-600 text-2xl shrink-0 mt-0.5" />
          <div className="text-xs text-rose-900 space-y-1">
            <p className="font-bold text-sm text-rose-950">Emergency Red-Flag Symptoms</p>
            <p className="leading-relaxed">
              Contact your surgical team immediately or visit the Emergency Department if you notice:
            </p>
            <ul className="list-disc list-inside space-y-0.5 text-rose-800 pt-1 font-medium">
              <li>Body temperature exceeding 38.0°C (100.4°F) or unexplained chills</li>
              <li>Rapidly spreading redness &gt;2 cm beyond ulcer margins</li>
              <li>Foul-smelling purulent exudate or black necrotic eschar expansion</li>
              <li>Sudden numbness, cold pale toes, or severe throbbing rest pain</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Modal Footer Actions */}
      <div className="px-6 py-4 bg-white/95 border-t border-[#12464e]/[0.08] flex flex-col sm:flex-row gap-3 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 py-2.5 bg-white border border-slate-200/90 hover:bg-slate-50 text-slate-700 font-bold rounded-full text-xs fluid-pressable cursor-pointer"
        >
          Close Guide
        </button>
        <button
          type="button"
          onClick={handlePrintOrDownload}
          className="flex-1 py-2.5 bg-[#12464e] hover:bg-[#0e373e] text-white font-bold rounded-full text-xs shadow-[0_10px_24px_-10px_rgba(18,70,78,0.55),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] flex items-center justify-center gap-2 cursor-pointer"
        >
          <Printer weight="bold" className="text-base text-[#aceba7]" />
          <span>Print / Save as PDF Guide</span>
        </button>
      </div>
    </FluidModal>
  )
}
