import React, { useState } from 'react'
import {
  CalendarCheck,
  X,
  Clock,
  CheckCircle,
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
  if (s === 'COMPLETED') return 'bg-teal-700 text-white'
  if (s === 'CANCELLED') return 'bg-rose-600 text-white'
  return 'bg-amber-500 text-white'
}

export default function AppointmentModal({ isOpen, onClose, data, appointment, appointments = [], onCancelAppointment }) {
  const [successToast, setSuccessToast] = useState('')
  const [cancellingId, setCancellingId] = useState(null)

  if (!isOpen) return null

  const activeList = appointments.length > 0
    ? appointments
    : (appointment ? [appointment] : [])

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
    setSuccessToast('Calendar reminder (.ics) with date & time downloaded!')
    setTimeout(() => setSuccessToast(''), 3000)
  }

  const handleCancel = async (rawId) => {
    if (!onCancelAppointment || !rawId) return
    setCancellingId(rawId)
    try {
      await onCancelAppointment(rawId)
      setSuccessToast('Appointment request cancelled.')
      setTimeout(() => setSuccessToast(''), 3000)
    } catch (err) {
      setSuccessToast(err?.message || 'Could not cancel appointment.')
    } finally {
      setCancellingId(null)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 no-print animate-fade-in">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden border border-teal-500/20 max-h-[90vh] flex flex-col">

        {/* Modal Header */}
        <div className="bg-[#0F594E] px-6 py-4 flex items-center justify-between text-white shrink-0">
          <div className="flex items-center gap-2.5">
            <CalendarCheck weight="bold" className="text-2xl" />
            <div>
              <h3 className="font-extrabold text-base tracking-tight">Clinic Appointment Status</h3>
              <p className="text-xs text-teal-200">
                {appointment ? `Ref ID: ${appointment.id}` : 'No active request in this session'}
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
          {successToast && (
            <div className="p-3 rounded-xl bg-emerald-100 text-emerald-800 text-xs font-bold flex items-center gap-2 border border-emerald-300 animate-in fade-in">
              <CheckCircle weight="fill" className="text-lg text-emerald-600" />
              <span>{successToast}</span>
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
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          onClick={() => downloadIcsCalendar(appt)}
                          className="flex-1 py-2 px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                        >
                          <CalendarPlus weight="bold" className="text-base text-teal-600" />
                          <span>Add to Calendar (.ics)</span>
                        </button>
                        {!isCompleted && rawId && onCancelAppointment && (
                          <button
                            onClick={() => handleCancel(rawId)}
                            disabled={cancellingId === rawId}
                            className="py-2 px-3 bg-white border border-rose-300 hover:bg-rose-50 text-rose-700 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
                          >
                            {cancellingId === rawId ? 'Cancelling...' : 'Cancel Request'}
                          </button>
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
