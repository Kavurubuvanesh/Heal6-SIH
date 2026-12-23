import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronDown, Check } from 'lucide-react'

/**
 * Portal-matched luxury dropdown replacing native OS <select> elements.
 * Supports string options or { value, label, subtitle? } objects.
 */
export default function ClinicalSelect({
  value,
  onChange,
  options = [],
  placeholder = 'Select an option',
  size = 'md', // 'sm' | 'md'
  disabled = false,
  ariaLabel,
  className = '',
  buttonClassName = ''
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  const [menuCoords, setMenuCoords] = useState(null)
  const highlightedIdxRef = useRef(-1)
  const containerRef = useRef(null)
  const menuRef = useRef(null)

  const updateMenuPosition = useCallback(() => {
    const el = containerRef.current
    if (!el || typeof window === 'undefined') return
    const rect = el.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceAbove = rect.top
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow
    const minWidth = Math.max(rect.width, 148)
    const maxWidth = Math.min(window.innerWidth - 16, 460)
    const clampedLeft = Math.max(8, Math.min(rect.left, window.innerWidth - Math.min(minWidth, maxWidth) - 8))
    setMenuCoords({
      top: rect.bottom + 6,
      bottom: window.innerHeight - rect.top + 6,
      left: clampedLeft,
      minWidth: Math.min(minWidth, maxWidth),
      maxWidth,
      openUpward
    })
  }, [])

  useLayoutEffect(() => {
    if (!isOpen) {
      setMenuCoords(null)
      return
    }
    updateMenuPosition()
    window.addEventListener('resize', updateMenuPosition)
    window.addEventListener('scroll', updateMenuPosition, true)
    return () => {
      window.removeEventListener('resize', updateMenuPosition)
      window.removeEventListener('scroll', updateMenuPosition, true)
    }
  }, [isOpen, updateMenuPosition])

  const normalized = options.map((opt) =>
    typeof opt === 'string' ? { value: opt, label: opt } : opt
  )

  const selectedIndex = normalized.findIndex((o) => o.value === value)
  const selectedOption = normalized[selectedIndex] || null

  useEffect(() => {
    highlightedIdxRef.current = highlightedIdx
  }, [highlightedIdx])

  // Initialize highlight ONLY when dropdown opens (never snap back on hover/keyboard navigation)
  useEffect(() => {
    if (isOpen) {
      const firstEnabled = normalized.findIndex((o) => !o.disabled)
      const initial = selectedIndex >= 0 && !normalized[selectedIndex]?.disabled ? selectedIndex : (firstEnabled >= 0 ? firstEnabled : 0)
      setHighlightedIdx(initial)
      highlightedIdxRef.current = initial
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (e) => {
      const inTrigger = containerRef.current && containerRef.current.contains(e.target)
      const inMenu = menuRef.current && menuRef.current.contains(e.target)
      if (!inTrigger && !inMenu) {
        setIsOpen(false)
      }
    }
    const moveHighlight = (step) => {
      const len = normalized.length
      if (len === 0) return
      setHighlightedIdx((prev) => {
        let next = prev
        for (let i = 0; i < len; i += 1) {
          next = (next + step + len) % len
          if (!normalized[next]?.disabled) break
        }
        highlightedIdxRef.current = next
        return next
      })
    }
    const handleKeyDown = (e) => {
      if (normalized.length === 0) return
      if (e.key === 'Escape') {
        setIsOpen(false)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        moveHighlight(1)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        moveHighlight(-1)
      } else if (e.key === 'Enter') {
        const idx = highlightedIdxRef.current
        if (idx >= 0 && normalized[idx] && !normalized[idx].disabled) {
          e.preventDefault()
          onChange && onChange(normalized[idx].value)
          setIsOpen(false)
        }
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, normalized.length])

  const hasCustomWidth = /\b(?:[a-z0-9-]+:)?w-/.test(className)
  const hasCustomRadius = /\b(?:[a-z0-9-]+:)?rounded(?:-|\b)/.test(buttonClassName)
  const paddingClass = `${size === 'sm' ? 'px-3 py-1.5' : 'px-3.5 py-2.5'} ${hasCustomRadius ? '' : 'rounded-xl'}`.trim()

  return (
    <div ref={containerRef} className={`relative ${hasCustomWidth ? '' : 'w-full'} ${className}`.trim()}>
      {/* Trigger Button */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!disabled) setIsOpen((prev) => !prev)
        }}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`w-full flex items-center justify-between gap-2 text-left text-xs font-semibold transition-all cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed border bg-white dark:bg-[#131d17] text-slate-900 dark:text-slate-100 ${paddingClass} ${
          isOpen
            ? 'border-[#12464e] dark:border-[#aceba7] ring-2 ring-[#aceba7]/35 shadow-xs'
            : 'border-slate-200 dark:border-[#223229] hover:border-[#12464e]/40 dark:hover:border-[#aceba7]/40'
        } ${buttonClassName}`}
      >
        <span className="truncate">
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-[#12464e]/70 dark:text-[#aceba7]/80 transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {/* Floating Glassmorphic Options Panel (Portaled above all cards & modals) */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {isOpen && menuCoords && (
            <motion.div
              ref={menuRef}
              role="listbox"
              initial={{ opacity: 0, y: menuCoords.openUpward ? 6 : -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: menuCoords.openUpward ? 4 : -4, scale: 0.98 }}
              transition={{ duration: 0.14, ease: 'easeOut' }}
              style={{
                position: 'fixed',
                top: menuCoords.openUpward ? undefined : menuCoords.top,
                bottom: menuCoords.openUpward ? menuCoords.bottom : undefined,
                left: menuCoords.left,
                minWidth: menuCoords.minWidth,
                maxWidth: menuCoords.maxWidth,
                zIndex: 130
              }}
              className="rounded-2xl bg-white/98 dark:bg-[#111914]/98 backdrop-blur-2xl border border-[#12464e]/15 dark:border-[#24362c] shadow-[0_18px_42px_-12px_rgba(18,70,78,0.28)] p-1.5 max-h-64 overflow-y-auto"
            >
              {normalized.map((opt, idx) => {
                const isSelected = opt.value === value
                const isHighlighted = idx === highlightedIdx && !opt.disabled

                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    disabled={Boolean(opt.disabled)}
                    aria-selected={isSelected}
                    onMouseEnter={() => {
                      if (!opt.disabled) setHighlightedIdx(idx)
                    }}
                    onClick={() => {
                      if (opt.disabled) return
                      onChange && onChange(opt.value)
                      setIsOpen(false)
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left transition-colors ${
                      opt.disabled
                        ? 'opacity-45 cursor-not-allowed text-slate-400'
                        : isSelected
                        ? 'bg-[#12464e]/10 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] cursor-pointer'
                        : isHighlighted
                        ? 'bg-[#f2f8f5] dark:bg-[#18261e] text-[#12464e] dark:text-white cursor-pointer'
                        : 'text-slate-700 dark:text-slate-200 cursor-pointer'
                    }`}
                  >
                    <div className="flex flex-col min-w-0">
                      <span className={`text-xs whitespace-nowrap ${isSelected ? 'font-bold' : 'font-semibold'}`}>
                        {opt.label}
                      </span>
                      {opt.subtitle && (
                        <span
                          className={`text-[10.5px] truncate mt-0.5 ${
                            isSelected
                              ? 'text-[#12464e]/70 dark:text-[#aceba7]/75'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {opt.subtitle}
                        </span>
                      )}
                    </div>

                    {isSelected && (
                      <span className={`${size === 'sm' ? 'w-4 h-4' : 'w-5 h-5'} rounded-full bg-[#12464e] dark:bg-[#aceba7] text-white dark:text-[#0e120f] flex items-center justify-center shrink-0`}>
                        <Check className={size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3'} strokeWidth={2.75} />
                      </span>
                    )}
                  </button>
                )
              })}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  )
}
