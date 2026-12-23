import React from 'react'
import { motion } from 'framer-motion'
import { FLUID_SPRING, FLUID_TAP_SUBTLE } from '../../theme/fluidTokens'

/**
 * GlassCard — Layered Apple Fluid Clinical container primitive.
 * Matched 1:1 with the Doctor Command Center web portal.
 */
export default function GlassCard({
  children,
  variant = 'glass',
  radius = 'card',
  interactive = false,
  spotlight = false,
  className = '',
  as = 'div',
  onClick,
  ...rest
}) {
  const surfaceClass =
    variant === 'clinical'
      ? 'fluid-clinical-surface'
      : variant === 'elevated'
        ? 'fluid-glass-elevated'
        : 'fluid-glass'

  const radiusClass =
    radius === 'sheet'
      ? 'rounded-[24px]'
      : radius === 'pill'
        ? 'rounded-full'
        : radius === 'md'
          ? 'rounded-2xl'
          : 'rounded-[20px]'

  const spotlightClass = spotlight ? 'spotlight-card' : ''
  const combinedClass = `${surfaceClass} ${radiusClass} ${spotlightClass} ${className}`.trim()

  if (interactive) {
    const MotionTag = motion[as] || motion.div
    return (
      <MotionTag
        whileTap={FLUID_TAP_SUBTLE}
        transition={FLUID_SPRING}
        onClick={onClick}
        className={`${combinedClass} cursor-pointer transition-shadow duration-200 hover:shadow-[0_22px_50px_-14px_rgba(15,42,54,0.16)]`}
        {...rest}
      >
        {children}
      </MotionTag>
    )
  }

  const Tag = as
  return (
    <Tag onClick={onClick} className={combinedClass} {...rest}>
      {children}
    </Tag>
  )
}
