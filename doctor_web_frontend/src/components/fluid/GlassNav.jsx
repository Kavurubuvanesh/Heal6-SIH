import React from 'react'

/**
 * GlassNav — Translucent frosted navigation shell (sidebar rail or sticky command header).
 * Provides Apple-inspired blur + saturation + specular edge separator without affecting inner contrast.
 */
export default function GlassNav({
  children,
  as = 'nav',
  position = 'sidebar',
  className = '',
  ...rest
}) {
  const chromeClass =
    position === 'header'
      ? 'fluid-glass-elevated border border-white/80 shadow-[0_18px_44px_-16px_rgba(12,46,58,0.16),inset_0_1.5px_0_rgba(255,255,255,0.96)]'
      : position === 'bar'
        ? 'fluid-glass-elevated border border-white/80 shadow-[0_14px_34px_-12px_rgba(12,46,58,0.16),inset_0_1.5px_0_rgba(255,255,255,0.96)]'
        : 'fluid-glass-elevated border border-white/80 shadow-[0_24px_56px_-18px_rgba(12,46,58,0.20),inset_0_1.5px_0_rgba(255,255,255,0.96)]'

  const Tag = as
  return (
    <Tag className={`${chromeClass} ${className}`.trim()} {...rest}>
      {children}
    </Tag>
  )
}
