import React from 'react'
import { CLINICAL_STATUS_TONES } from '../../theme/fluidTokens'

/**
 * MetricBadge — WCAG AA clinical status or numeric pill with enforced tabular-nums.
 * Matched 1:1 with the Doctor Command Center web portal.
 */
export default function MetricBadge({
  children,
  tone = 'neutral',
  dot = false,
  pulse = false,
  className = '',
  title,
}) {
  const palette = CLINICAL_STATUS_TONES[tone] || CLINICAL_STATUS_TONES.neutral
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border fluid-metric shrink-0 ${palette.bg} ${palette.border} ${palette.text} ${className}`.trim()}
    >
      {dot && (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${palette.dot} ${pulse ? 'animate-pulse' : ''}`}
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  )
}
