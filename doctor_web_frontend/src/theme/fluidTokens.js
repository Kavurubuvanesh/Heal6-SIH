/**
 * Apple Fluid Clinical Design System — Centralized Motion & Status Tokens
 * Shared across Doctor Command Center web views, navigation chrome, and modals.
 */

export const FLUID_SPRING = {
  type: 'spring',
  stiffness: 350,
  damping: 30,
  mass: 1,
}

export const FLUID_SPRING_SNAPPY = {
  type: 'spring',
  stiffness: 380,
  damping: 32,
  mass: 1,
}

export const FLUID_SHEET_SPRING = {
  type: 'spring',
  stiffness: 330,
  damping: 30,
  mass: 1,
}

export const FLUID_TAP = {
  scale: 0.97,
}

export const FLUID_TAP_SUBTLE = {
  scale: 0.985,
}

export const FLUID_BACKDROP_TRANSITION = {
  duration: 0.22,
  ease: [0.22, 1, 0.36, 1],
}

export const STAGGER_CONTAINER = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.035,
      delayChildren: 0.02,
    },
  },
}

export const STAGGER_ITEM = {
  hidden: { opacity: 0, y: 10, scale: 0.99 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: FLUID_SPRING,
  },
}

/**
 * Returns a capped spring stagger transition so long clinical queues remain instant.
 */
export function cappedItemTransition(index = 0) {
  return {
    ...FLUID_SPRING,
    delay: Math.min(index * 0.025, 0.24),
  }
}

/**
 * WCAG AA semantic status tones against both frosted light glass and solid clinical surfaces.
 */
export const CLINICAL_STATUS_TONES = {
  low: {
    bg: 'bg-emerald-50/95',
    border: 'border-emerald-200/90',
    text: 'text-emerald-800',
    dot: 'bg-emerald-600',
  },
  moderate: {
    bg: 'bg-amber-50/95',
    border: 'border-amber-300/80',
    text: 'text-amber-800',
    dot: 'bg-amber-600',
  },
  critical: {
    bg: 'bg-rose-50/95',
    border: 'border-rose-300/80',
    text: 'text-rose-800',
    dot: 'bg-rose-600',
  },
  info: {
    bg: 'bg-sky-50/95',
    border: 'border-sky-200/90',
    text: 'text-sky-800',
    dot: 'bg-sky-600',
  },
  accent: {
    bg: 'bg-[#e8f3f4]/95',
    border: 'border-[#12464e]/20',
    text: 'text-[#0f4149]',
    dot: 'bg-[#12464e]',
  },
  neutral: {
    bg: 'bg-slate-100/95',
    border: 'border-slate-200/90',
    text: 'text-slate-700',
    dot: 'bg-slate-500',
  },
}
