import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { FLUID_BACKDROP_TRANSITION, FLUID_SHEET_SPRING } from '../../theme/fluidTokens'

/**
 * FluidModal — Animated modal/sheet presentation with backdrop blur ramp-in
 * and Apple-style spring scale/translate entrance. Preserves solid high-contrast
 * clinical body legibility and print layout hooks.
 */
export default function FluidModal({
  isOpen,
  onClose,
  children,
  maxWidthClass = 'max-w-lg',
  zIndexClass = 'z-[100]',
  ariaLabel = 'Modal dialog',
  backdropClassName = '',
  panelClassName = '',
  dismissOnBackdrop = true,
  closeOnEsc = true,
}) {
  useEffect(() => {
    if (!isOpen || !closeOnEsc || !onClose) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, closeOnEsc, onClose])

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [isOpen])

  const modalTree = (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={FLUID_BACKDROP_TRANSITION}
          onClick={dismissOnBackdrop ? onClose : undefined}
          className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-4 overflow-y-auto fluid-modal-backdrop ${backdropClassName}`.trim()}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={FLUID_SHEET_SPRING}
            onClick={(e) => e.stopPropagation()}
            className={`w-full ${maxWidthClass} rounded-[24px] fluid-clinical-surface border border-white/70 shadow-[0_32px_80px_-18px_rgba(12,34,44,0.34),0_4px_16px_-4px_rgba(12,34,44,0.12)] overflow-hidden relative ${panelClassName}`.trim()}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )

  return typeof document !== 'undefined' ? createPortal(modalTree, document.body) : modalTree
}
