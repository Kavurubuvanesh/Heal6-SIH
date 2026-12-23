import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { Calendar, ChevronLeft, ChevronRight, ChevronDown, X } from 'lucide-react'
import { FLUID_SPRING_SNAPPY } from '../theme/fluidTokens'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
]
const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
]
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

function toIsoDate(year, monthIdx, day) {
  const m = String(monthIdx + 1).padStart(2, '0')
  const d = String(day).padStart(2, '0')
  return `${year}-${m}-${d}`
}

function getTodayIso() {
  const now = new Date()
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate())
}

function parseIsoParts(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return null
  return { year: y, month: m - 1, day: d }
}

function formatDisplayDate(iso) {
  const p = parseIsoParts(iso)
  if (!p) return ''
  return `${String(p.day).padStart(2, '0')} ${MONTH_SHORT[p.month]} ${p.year}`
}

function buildCalendarCells(viewYear, viewMonth) {
  const firstDay = new Date(viewYear, viewMonth, 1).getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const prevDays = new Date(viewYear, viewMonth, 0).getDate()

  const cells = []
  for (let i = firstDay - 1; i >= 0; i--) {
    const day = prevDays - i
    const prevDate = new Date(viewYear, viewMonth - 1, day)
    cells.push({
      iso: toIsoDate(prevDate.getFullYear(), prevDate.getMonth(), prevDate.getDate()),
      day,
      inMonth: false
    })
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      iso: toIsoDate(viewYear, viewMonth, d),
      day: d,
      inMonth: true
    })
  }
  let nextDay = 1
  while (cells.length < 42) {
    const nextDate = new Date(viewYear, viewMonth + 1, nextDay)
    cells.push({
      iso: toIsoDate(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate()),
      day: nextDay,
      inMonth: false
    })
    nextDay += 1
  }
  return cells
}

/**
 * Apple Fluid / Liquid Glass calendar date picker replacing native OS <input type="date">.
 * Preserves the exact ISO "YYYY-MM-DD" value contract and portals to document.body above modals.
 */
