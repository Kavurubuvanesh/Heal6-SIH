import React from 'react'
import { motion } from 'framer-motion'
import { FLUID_SPRING, FLUID_TAP } from '../../theme/fluidTokens'

/**
 * FluidTabs — Segmented control / filter pill bar with shared-element spring morphing indicator.
 * Matched 1:1 with the Doctor Command Center web portal.
 */
export default function FluidTabs({
  tabs = [],
  activeId,
  onChange,
  layoutId = 'fluid-tab-pill',
  tone = 'teal',
  size = 'md',
  className = '',
  fullWidth = false,
  ariaLabel = 'Filter options',
}) {
  const trackClass =
    tone === 'mint-dark'
      ? 'bg-[#092b30]/60 ring-1 ring-inset ring-white/15'
      : 'bg-[#12464e]/[0.07] ring-1 ring-inset ring-[#12464e]/[0.09]'

  const activeBgClass =
    tone === 'mint-dark'
      ? 'bg-[#aceba7] shadow-[0_4px_14px_-4px_rgba(172,235,167,0.55),inset_0_1px_0_rgba(255,255,255,0.45)]'
      : tone === 'light'
      ? 'bg-white shadow-[0_2px_10px_rgba(15,42,54,0.12),inset_0_1px_0_rgba(255,255,255,0.9)]'
      : 'bg-[#12464e] shadow-[0_4px_12px_-4px_rgba(18,70,78,0.45),inset_0_1px_0_rgba(255,255,255,0.2)]'

  const activeTextClass =
    tone === 'mint-dark'
      ? 'text-[#0f3d44]'
      : tone === 'light'
      ? 'text-[#0f4149]'
      : 'text-white'
  const inactiveTextClass =
    tone === 'mint-dark'
      ? 'text-white/80 hover:text-white'
      : 'text-slate-600 hover:text-[#12464e]'

  const padClass = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-1 p-1 rounded-full ${trackClass} ${className}`.trim()}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId
        const Icon = tab.icon
        return (
          <motion.button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            whileTap={FLUID_TAP}
            onClick={() => onChange?.(tab.id)}
            className={`relative ${fullWidth ? 'flex-1 justify-center' : ''} ${padClass} rounded-full font-bold transition-colors cursor-pointer whitespace-nowrap select-none inline-flex items-center gap-1.5 ${
              isActive ? activeTextClass : inactiveTextClass
            }`}
          >
            {isActive && (
              <motion.span
                layoutId={layoutId}
                transition={FLUID_SPRING}
                className={`absolute inset-0 rounded-full ${activeBgClass}`}
                aria-hidden="true"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {Icon && <Icon weight="bold" className="w-3.5 h-3.5 shrink-0" />}
              <span>{tab.label}</span>
              {tab.count !== undefined && tab.count !== null && (
                <span
                  className={`fluid-metric text-[11px] font-extrabold px-1.5 py-0.2 rounded-full ${
                    isActive
                      ? tone === 'mint-dark'
                        ? 'bg-[#0f3d44]/15 text-[#0f3d44]'
                        : tone === 'light'
                        ? 'bg-[#12464e]/10 text-[#0f4149]'
                        : 'bg-white/18 text-white'
                      : tone === 'mint-dark'
                      ? 'bg-white/12 text-white/90'
                      : 'bg-slate-900/[0.06] text-slate-600'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </span>
          </motion.button>
        )
      })}
    </div>
  )
}
