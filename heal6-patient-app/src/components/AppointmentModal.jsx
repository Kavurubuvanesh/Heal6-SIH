import React, { useState } from 'react'
import ClinicalDatePicker from './ClinicalDatePicker'
import ClinicalSelect from './ClinicalSelect'
import { FluidModal, MetricBadge } from './fluid'
import {
  CalendarCheck,
  X,
  Clock,
  CheckCircle,
  WarningCircle,
  CalendarPlus,
  Info
} from '@phosphor-icons/react'

function parseIcsWindow(preferredDate, preferredTime, timeText) {
  const dateMatch = String(preferredDate || timeText || '').match(/(\d{4})-(\d{2})-(\d{2})/)
  const now = new Date()
  let year = now.getFullYear()
  let month = now.getMonth()
  let day = now.getDate() + 1
  if (dateMatch) {
    year = Number(dateMatch[1])
    month = Number(dateMatch[2]) - 1
    day = Number(dateMatch[3])
  }
  let hours = 10
  let minutes = 0
  const timeMatch = String(preferredTime || timeText || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i)
  if (timeMatch) {
    hours = Number(timeMatch[1])
    minutes = Number(timeMatch[2])
    const meridiem = (timeMatch[3] || '').toUpperCase()
    if (meridiem === 'PM' && hours < 12) hours += 12
    if (meridiem === 'AM' && hours === 12) hours = 0
  }
  const start = new Date(year, month, day, hours, minutes, 0)
  const end = new Date(start.getTime() + 45 * 60 * 1000)
  const fmt = (d) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}T${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}00Z`
  return { dtStamp: fmt(new Date()), dtStart: fmt(start), dtEnd: fmt(end) }
}

function getStatusTone(status) {
  const s = String(status || 'REQUESTED').toUpperCase()
  if (s === 'CONFIRMED') return 'low'
  if (s === 'RESCHEDULED') return 'info'
  if (s === 'COMPLETED') return 'accent'
  if (s === 'CANCELLED') return 'critical'
  return 'moderate'
}

function getTodayLocalIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function AppointmentModal({ isOpen, onClose, data, appointment, appointments = [], onCancelAppointment, onRescheduleAppointment }) {
  const todayIso = getTodayLocalIso()
  const [toast, setToast] = useState(null) // { type: 'success' | 'error', text: string }
  const [cancellingId, setCancellingId] = useState(null)
  const [confirmCancelId, setConfirmCancelId] = useState(null)
  const [reschedId, setReschedId] = useState(null)
  const [reschedDate, setReschedDate] = useState(todayIso)
  const [reschedTime, setReschedTime] = useState('10:00 AM')
  const [reschedSaving, setReschedSaving] = useState(false)

  const activeList = appointments.length > 0
    ? appointments
    : (appointment ? [appointment] : [])

  const showToast = (type, text) => {
    setToast({ type, text })
    setTimeout(() => setToast(null), 4000)
  }

  const downloadIcsCalendar = (appt) => {
    if (!appt) return
    const { dtStamp, dtStart, dtEnd } = parseIcsWindow(appt.preferredDate, appt.preferredTime, appt.timeText)
    const icsStatus = String(appt.status || '').toUpperCase() === 'CONFIRMED' ? 'CONFIRMED' : 'TENTATIVE'
    const icsData = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Heal6 Health//Diabetic Foot Care Consultation//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      `UID:${appt.id || appt.rawId}@heal6.health`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      `SUMMARY:Heal6 Clinic Consultation: ${appt.title || appt.reason || 'Diabetic Foot Review'}`,
      `DESCRIPTION:Diabetic Foot screening consultation (${appt.provider || 'Clinic'}). Patient: ${data?.name || 'Patient'}.`,
      'LOCATION:Diabetic Foot & Podiatry Clinic',
      `STATUS:${icsStatus}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n')

    const blob = new Blob([icsData], { type: 'text/calendar;charset=utf-8' })
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', `Heal6_Appointment_${appt.id || appt.rawId}.ics`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.URL.revokeObjectURL(url)
    showToast('success', 'Calendar reminder (.ics) with date & time downloaded!')
  }

  const handleCancel = async (rawId) => {
    if (!onCancelAppointment || !rawId) return
    setCancellingId(rawId)
    try {
      await onCancelAppointment(rawId)
      setConfirmCancelId(null)
      showToast('success', 'Appointment request cancelled.')
    } catch (err) {
      showToast('error', err?.message || 'Could not cancel appointment. Please check your connection and try again.')
    } finally {
      setCancellingId(null)
    }
  }

  const handleReschedule = async (rawId) => {
    if (!onRescheduleAppointment || !rawId) return
    if (!reschedDate || reschedDate < todayIso) {
      showToast('error', 'Choose today or a future date when rescheduling.')
      return
    }
    setReschedSaving(true)
    try {
      await onRescheduleAppointment(rawId, { preferredDate: reschedDate, preferredTime: reschedTime })
      setReschedId(null)
      showToast('success', `Appointment rescheduled to ${reschedDate} at ${reschedTime}.`)
    } catch (err) {
      showToast('error', err?.message || 'Could not reschedule appointment. Please try again.')
    } finally {
      setReschedSaving(false)
    }
  }

  return (
    <FluidModal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      ariaLabel="Clinic Appointment Status"
      backdropClassName="no-print"
      panelClassName="rounded-[28px] max-h-[90vh] flex flex-col bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900"
    >
      {/* Deep Teal Signature Header (matched to Doctor Portal screenshots) */}
      <div className="bg-[#12464e] px-6 py-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-white/12 border border-white/15 text-[#aceba7] flex items-center justify-center shrink-0">
            <CalendarCheck weight="bold" className="text-xl" />
          </div>
          <div className="min-w-0">
            <h3 className="font-extrabold text-[15.5px] text-white tracking-[-0.015em] leading-snug">Clinic Appointment Status</h3>
            <p className="text-[12px] text-[#cfe5e2]/85 font-medium mt-0.5 fluid-metric">
              {activeList.length > 0
                ? `${activeList.length} appointment record(s) · Latest Ref: ${activeList[0].id}`
                : 'No active request in this session'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors text-white/85 hover:text-white fluid-pressable cursor-pointer shrink-0"
        >
          <X weight="bold" className="text-base" />
        </button>
      </div>

      {/* Modal Body */}
      <div className="p-6 overflow-y-auto space-y-5 bg-gradient-to-b from-[#f8fcfb] via-[#fbfefd] to-white">
        {toast && (
          <div className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 border animate-fade-in ${
            toast.type === 'error'
              ? 'bg-rose-50 text-rose-800 border-rose-300'
              : 'bg-emerald-50 text-emerald-800 border-emerald-300'
          }`}>
            {toast.type === 'error' ? (
              <WarningCircle weight="fill" className="text-lg shrink-0 text-rose-600" />
            ) : (
              <CheckCircle weight="fill" className="text-lg shrink-0 text-emerald-600" />
            )}
            <span>{toast.text}</span>
          </div>
        )}

        {activeList.length === 0 ? (
          <div className="p-6 rounded-2xl bg-white/85 border border-dashed border-[#12464e]/18 text-center space-y-2.5">
            <div className="w-12 h-12 rounded-2xl bg-[#edf7f6] text-[#12464e]/55 flex items-center justify-center mx-auto">
              <CalendarCheck weight="duotone" className="text-3xl" />
            </div>
            <p className="text-sm font-extrabold text-[#0f3d44]">No Clinic Appointment Requested Yet</p>
            <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto">
              Use the <strong>Request Clinic Consultation</strong> button on your screening report to submit a visit request directly to the clinic&apos;s Doctor Portal.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {activeList.map((appt) => {
              const rawId = appt.rawId ?? (typeof appt.id === 'number' ? appt.id : Number(String(appt.id || '').replace(/^APPT-/i, '')) || null)
              const statusUpper = String(appt.status || 'REQUESTED').toUpperCase()
              const isCancelled = statusUpper === 'CANCELLED'
              const isCompleted = statusUpper === 'COMPLETED'
              const timeLine = appt.timeText || `${appt.preferredDate || 'TBD'}${appt.preferredTime ? ` at ${appt.preferredTime}` : ''}`
              return (
                <div key={appt.id || rawId} className="spotlight-card space-y-3 p-4.5 rounded-2xl border bg-white border-[#12464e]/12 shadow-[0_8px_22px_-12px_rgba(15,42,54,0.12)]">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 relative z-10">
                    <div>
                      <p className="font-extrabold text-sm text-slate-900">{appt.title || appt.reason || 'Clinic Consultation'}</p>
                      {appt.provider && <p className="text-xs text-slate-500 mt-0.5">{appt.provider}</p>}
                      <p className="text-xs font-bold mt-1.5 flex items-center gap-1.5 text-[#12464e] fluid-metric">
                        <Clock weight="bold" className="text-sm" />
                        <span>{timeLine}</span>
                      </p>
                    </div>
                    <MetricBadge tone={getStatusTone(statusUpper)} dot className="uppercase tracking-wide self-start sm:self-center">
                      {statusUpper}
                    </MetricBadge>
                  </div>

                  {!isCancelled && (
                    <div className="space-y-2 pt-1 relative z-10">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => downloadIcsCalendar(appt)}
                          className="flex-1 py-2 px-3.5 bg-white border border-slate-200/90 hover:border-[#12464e]/35 hover:bg-[#edf7f6]/50 text-slate-700 hover:text-[#12464e] rounded-full text-xs font-bold flex items-center justify-center gap-1.5 fluid-pressable cursor-pointer"
                        >
                          <CalendarPlus weight="bold" className="text-base text-[#12464e]" />
                          <span>Add to Calendar (.ics)</span>
                        </button>
                        {!isCompleted && rawId && onRescheduleAppointment && (
                          <button
                            type="button"
                            onClick={() => {
                              if (reschedId === rawId) {
                                setReschedId(null)
                              } else {
                                setReschedId(rawId)
                                setReschedDate(appt.preferredDate && appt.preferredDate >= todayIso ? appt.preferredDate : todayIso)
                                setReschedTime(appt.preferredTime || '10:00 AM')
                              }
                            }}
                            className="py-2 px-3.5 bg-white border border-[#12464e]/25 hover:bg-[#edf7f6] text-[#12464e] rounded-full text-xs font-bold fluid-pressable cursor-pointer"
                          >
                            {reschedId === rawId ? 'Close' : 'Reschedule'}
                          </button>
                        )}
                        {!isCompleted && rawId && onCancelAppointment && (
                          confirmCancelId === rawId ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCancel(rawId)}
                                disabled={cancellingId === rawId}
                                className="py-2 px-3.5 bg-rose-600 hover:bg-rose-700 text-white rounded-full text-xs font-bold fluid-pressable cursor-pointer disabled:opacity-50"
                              >
                                {cancellingId === rawId ? 'Cancelling...' : 'Confirm Cancel'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmCancelId(null)}
                                className="py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-full text-xs font-bold fluid-pressable cursor-pointer"
                              >
                                Keep
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmCancelId(rawId)}
                              className="py-2 px-3.5 bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 rounded-full text-xs font-bold fluid-pressable cursor-pointer"
                            >
                              Cancel Request
                            </button>
                          )
                        )}
                      </div>
                      {reschedId === rawId && (
                        <div className="p-3 rounded-2xl bg-[#f4faf9] border border-[#12464e]/12 grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">New Date</label>
                            <ClinicalDatePicker
                              size="sm"
                              min={todayIso}
                              value={reschedDate}
                              onChange={setReschedDate}
                              ariaLabel="New appointment date"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">New Time</label>
                            <ClinicalSelect
                              size="sm"
                              value={reschedTime}
                              onChange={setReschedTime}
                              options={['09:00 AM', '10:00 AM', '11:30 AM', '02:00 PM', '04:00 PM']}
                              ariaLabel="New appointment time"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleReschedule(rawId)}
                            disabled={reschedSaving}
                            className="py-2 px-3 bg-[#12464e] hover:bg-[#0e373e] text-white rounded-full text-xs font-bold fluid-pressable cursor-pointer disabled:opacity-50"
                          >
                            {reschedSaving ? 'Saving...' : 'Save Time'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}

            <div className="p-3.5 rounded-2xl bg-[#edf7f6]/75 border border-[#12464e]/12 text-xs text-slate-600 flex items-start gap-2.5">
              <Info weight="fill" className="text-[#12464e] text-lg shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                New consultation requests begin as <strong>REQUESTED</strong> until confirmed by your clinic physician. If symptoms worsen suddenly before your visit, seek urgent in-person care immediately.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-6 py-4 bg-white/95 border-t border-[#12464e]/[0.08] flex justify-end shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="px-6 py-2.5 bg-[#12464e] hover:bg-[#0e373e] text-white font-bold rounded-full text-xs shadow-[0_8px_20px_-8px_rgba(18,70,78,0.5)] fluid-pressable cursor-pointer"
        >
          Done
        </button>
      </div>
    </FluidModal>
  )
}