export default function ClinicalDatePicker({
  value = '',
  onChange,
  min = '',
  max = '',
  required = false,
  clearable = false,
  disabled = false,
  placeholder = 'Select date',
  size = 'md', // 'sm' | 'md'
  className = '',
  buttonClassName = '',
  ariaLabel = 'Choose date'
}) {
  const todayIso = useMemo(() => getTodayIso(), [])
  const [isOpen, setIsOpen] = useState(false)
  const [showMonthPicker, setShowMonthPicker] = useState(false)
  const [coords, setCoords] = useState(null)

  const initialParts = parseIsoParts(value) || parseIsoParts(todayIso)
  const [viewYear, setViewYear] = useState(initialParts.year)
  const [viewMonth, setViewMonth] = useState(initialParts.month)

  const triggerRef = useRef(null)
  const popoverRef = useRef(null)

  const syncViewToValue = useCallback(() => {
    const parts = parseIsoParts(value) || parseIsoParts(min) || parseIsoParts(todayIso)
    if (parts) {
      setViewYear(parts.year)
      setViewMonth(parts.month)
    }
    setShowMonthPicker(false)
  }, [value, min, todayIso])

  const updatePosition = useCallback(() => {
    const el = triggerRef.current
    if (!el || typeof window === 'undefined') return
    const rect = el.getBoundingClientRect()
    const popWidth = 292
    const popHeight = 344
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceAbove = rect.top
    const openUpward = spaceBelow < popHeight && spaceAbove > spaceBelow
    const clampedLeft = Math.max(8, Math.min(rect.left, window.innerWidth - popWidth - 8))
    setCoords({
      top: Math.max(8, rect.bottom + 8),
      bottom: Math.max(8, window.innerHeight - rect.top + 8),
      left: clampedLeft,
      openUpward
    })
  }, [])

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null)
      return
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [isOpen, updatePosition])

  useEffect(() => {
    if (!isOpen) return
    const handleOutside = (e) => {
      const inTrigger = triggerRef.current && triggerRef.current.contains(e.target)
      const inPopover = popoverRef.current && popoverRef.current.contains(e.target)
      if (!inTrigger && !inPopover) {
        setIsOpen(false)
      }
    }
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleKey, true)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleKey, true)
    }
  }, [isOpen])

  const cells = useMemo(() => buildCalendarCells(viewYear, viewMonth), [viewYear, viewMonth])

  const isDisabledIso = (iso) => {
    if (min && iso < min) return true
    if (max && iso > max) return true
    return false
  }

  const todayDisabled = isDisabledIso(todayIso)

  const handleToggle = () => {
    if (disabled) return
    if (!isOpen) syncViewToValue()
    setIsOpen((prev) => !prev)
  }

  const handleStepMonth = (delta) => {
    const next = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth())
  }

  const handleSelectIso = (iso) => {
    if (isDisabledIso(iso)) return
    onChange?.(iso)
    setIsOpen(false)
  }

  const handleClear = (e) => {
    e?.stopPropagation?.()
    onChange?.('')
    setIsOpen(false)
  }

  const displayText = formatDisplayDate(value)
  const padClass = size === 'sm' ? 'px-2.5 py-1.5 rounded-xl text-[11px]' : 'px-3.5 py-2.5 rounded-xl text-xs'

  return (
    <div ref={triggerRef} className={`relative w-full ${className}`}>
      {required && (
        <input
          type="text"
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value || ''}
          onChange={() => {}}
          className="sr-only pointer-events-none"
        />
      )}

      <button
        type="button"
        disabled={disabled}
        onClick={handleToggle}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={`w-full flex items-center justify-between gap-2 text-left font-semibold transition-all cursor-pointer border bg-white/90 text-slate-900 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] disabled:opacity-50 disabled:cursor-not-allowed ${padClass} ${
          isOpen
            ? 'border-[#12464e] ring-2 ring-[#aceba7]/50 bg-white'
            : 'border-slate-200/90 hover:border-[#12464e]/40 hover:bg-white'
        } ${buttonClassName}`}
      >
        <span className={`fluid-metric truncate ${displayText ? 'text-slate-900 font-bold' : 'text-slate-400 font-medium'}`}>
          {displayText || placeholder}
        </span>

        <span className="flex items-center gap-1 shrink-0">
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear selected date"
              onClick={handleClear}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') handleClear(e)
              }}
              className="p-0.5 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <Calendar className={`${size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-[#12464e]/80`} />
        </span>
      </button>

      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {isOpen && coords && (
            <motion.div
              ref={popoverRef}
              role="dialog"
              aria-label={ariaLabel}
              initial={{ opacity: 0, y: coords.openUpward ? 8 : -8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: coords.openUpward ? 6 : -6, scale: 0.97 }}
              transition={FLUID_SPRING_SNAPPY}
              style={{
                position: 'fixed',
                top: coords.openUpward ? undefined : coords.top,
                bottom: coords.openUpward ? coords.bottom : undefined,
                left: coords.left,
                width: 292,
                zIndex: 135
              }}
              className="rounded-[24px] bg-white/95 backdrop-blur-2xl border border-white/90 shadow-[0_28px_64px_-18px_rgba(12,46,58,0.28),0_4px_16px_-4px_rgba(12,46,58,0.08),inset_0_1.5px_0_rgba(255,255,255,0.96)] p-3.5 select-none text-slate-900"
            >
              {/* Header: Month/Year dropdown toggle + Month steppers */}
              <div className="flex items-center justify-between gap-2 pb-3 mb-2.5 border-b border-[#12464e]/10">
                <button
                  type="button"
                  onClick={() => setShowMonthPicker((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#12464e]/[0.06] hover:bg-[#12464e]/[0.12] text-[#12464e] text-xs font-extrabold tracking-tight transition-colors cursor-pointer"
                >
                  <span className="fluid-metric">
                    {MONTH_NAMES[viewMonth]} {viewYear}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${showMonthPicker ? 'rotate-180' : ''}`}
                  />
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Previous month"
                    onClick={() => (showMonthPicker ? setViewYear((y) => y - 1) : handleStepMonth(-1))}
                    className="w-8 h-8 rounded-full flex items-center justify-center bg-white/80 hover:bg-[#12464e]/10 text-[#12464e] border border-[#12464e]/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] transition-all active:scale-95 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next month"
                    onClick={() => (showMonthPicker ? setViewYear((y) => y + 1) : handleStepMonth(1))}
                    className="w-8 h-8 rounded-full flex items-center justify-center bg-white/80 hover:bg-[#12464e]/10 text-[#12464e] border border-[#12464e]/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] transition-all active:scale-95 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {showMonthPicker ? (
                <div className="grid grid-cols-3 gap-2 py-2">
                  {MONTH_SHORT.map((label, idx) => {
                    const active = idx === viewMonth
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          setViewMonth(idx)
                          setShowMonthPicker(false)
                        }}
                        className={`py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-95 ${
                          active
                            ? 'bg-[#12464e] text-white shadow-[0_6px_16px_-6px_rgba(18,70,78,0.6),inset_0_1px_0_rgba(255,255,255,0.22)]'
                            : 'text-slate-700 hover:bg-[#12464e]/10 hover:text-[#12464e]'
                        }`}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <>
                  {/* Weekday row */}
                  <div className="grid grid-cols-7 gap-1 mb-1">
                    {WEEKDAYS.map((wd) => (
                      <div
                        key={wd}
                        className="h-7 flex items-center justify-center text-[11px] font-bold uppercase tracking-wider text-slate-400"
                      >
                        {wd}
                      </div>
                    ))}
                  </div>

                  {/* Day matrix */}
                  <div className="grid grid-cols-7 gap-1">
                    {cells.map((cell) => {
                      const isSelected = value === cell.iso
                      const isToday = todayIso === cell.iso
                      const cellDisabled = isDisabledIso(cell.iso)

                      let btnClass = 'text-slate-800 hover:bg-[#12464e]/10 hover:text-[#12464e] font-semibold'
                      if (isSelected) {
                        btnClass =
                          'bg-[#12464e] text-white font-extrabold shadow-[0_6px_16px_-6px_rgba(18,70,78,0.6),inset_0_1px_0_rgba(255,255,255,0.22)]'
                      } else if (cellDisabled) {
                        btnClass = 'text-slate-300 cursor-not-allowed font-medium'
                      } else if (isToday) {
                        btnClass = 'bg-[#aceba7]/30 text-[#12464e] font-extrabold ring-1 ring-[#12464e]/25 hover:bg-[#aceba7]/45'
                      } else if (!cell.inMonth) {
                        btnClass = 'text-slate-400 hover:bg-slate-100 font-medium'
                      }

                      return (
                        <button
                          key={cell.iso}
                          type="button"
                          disabled={cellDisabled}
                          aria-label={formatDisplayDate(cell.iso)}
                          aria-pressed={isSelected}
                          onClick={() => handleSelectIso(cell.iso)}
                          className={`relative h-9 rounded-xl text-xs fluid-metric flex items-center justify-center transition-all active:scale-95 ${
                            cellDisabled ? '' : 'cursor-pointer'
                          } ${btnClass}`}
                        >
                          <span>{cell.day}</span>
                          {isToday && !isSelected && (
                            <span className="absolute bottom-1 w-1 h-1 rounded-full bg-[#12464e]" />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}

              {/* Footer */}
              <div className="flex items-center justify-between gap-2 pt-3 mt-2.5 border-t border-[#12464e]/10">
                {clearable ? (
                  <button
                    type="button"
                    disabled={!value}
                    onClick={handleClear}
                    className="px-3 py-1 rounded-full text-xs font-bold text-slate-500 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                ) : (
                  <span className="text-[11px] font-medium text-slate-400 pl-1">
                    {displayText || 'Pick a date'}
                  </span>
                )}

                <button
                  type="button"
                  disabled={todayDisabled}
                  onClick={() => handleSelectIso(todayIso)}
                  className="px-3 py-1 rounded-full bg-[#12464e]/8 hover:bg-[#12464e]/15 text-[#12464e] text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  Today
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  )
}
