import { useEffect } from 'react'

/**
 * Lightweight, zero-re-render pointer tracker for `.spotlight-card` hover glow.
 * Replaces the previous 60Hz React-state particle canvas so the clinical portal
 * stays responsive with zero particle memory growth or CPU spikes.
 */
export default function CustomCursor() {
  useEffect(() => {
    if (typeof window === 'undefined') return
    const coarsePointer = window.matchMedia?.('(pointer: coarse)')?.matches
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    if (coarsePointer || reducedMotion) return

    let rafId = null
    let lastEvent = null
    let cachedCard = null
    let cachedRect = null

    const invalidateRect = () => {
      cachedCard = null
      cachedRect = null
    }

    const flush = () => {
      rafId = null
      const e = lastEvent
      if (!e || !(e.target instanceof Element)) return
      const card = e.target.closest('.spotlight-card')
      if (!card) {
        invalidateRect()
        return
      }
      if (card !== cachedCard || !cachedRect) {
        cachedCard = card
        cachedRect = card.getBoundingClientRect()
      }
      card.style.setProperty('--mouse-x', `${e.clientX - cachedRect.left}px`)
      card.style.setProperty('--mouse-y', `${e.clientY - cachedRect.top}px`)
    }

    const handlePointerMove = (e) => {
      lastEvent = e
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flush)
      }
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('scroll', invalidateRect, { passive: true, capture: true })
    window.addEventListener('resize', invalidateRect, { passive: true })
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('scroll', invalidateRect, true)
      window.removeEventListener('resize', invalidateRect)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [])

  return null
}
