import React, { useState, useEffect } from 'react'
import { CalendarCheck, X, User, FirstAid, Clock, Check, Warning, Stethoscope } from '@phosphor-icons/react'
import { bookPatientAppointment } from '../services/api'

function getTodayLocalIso() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const TIME_SLOTS = [
  { label: '09:00 AM', hour24: 9, minute: 0 },
  { label: '10:00 AM', hour24: 10, minute: 0 },
  { label: '11:30 AM', hour24: 11, minute: 30 },
  { label: '02:00 PM', hour24: 14, minute: 0 },
  { label: '04:00 PM', hour24: 16, minute: 0 },
]

function isTimeSlotInPastForToday(slotLabel, dateIso, todayIso) {
  if (dateIso !== todayIso) return false
  const found = TIME_SLOTS.find((s) => s.label === slotLabel)
  if (!found) return false
  const now = new Date()
  return (found.hour24 * 60 + found.minute) <= (now.getHours() * 60 + now.getMinutes() + 15)
}

export default function ScheduleModal({ isOpen, onClose, onConfirm, data }) {
  const todayIso = getTodayLocalIso()
  const isLowRisk = Number(data?.sinbadScore ?? 0) < 2 && Number(data?.ulcerationRisk ?? 0) < 40
  const [selectedSlot, setSelectedSlot] = useState(() => (isLowRisk ? 'routine_followup' : 'urgent_clinic'))
  const [preferredDate, setPreferredDate] = useState(() => getTodayLocalIso())
  const [preferredTime, setPreferredTime] = useState('10:00 AM')
  const [clinicalNotes, setClinicalNotes] = useState('')
  const [isBooking, setIsBooking] = useState(false)
  const [bookingError, setBookingError] = useState('')

  useEffect(() => {
    if (!isOpen) return
    setBookingError('')
    setSelectedSlot(Number(data?.sinbadScore ?? 0) < 2 && Number(data?.ulcerationRisk ?? 0) < 40 ? 'routine_followup' : 'urgent_clinic')
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose, data?.sinbadScore, data?.ulcerationRisk])

  if (!isOpen) return null

  const availableSlots = [
    {
      id: 'urgent_clinic',
      title: 'Urgent Podiatry Clinic Evaluation',
      department: 'Diabetic Foot & Wound Care Clinic',
      description: 'In-person physician assessment, wound exam, and vascular pulse check.',
      type: 'In-Person Clinic Visit',
      icon: Stethoscope,
      badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
      fastTrack: Number(data?.ulcerationRisk || 0) >= 60
    },
    {
      id: 'offloading',
      title: 'Wound Care & Offloading Consultation',
      department: 'Podiatry & Orthotics Unit',
      description: 'Dressing plan review and pressure-offloading footwear evaluation.',
      type: 'In-Person Specialist Visit',
      icon: FirstAid,
      badgeColor: 'bg-amber-50 text-amber-700 border-amber-200',
      fastTrack: false
    },
    {
      id: 'routine_followup',
      title: 'Routine Diabetic Foot Follow-Up',
      department: 'Preventive Foot Care Clinic',
      description: 'Standard preventive screening review and neuropathy follow-up.',
      type: 'Outpatient Clinic Visit',
      icon: User,
      badgeColor: 'bg-teal-50 text-teal-700 border-teal-200',
      fastTrack: false
    }
  ]

  const handleBookingSubmit = async () => {
    if (!preferredDate || preferredDate < todayIso) {
      setBookingError('Please choose today or a future date for your clinic consultation.')
      return
    }
    if (isTimeSlotInPastForToday(preferredTime, preferredDate, todayIso)) {
      setBookingError('That time slot has already passed today. Please pick a later time or tomorrow.')
      return
    }
    setIsBooking(true)
    setBookingError('')
    const slotDetails = availableSlots.find(s => s.id === selectedSlot) || availableSlots[0]
    const combinedNotes = [
      `Requested from Patient Portal — Triage: ${data?.triageLabel || 'Assessed'}`,
      clinicalNotes.trim() ? `Patient notes: ${clinicalNotes.trim()}` : '',
    ].filter(Boolean).join(' | ')

    try {
      const saved = await bookPatientAppointment({
        patientIdentifier: data?.id || '',
        patientName: data?.name || 'Patient',
        reason: `${slotDetails.title} (${slotDetails.department})`,
        preferredDate,
        preferredTime,
        notes: combinedNotes
      })
      if (onConfirm) {
        onConfirm({
          rawId: saved?.id || saved?.appointmentId || null,
          id: saved?.id ? `APPT-${saved.id}` : `APPT-${Date.now().toString().slice(-4)}`,
          title: slotDetails.title,
          provider: slotDetails.department,
          preferredDate,
          preferredTime,
          timeText: `${preferredDate} at ${preferredTime}`,
          type: slotDetails.type,
          status: saved?.status || 'REQUESTED'
        })
      }
    } catch (err) {
      setBookingError(err?.message || 'Could not submit appointment request to the clinic server. Please try again.')
    } finally {
      setIsBooking(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Request Clinic Consultation"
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
            <div className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center">
              <CalendarCheck weight="bold" className="text-xl" />
            </div>
            <div>
              <h3 className="font-extrabold text-base tracking-tight">Request Clinic Consultation</h3>
              <p className="text-xs text-teal-100">Submits a real visit request to the Heal6 Doctor Portal</p>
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
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 flex items-start gap-3">
            <Warning weight="fill" className="text-rose-600 text-xl shrink-0 mt-0.5" />
            <p className="text-xs text-rose-900 leading-relaxed">
              <strong>Emergency Notice:</strong> If you have fever, chills, rapidly spreading redness, or severe pain, do not wait for an appointment — go to the nearest Emergency Department immediately.
            </p>
          </div>

          <div>
            <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block mb-2.5">
              1. Select Consultation Type:
            </label>

            <div className="space-y-2.5">
              {availableSlots.map((slot) => {
                const Icon = slot.icon
                const isSelected = selectedSlot === slot.id

                return (
                  <div
                    key={slot.id}
                    onClick={() => setSelectedSlot(slot.id)}
                    className={`p-4 rounded-2xl border-2 transition-all cursor-pointer flex items-start justify-between gap-3 shadow-2xs ${isSelected
                        ? 'border-[#0d9488] bg-teal-50/70 shadow-sm'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                  >
                    <div className="flex items-start gap-3.5">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${isSelected ? 'bg-[#0d9488] text-white' : 'bg-slate-100 text-slate-600'
                        }`}>
                        <Icon weight="fill" className="text-xl" />
                      </div>

                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-extrabold text-slate-900 text-sm">{slot.title}</h4>
                          {slot.fastTrack && (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white">
                              Priority
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">{slot.description}</p>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border mt-2 ${slot.badgeColor}`}>
                          {slot.type}
                        </span>
                      </div>
                    </div>

                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 transition-colors ${isSelected ? 'border-[#0d9488] bg-[#0d9488] text-white' : 'border-slate-300'
                      }`}>
                      {isSelected && <Check weight="bold" className="text-xs" />}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block mb-1.5">
                2. Preferred Date
              </label>
              <input
                type="date"
                min={todayIso}
                value={preferredDate}
                onChange={(e) => setPreferredDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
            <div>
              <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block mb-1.5">
                3. Preferred Time
              </label>
              <select
                value={preferredTime}
                onChange={(e) => setPreferredTime(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                {TIME_SLOTS.map((slot) => (
                  <option key={slot.label} value={slot.label} disabled={isTimeSlotInPastForToday(slot.label, preferredDate, todayIso)}>
                    {slot.label}{isTimeSlotInPastForToday(slot.label, preferredDate, todayIso) ? ' (Past)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block mb-1.5">
              4. Additional Symptoms / Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={clinicalNotes}
              onChange={(e) => setClinicalNotes(e.target.value)}
              placeholder="e.g., Increased swelling, drainage, preferred transport window..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none"
            />
          </div>

          <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Clock weight="bold" className="text-teal-600 shrink-0" />
            Clinic staff will review your requested time and confirm final scheduling.
          </p>

          {bookingError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
              {bookingError}
            </div>
          )}
        </div>

        {/* Modal Footer Buttons */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex gap-3 shrink-0">
          <button
            onClick={onClose}
            className="flex-1 py-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={handleBookingSubmit}
            disabled={isBooking}
            className="flex-1 py-3 bg-[#0d9488] hover:bg-[#0f766e] text-white font-bold rounded-xl text-xs shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {isBooking ? (
              <span className="animate-pulse">Submitting Request...</span>
            ) : (
              <>
                <CalendarCheck weight="bold" className="text-base" />
                <span>Submit Appointment Request</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
