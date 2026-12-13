import React, { useEffect } from 'react'
import { FilePdf, X, Printer, ShieldCheck, FirstAid, Warning, Heart } from '@phosphor-icons/react'

export default function ToolkitModal({ isOpen, onClose, data }) {
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const phase = data?.currentPhase || "Routine Monitoring"
  const isIntact = Number(data?.currentArea ?? 0) <= 0.0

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
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Preventive Foot Protection and Care Toolkit"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in printable-modal-root"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden border border-teal-500/20 max-h-[90vh] flex flex-col printable-modal-card"
      >
        {/* Modal Header */}
        <div className="bg-teal-700 p-5 flex items-center justify-between text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <FilePdf weight="fill" className="text-2xl" />
            </div>
            <div>
              <h3 className="font-extrabold text-base md:text-lg tracking-tight">
                {isIntact ? 'Preventive Foot Protection Guide' : 'Clinical Care Toolkit & Dressing Protocol'}
              </h3>
              <p className="text-xs text-teal-100 font-medium">
                Personalized Protocol for: <span className="font-bold underline">{phase}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors text-white font-bold"
          >
            <X weight="bold" className="text-lg" />
          </button>
        </div>

        {/* Modal Scrollable Content */}
        <div className="p-6 overflow-y-auto space-y-6 text-slate-700 text-sm">
          {/* Summary Box */}
          <div className="bg-teal-50 border border-teal-200/80 rounded-2xl p-4 flex items-start gap-3.5">
            <ShieldCheck weight="fill" className="text-teal-600 text-2xl shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-teal-900">
              <p className="font-extrabold text-sm text-teal-950">Patient-Specific Protocol Summary</p>
              <p>
                Patient: <strong>{data?.name || "Patient"}</strong> (MRN: {data?.id}) • Ulcer Risk: <strong>{Number(data?.ulcerationRisk || 0).toFixed(1)}%</strong> • Area: <strong>{Number(data?.currentArea ?? 0).toFixed(2)} cm²</strong>
              </p>
              <p className="text-teal-700">
                General educational guidance only — not a substitute for personalized medical orders. Always follow your attending physician&apos;s specific dressing and offloading instructions.
              </p>
            </div>
          </div>

          {/* Step-by-Step Protocol (Adapts for Intact Skin vs Active Ulcer) */}
          {isIntact ? (
            <>
              <div className="space-y-3">
                <h4 className="font-extrabold text-xs text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <FirstAid weight="fill" className="text-teal-600 text-base" />
                  1. Daily Preventive Foot Care Routine
                </h4>

                <div className="space-y-2.5">
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-teal-600 text-white font-bold text-xs flex items-center justify-center shrink-0">1</span>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">Daily Lukewarm Wash &amp; Gentle Drying</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                        Wash feet daily in lukewarm water (test temperature with your elbow first). Pat dry gently with a soft towel, especially between the toes.
                      </p>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-teal-600 text-white font-bold text-xs flex items-center justify-center shrink-0">2</span>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">Evening Visual Foot Check</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                        Inspect the tops, soles, heels, and spaces between toes each evening in good lighting using a mirror or with a family member&apos;s help.
                      </p>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-teal-600 text-white font-bold text-xs flex items-center justify-center shrink-0">3</span>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">Moisturize Dry Skin Safely</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                        Apply a gentle fragrance-free moisturizer to dry heels and soles to prevent cracking, but never apply lotion between the toes.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="font-extrabold text-xs text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <Heart weight="fill" className="text-rose-500 text-base" />
                  2. Everyday Footwear &amp; Injury Prevention
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                    <p className="font-bold">Avoid Walking Barefoot</p>
                    <p className="mt-1 text-amber-800 leading-relaxed">
                      Wear clean, well-fitting slippers or supportive closed-toe shoes indoors and outdoors to prevent unnoticed cuts or blisters.
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900">
                    <p className="font-bold">Check Inside Shoes &amp; Socks</p>
                    <p className="mt-1 text-blue-800 leading-relaxed">
                      Wear light-colored seamless cotton socks and always feel inside your shoes with your hand for pebbles or rough seams before putting them on.
                    </p>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-3">
                <h4 className="font-extrabold text-xs text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <FirstAid weight="fill" className="text-teal-600 text-base" />
                  1. General Wound Hygiene &amp; Dressing Reference
                </h4>

                <div className="space-y-2.5">
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-teal-600 text-white font-bold text-xs flex items-center justify-center shrink-0">1</span>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">Gentle Sterile Cleansing</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                        Cleanse only as instructed by your clinician using sterile 0.9% Normal Saline wash. Avoid hydrogen peroxide or harsh alcohol scrubs.
                      </p>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-teal-600 text-white font-bold text-xs flex items-center justify-center shrink-0">2</span>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">Physician-Ordered Dressing</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                        Apply only the specific topical treatment or sterile primary dressing prescribed by your doctor after clinical examination.
                      </p>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-teal-600 text-white font-bold text-xs flex items-center justify-center shrink-0">3</span>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">Protective Secondary Cover</p>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                        Keep the dressing clean, dry, and secure without wrapping tightly around toes or restricting circulation.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="font-extrabold text-xs text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <Heart weight="fill" className="text-rose-500 text-base" />
                  2. Mechanical Pressure Offloading Rules
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                    <p className="font-bold">Zero Barefoot Walking</p>
                    <p className="mt-1 text-amber-800 leading-relaxed">
                      Never walk barefoot, even indoors on soft carpets. Keep weight off the affected area until reviewed by your clinician.
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900">
                    <p className="font-bold">Prescribed Offloading Footwear</p>
                    <p className="mt-1 text-blue-800 leading-relaxed">
                      Use any offloading boot, cast, or specialized footwear recommended by your podiatry or diabetic foot clinic during all walking.
                    </p>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Red Flag Warning Signs */}
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-3.5">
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
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row gap-3 shrink-0">
          <button
            onClick={onClose}
            className="flex-1 py-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs transition-colors"
          >
            Close Guide
          </button>
          <button
            onClick={handlePrintOrDownload}
            className="flex-1 py-3 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl text-xs shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <Printer weight="bold" className="text-base" />
            <span>Print / Save as PDF Guide</span>
          </button>
        </div>
      </div>
    </div>
  )
}
