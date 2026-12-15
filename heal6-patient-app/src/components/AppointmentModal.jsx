import React, { useState, useEffect } from 'react'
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

function getStatusBadgeClass(status) {
  const s = String(status || 'REQUESTED').toUpperCase()
  if (s === 'CONFIRMED') return 'bg-emerald-600 text-white'
  if (s === 'RESCHEDULED') return 'bg-sky-600 text-white'
  if (s === 'COMPLETED') return 'bg-teal-700 text-white'
  if (s === 'CANCELLED') return 'bg-rose-600 text-white'
  return 'bg-amber-500 text-white'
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

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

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
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Clinic Appointment Status"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 no-print animate-fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden border border-teal-500/20 max-h-[90vh] flex flex-col"
      >

        {/* Modal Header */}
        <div className="bg-[#0F594E] px-6 py-4 flex items-center justify-between text-white shrink-0">
          <div className="flex items-center gap-2.5">
            <CalendarCheck weight="bold" className="text-2xl" />
            <div>
              <h3 className="font-extrabold text-base tracking-tight">Clinic Appointment Status</h3>
              <p className="text-xs text-teal-200">
                {activeList.length > 0
                  ? `${activeList.length} appointment record(s) · Latest Ref: ${activeList[0].id}`
                  : 'No active request in this session'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors text-white font-bold cursor-pointer"
          >
            <X weight="bold" className="text-lg" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {toast && (
            <div className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 border animate-in fade-in ${
              toast.type === 'error'
                ? 'bg-rose-50 text-rose-800 border-rose-300'
                : 'bg-emerald-100 text-emerald-800 border-emerald-300'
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
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-2">
              <CalendarCheck weight="duotone" className="text-4xl text-slate-400 mx-auto" />
              <p className="text-sm font-extrabold text-slate-800">No Clinic Appointment Requested Yet</p>
              <p className="text-xs text-slate-500 leading-relaxed">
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
                  <div key={appt.id || rawId} className="space-y-2.5 p-4 rounded-2xl border bg-teal-50/50 border-teal-200/80">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="font-extrabold text-sm text-slate-900">{appt.title || appt.reason || 'Clinic Consultation'}</p>
                        {appt.provider && <p className="text-xs text-slate-600 mt-0.5">{appt.provider}</p>}
                        <p className="text-xs font-bold mt-1.5 flex items-center gap-1.5 text-teal-700">
                          <Clock weight="bold" className="text-sm" />
                          <span>{timeLine}</span>
                        </p>
                      </div>
                      <span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-lg uppercase tracking-wider self-start sm:self-center ${getStatusBadgeClass(statusUpper)}`}>
                        {statusUpper}
                      </span>
                    </div>

                    {!isCancelled && (
                      <div className="space-y-2 pt-1">
                        <div className="flex flex-wrap gap-2">
                          <button
                            onClick={() => downloadIcsCalendar(appt)}
                            className="flex-1 py-2 px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                          >
                            <CalendarPlus weight="bold" className="text-base text-teal-600" />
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
                              className="py-2 px-3 bg-white border border-teal-300 hover:bg-teal-50 text-teal-800 rounded-xl text-xs font-bold transition-all cursor-pointer"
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
                                  className="py-2 px-3 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {cancellingId === rawId ? 'Cancelling...' : 'Confirm Cancel'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelId(null)}
                                  className="py-2 px-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                                >
                                  Keep
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmCancelId(rawId)}
                                className="py-2 px-3 bg-white border border-rose-300 hover:bg-rose-50 text-rose-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
                              >
                                Cancel Request
                              </button>
                            )
                          )}
                        </div>
                        {reschedId === rawId && (
                          <div className="p-3 rounded-xl bg-white border border-teal-200 grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">New Date</label>
                              <input
                                type="date"
                                min={todayIso}
                                value={reschedDate}
                                onChange={(e) => setReschedDate(e.target.value)}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-800"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">New Time</label>
                              <select
                                value={reschedTime}
                                onChange={(e) => setReschedTime(e.target.value)}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 bg-white"
                              >
                                <option>09:00 AM</option>
                                <option>10:00 AM</option>
                                <option>11:30 AM</option>
                                <option>02:00 PM</option>
                                <option>04:00 PM</option>
                              </select>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleReschedule(rawId)}
                              disabled={reschedSaving}
                              className="py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {reschedSaving ? 'Saving...' : 'Save New Time'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}

              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
                <Info weight="fill" className="text-teal-600 text-lg shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  New consultation requests begin as <strong>REQUESTED</strong> until confirmed by your clinic physician. If symptoms worsen suddenly before your visit, seek urgent in-person care immediately.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
          <button
            onClick={onClose}
            className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
