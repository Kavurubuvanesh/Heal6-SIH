import React, { useState } from 'react'
import { motion } from 'framer-motion'
import { FluidModal } from './fluid'
import { FLUID_SPRING, FLUID_TAP_SUBTLE } from '../theme/fluidTokens'
import {
  FirstAid,
  X,
  Printer,
  CheckSquare,
  Square,
  Warning,
  Heartbeat
} from '@phosphor-icons/react'

const STEPS = [
  {
    num: 1,
    title: '1. Protect & Offload Pressure:',
    body: 'Avoid walking barefoot even indoors; use footwear or offloading devices recommended by your doctor.'
  },
  {
    num: 2,
    title: '2. Keep Clean & Dry:',
    body: "Avoid soaking feet in hot water or foot baths; follow your clinician's dressing instructions."
  },
  {
    num: 3,
    title: '3. Monitor Blood Sugar & Attend Follow-Ups:',
    body: 'Steady blood glucose supports skin healing; bring your report to your next clinic visit.'
  }
]

export default function CareModal({ isOpen, onClose }) {
  const [checkedSteps, setCheckedSteps] = useState({ 1: false, 2: false, 3: false })

  const toggleStep = (num) => {
    setCheckedSteps((prev) => ({ ...prev, [num]: !prev[num] }))
  }

  return (
    <FluidModal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      ariaLabel="Home Foot Care and Warning Signs Guide"
      backdropClassName="printable-modal-root"
      panelClassName="rounded-[28px] max-h-[90vh] flex flex-col bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900 printable-modal-card"
    >
      {/* Deep Teal Signature Header (matched to Doctor Portal screenshots) */}
      <div className="bg-[#12464e] px-6 py-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-white/12 border border-white/15 text-[#aceba7] flex items-center justify-center shrink-0">
            <FirstAid weight="bold" className="text-xl" />
          </div>
          <div className="min-w-0">
            <h3 className="font-extrabold text-[15.5px] text-white tracking-[-0.015em] leading-snug">Home Foot Care &amp; Warning Signs Guide</h3>
            <p className="text-[12px] text-[#cfe5e2]/85 font-medium mt-0.5">General educational reference — follow your clinician&apos;s advice</p>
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
        {/* Urgent Red-Flag Warning Box */}
        <div className="p-4 rounded-2xl bg-rose-50/90 border border-rose-200/90 text-rose-950 space-y-2">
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
        <div className="spotlight-card p-4 rounded-2xl bg-white border border-[#12464e]/10 space-y-2">
          <div className="flex items-center gap-2 relative z-10">
            <Heartbeat weight="fill" className="text-lg text-[#12464e] shrink-0" />
            <h4 className="font-extrabold text-xs uppercase tracking-wider text-[#0f3d44]">
              Basic Circulation &amp; Skin Check Between Visits
            </h4>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed relative z-10">
            Inspect both feet daily in good lighting (use a hand mirror or ask a family member for the soles). Check for new blisters, warmth differences between feet, drainage on socks, or color changes. Report any change promptly to your podiatry or diabetes care clinic.
          </p>
        </div>

        {/* Interactive Checklist */}
        <div className="bg-[#edf7f6]/75 border border-[#12464e]/12 p-4 rounded-2xl space-y-3">
          <h4 className="font-extrabold text-[#0f3d44] text-xs uppercase tracking-wider flex items-center justify-between gap-2">
            <span>General Daily Foot-Care Checklist:</span>
            <span className="text-[11px] text-[#12464e]/75 font-mono font-semibold">Tap item to check</span>
          </h4>

          <div className="space-y-2">
            {STEPS.map((step) => {
              const checked = Boolean(checkedSteps[step.num])
              return (
                <motion.div
                  key={step.num}
                  whileTap={FLUID_TAP_SUBTLE}
                  transition={FLUID_SPRING}
                  onClick={() => toggleStep(step.num)}
                  className={`spotlight-card flex items-start gap-2.5 cursor-pointer select-none p-3 rounded-xl border transition-all ${
                    checked
                      ? 'bg-[#edf7f6] border-[#12464e]/35 shadow-2xs'
                      : 'bg-white border-[#12464e]/10 hover:border-[#12464e]/30'
                  }`}
                >
                  {checked ? (
                    <CheckSquare weight="fill" className="text-[#12464e] text-lg shrink-0 mt-0.5 relative z-10" />
                  ) : (
                    <Square weight="regular" className="text-slate-400 text-lg shrink-0 mt-0.5 relative z-10" />
                  )}
                  <div className="text-xs text-slate-800 relative z-10">
                    <strong>{step.title}</strong> {step.body}
                  </div>
                </motion.div>
              )
            })}
          </div>
        </div>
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

        <button
          type="button"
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
          className="flex-1 py-2.5 bg-[#12464e] hover:bg-[#0e373e] text-white font-bold rounded-full text-xs flex items-center justify-center gap-2 shadow-[0_10px_24px_-10px_rgba(18,70,78,0.55),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] cursor-pointer"
        >
          <Printer weight="bold" className="text-base text-[#aceba7]" />
          <span>Print Home Instructions</span>
        </button>
      </div>
    </FluidModal>
  )
}
