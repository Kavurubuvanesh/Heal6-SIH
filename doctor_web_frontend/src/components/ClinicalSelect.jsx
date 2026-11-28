import React, { useState, useRef, useEffect } from 'react'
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
  className = '',
  buttonClassName = ''
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  const highlightedIdxRef = useRef(-1)
  const containerRef = useRef(null)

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
      const initial = selectedIndex >= 0 ? selectedIndex : 0
      setHighlightedIdx(initial)
      highlightedIdxRef.current = initial
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false)
      }
    }
    const handleKeyDown = (e) => {
      if (normalized.length === 0) return
      if (e.key === 'Escape') {
        setIsOpen(false)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setHighlightedIdx((prev) => {
          const next = (prev + 1) % normalized.length
          highlightedIdxRef.current = next
          return next
        })
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setHighlightedIdx((prev) => {
          const next = (prev - 1 + normalized.length) % normalized.length
          highlightedIdxRef.current = next
          return next
        })
      } else if (e.key === 'Enter') {
        const idx = highlightedIdxRef.current
        if (idx >= 0 && normalized[idx]) {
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

  const paddingClass = size === 'sm' ? 'px-2.5 py-1.5 rounded-xl' : 'px-3.5 py-2.5 rounded-xl'

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`w-full flex items-center justify-between gap-2 text-left text-xs font-semibold transition-all cursor-pointer border bg-white dark:bg-[#131d17] text-slate-900 dark:text-slate-100 ${paddingClass} ${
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

      {/* Floating Glassmorphic Options Panel */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            role="listbox"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            className="absolute right-0 mt-1.5 z-50 min-w-[max(100%,148px)] w-max max-w-[min(90vw,460px)] rounded-2xl bg-white/98 dark:bg-[#111914]/98 backdrop-blur-2xl border border-[#12464e]/15 dark:border-[#24362c] shadow-[0_18px_42px_-12px_rgba(18,70,78,0.24)] p-1.5 max-h-64 overflow-y-auto"
          >
            {normalized.map((opt, idx) => {
              const isSelected = opt.value === value
              const isHighlighted = idx === highlightedIdx

              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => {
                    onChange && onChange(opt.value)
                    setIsOpen(false)
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#12464e]/10 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]'
                      : isHighlighted
                      ? 'bg-[#f2f8f5] dark:bg-[#18261e] text-[#12464e] dark:text-white'
                      : 'text-slate-700 dark:text-slate-200'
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
      </AnimatePresence>
    </div>
  )
}
