import React, { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import ClinicalDatePicker from './ClinicalDatePicker'
import ClinicalSelect from './ClinicalSelect'
import { FluidModal, MetricBadge } from './fluid'
import { FLUID_SPRING, FLUID_TAP_SUBTLE } from '../theme/fluidTokens'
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
  const hasActiveInvolvement =
    Number(data?.currentArea ?? 0) > 0 ||
    Boolean(data?.doctorConfirmedUlcerOverride) ||
    Boolean(data?.clinicalInfectionReported)
  const isLowRisk = !hasActiveInvolvement && Number(data?.sinbadScore ?? 0) < 2 && Number(data?.ulcerationRisk ?? 0) < 40
  const [selectedSlot, setSelectedSlot] = useState(() => (isLowRisk ? 'routine_followup' : 'urgent_clinic'))
  const [preferredDate, setPreferredDate] = useState(() => getTodayLocalIso())
  const [preferredTime, setPreferredTime] = useState('10:00 AM')
  const [clinicalNotes, setClinicalNotes] = useState('')
  const [isBooking, setIsBooking] = useState(false)
  const [bookingError, setBookingError] = useState('')

  useEffect(() => {
    if (!isOpen) return
    const active =
      Number(data?.currentArea ?? 0) > 0 ||
      Boolean(data?.doctorConfirmedUlcerOverride) ||
      Boolean(data?.clinicalInfectionReported)
    const lowRiskNow = !active && Number(data?.sinbadScore ?? 0) < 2 && Number(data?.ulcerationRisk ?? 0) < 40
    const frame = requestAnimationFrame(() => {
      setBookingError('')
      setSelectedSlot(lowRiskNow ? 'routine_followup' : 'urgent_clinic')
    })
    return () => cancelAnimationFrame(frame)
  }, [isOpen, data?.sinbadScore, data?.ulcerationRisk, data?.currentArea, data?.doctorConfirmedUlcerOverride, data?.clinicalInfectionReported])

  const availableSlots = [
    {
      id: 'urgent_clinic',
      title: 'Urgent Podiatry Clinic Evaluation',
      department: 'Diabetic Foot & Wound Care Clinic',
      description: 'In-person physician assessment, wound exam, and vascular pulse check.',
      type: 'In-Person Clinic Visit',
      icon: Stethoscope,
      badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
      fastTrack:
        Number(data?.sinbadScore ?? 0) >= 4 ||
        Number(data?.ulcerationRisk || 0) >= 60 ||
        Boolean(data?.clinicalInfectionReported) ||
        Boolean(data?.doctorConfirmedUlcerOverride)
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
    <FluidModal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      ariaLabel="Request Clinic Consultation"
      backdropClassName="no-print"
      panelClassName="rounded-[28px] max-h-[90vh] flex flex-col bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900"
    >
      {/* Deep Teal Signature Header (matched to Doctor Portal ReferralModal screenshots) */}
      <div className="bg-[#12464e] px-6 py-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-white/12 border border-white/15 text-[#aceba7] flex items-center justify-center shrink-0">
            <CalendarCheck weight="bold" className="text-xl" />
          </div>
          <div className="min-w-0">
            <h3 className="font-extrabold text-[15.5px] text-white tracking-[-0.015em] leading-snug">Request Clinic Consultation</h3>
            <p className="text-[12px] text-[#cfe5e2]/85 font-medium mt-0.5">Submits a live visit request to the Heal6 Doctor Portal</p>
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
        <div className="bg-rose-50/90 border border-rose-200/90 rounded-2xl p-3.5 flex items-start gap-3">
          <Warning weight="fill" className="text-rose-600 text-xl shrink-0 mt-0.5" />
          <p className="text-xs text-rose-900 leading-relaxed">
            <strong>Emergency Notice:</strong> If you have fever, chills, rapidly spreading redness, or severe pain, do not wait for an appointment — go to the nearest Emergency Department immediately.
          </p>
        </div>

        <div>
          <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block mb-2.5">
            1. Select Consultation Type:
          </label>

          <div className="space-y-2.5">
            {availableSlots.map((slot) => {
              const Icon = slot.icon
              const isSelected = selectedSlot === slot.id

              return (
                <motion.div
                  key={slot.id}
                  whileTap={FLUID_TAP_SUBTLE}
                  transition={FLUID_SPRING}
                  onClick={() => setSelectedSlot(slot.id)}
                  className={`spotlight-card p-4 rounded-2xl border transition-all cursor-pointer flex items-start justify-between gap-3 hover:-translate-y-[1px] ${isSelected
                      ? 'border-[#12464e]/55 bg-gradient-to-br from-[#edf7f6]/90 to-white ring-2 ring-[#12464e]/14 shadow-[0_12px_26px_-14px_rgba(18,70,78,0.28)]'
                      : 'border-slate-200/90 bg-white/90 hover:border-[#12464e]/35 hover:shadow-[0_10px_24px_-16px_rgba(12,46,58,0.18)]'
                    }`}
                >
                  <div className="flex items-start gap-3.5 relative z-10">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${isSelected ? 'bg-[#12464e] text-[#aceba7] shadow-[0_6px_14px_-6px_rgba(18,70,78,0.5)]' : 'bg-[#edf7f6] text-[#12464e]/75'
                      }`}>
                      <Icon weight="fill" className="text-xl" />
                    </div>

                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-extrabold text-slate-900 text-sm">{slot.title}</h4>
                        {slot.fastTrack && (
                          <MetricBadge tone="critical" dot pulse className="text-[10.5px] uppercase tracking-wide">
                            Priority
                          </MetricBadge>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{slot.description}</p>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border mt-2 ${slot.badgeColor}`}>
                        {slot.type}
                      </span>
                    </div>
                  </div>

                  <div className={`relative z-10 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 transition-colors ${isSelected ? 'border-[#12464e] bg-[#12464e] text-white' : 'border-slate-300'
                    }`}>
                    {isSelected && <Check weight="bold" className="text-xs" />}
                  </div>
                </motion.div>
              )
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block mb-1.5">
              2. Preferred Date
            </label>
            <ClinicalDatePicker
              min={todayIso}
              value={preferredDate}
              onChange={setPreferredDate}
              ariaLabel="Preferred appointment date"
            />
          </div>
          <div>
            <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block mb-1.5">
              3. Preferred Time
            </label>
            <ClinicalSelect
              size="md"
              value={preferredTime}
              onChange={setPreferredTime}
              ariaLabel="Preferred appointment time"
              options={TIME_SLOTS.map((slot) => {
                const past = isTimeSlotInPastForToday(slot.label, preferredDate, todayIso)
                return {
                  value: slot.label,
                  label: past ? `${slot.label} (Past)` : slot.label,
                  disabled: past
                }
              })}
            />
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
            className="w-full px-3.5 py-2.5 rounded-xl bg-white/90 border border-slate-200/90 text-xs text-slate-800 focus:outline-none focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 resize-none transition-all"
          />
        </div>

        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
          <Clock weight="bold" className="text-[#12464e] shrink-0" />
          Clinic staff will review your requested time and confirm final scheduling.
        </p>

        {bookingError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
            {bookingError}
          </div>
        )}
      </div>

      {/* Modal Footer Buttons */}
      <div className="px-6 py-4 bg-white/95 border-t border-[#12464e]/[0.08] flex gap-3 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 py-2.5 bg-white hover:bg-slate-50 border border-slate-200/90 hover:border-slate-300 text-slate-700 font-bold rounded-full text-xs fluid-pressable cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleBookingSubmit}
          disabled={isBooking}
          className="flex-1 py-2.5 bg-[#12464e] hover:bg-[#0e373e] text-white font-bold rounded-full text-xs shadow-[0_10px_24px_-10px_rgba(18,70,78,0.55),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {isBooking ? (
            <span className="animate-pulse">Submitting Request...</span>
          ) : (
            <>
              <CalendarCheck weight="bold" className="text-base text-[#aceba7]" />
              <span>Submit Appointment Request</span>
            </>
          )}
        </button>
      </div>
    </FluidModal>
  )
}
