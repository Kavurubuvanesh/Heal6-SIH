import React, { useState, useEffect } from 'react'
import {
  FirstAid,
  X,
  Printer,
  CheckSquare,
  Square,
  Warning,
  Heartbeat
} from '@phosphor-icons/react'

export default function CareModal({ isOpen, onClose }) {
  const [checkedSteps, setCheckedSteps] = useState({
    1: false,
    2: false,
    3: false
  })

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const toggleStep = (num) => {
    setCheckedSteps(prev => ({ ...prev, [num]: !prev[num] }))
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Home Foot Care and Warning Signs Guide"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in printable-modal-root"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden border border-teal-500/20 max-h-[90vh] flex flex-col printable-modal-card"
      >

        {/* Modal Header */}
        <div className="bg-teal-600 px-6 py-4 flex items-center justify-between text-white shrink-0">
          <div className="flex items-center gap-2.5">
            <FirstAid weight="bold" className="text-2xl" />
            <div>
              <h3 className="font-extrabold text-base tracking-tight">Home Foot Care &amp; Warning Signs Guide</h3>
              <p className="text-xs text-teal-100">General educational reference — follow your clinician&apos;s advice</p>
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
          {/* Urgent Red-Flag Warning Box */}
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-950 space-y-2">
            <div className="flex items-center gap-2">
              <Warning weight="fill" className="text-xl text-rose-600 shrink-0" />
              <h4 className="font-extrabold text-xs uppercase tracking-wider text-rose-800">
                When to Seek Emergency Care Immediately
              </h4>
            </div>
            <p className="text-xs text-rose-900 leading-relaxed">
              This app does not provide a 24/7 emergency hotline. Go to the nearest <strong>Emergency Department</strong> or call your local emergency number immediately if you notice:
            </p>
            <ul className="list-disc list-inside text-xs text-rose-900 space-y-1">
              <li>Fever (&ge; 38.0&deg;C / 100.4&deg;F), chills, confusion, or sudden weakness</li>
              <li>Redness, warmth, or swelling spreading rapidly up the foot or ankle</li>
              <li>Foul-smelling pus/drainage or sudden dark/black skin discoloration</li>
              <li>Cold, pale, or numb toes with new severe resting pain</li>
            </ul>
          </div>

          {/* Circulation & Self-Check Guide */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2">
              <Heartbeat weight="fill" className="text-lg text-teal-600 shrink-0" />
              <h4 className="font-extrabold text-xs uppercase tracking-wider text-slate-700">
                Basic Circulation &amp; Skin Check Between Visits
              </h4>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Inspect both feet daily in good lighting (use a hand mirror or ask a family member for the soles). Check for new blisters, warmth differences between feet, drainage on socks, or color changes. Report any change promptly to your podiatry or diabetes care clinic.
            </p>
          </div>

          {/* Interactive Checklist */}
          <div className="bg-teal-50 border border-teal-100 p-4 rounded-2xl space-y-3">
            <h4 className="font-extrabold text-teal-900 text-xs uppercase tracking-wider flex items-center justify-between">
              <span>General Daily Foot-Care Checklist:</span>
              <span className="text-[11px] text-teal-800 font-mono font-semibold">Tap item to check off</span>
            </h4>

            <div className="space-y-2">
              <div
                onClick={() => toggleStep(1)}
                className="flex items-start gap-2.5 cursor-pointer select-none bg-white p-2.5 rounded-xl border border-teal-200/60 hover:bg-teal-50/50 transition-colors"
              >
                {checkedSteps[1] ? (
                  <CheckSquare weight="fill" className="text-teal-600 text-lg shrink-0 mt-0.5" />
                ) : (
                  <Square weight="regular" className="text-slate-400 text-lg shrink-0 mt-0.5" />
                )}
                <div className="text-xs text-slate-800">
                  <strong>1. Protect &amp; Offload Pressure:</strong> Avoid walking barefoot even indoors; use footwear or offloading devices recommended by your doctor.
                </div>
              </div>

              <div
                onClick={() => toggleStep(2)}
                className="flex items-start gap-2.5 cursor-pointer select-none bg-white p-2.5 rounded-xl border border-teal-200/60 hover:bg-teal-50/50 transition-colors"
              >
                {checkedSteps[2] ? (
                  <CheckSquare weight="fill" className="text-teal-600 text-lg shrink-0 mt-0.5" />
                ) : (
                  <Square weight="regular" className="text-slate-400 text-lg shrink-0 mt-0.5" />
                )}
                <div className="text-xs text-slate-800">
                  <strong>2. Keep Clean &amp; Dry:</strong> Avoid soaking feet in hot water or foot baths; follow your clinician&apos;s dressing instructions.
                </div>
              </div>

              <div
                onClick={() => toggleStep(3)}
                className="flex items-start gap-2.5 cursor-pointer select-none bg-white p-2.5 rounded-xl border border-teal-200/60 hover:bg-teal-50/50 transition-colors"
              >
                {checkedSteps[3] ? (
                  <CheckSquare weight="fill" className="text-teal-600 text-lg shrink-0 mt-0.5" />
                ) : (
                  <Square weight="regular" className="text-slate-400 text-lg shrink-0 mt-0.5" />
                )}
                <div className="text-xs text-slate-800">
                  <strong>3. Monitor Blood Sugar &amp; Attend Follow-Ups:</strong> Steady blood glucose supports skin healing; bring your report to your next clinic visit.
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer Actions */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex gap-2.5 shrink-0">
          <button
            onClick={onClose}
            className="flex-1 py-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            Close
          </button>

          <button
            onClick={() => {
              document.body.classList.add('printing-modal')
              const cleanup = () => {
                document.body.classList.remove('printing-modal')
                window.removeEventListener('afterprint', cleanup)
              }
              window.addEventListener('afterprint', cleanup)
              window.print()
              setTimeout(cleanup, 1000)
            }}
            className="flex-1 py-3 bg-[#0d9488] hover:bg-[#0f766e] text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer"
          >
            <Printer weight="bold" className="text-base" />
            <span>Print Home Instructions</span>
          </button>
        </div>
      </div>
    </div>
  )
}
