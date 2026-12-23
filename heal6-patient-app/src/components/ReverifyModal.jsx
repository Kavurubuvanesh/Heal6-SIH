import React, { useState, useRef } from 'react'
import { motion } from 'framer-motion'
import { FluidModal } from './fluid'
import { FLUID_SPRING } from '../theme/fluidTokens'
import { ArrowClockwise, CameraPlus, CheckCircle, Trash, X, ShieldCheck } from '@phosphor-icons/react'
import { submitPatientReverification, compressImageFileForUpload } from '../services/api'

export default function ReverifyModal({ isOpen, onClose, onSubmitted, patientId = 'DFU-8842', reportNumber = null }) {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isSuccess, setIsSuccess] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [notes, setNotes] = useState('')
  const [extraPhotos, setExtraPhotos] = useState([])
  const fileInputRef = useRef(null)

  const handlePhotoUpload = async (e) => {
    if (e.target.files && e.target.files.length > 0) {
      const remainingSlots = Math.max(0, 4 - extraPhotos.length)
      const files = Array.from(e.target.files).slice(0, remainingSlots)
      e.target.value = ''
      for (const file of files) {
        try {
          const compressed = await compressImageFileForUpload(file)
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = (ev) => resolve(ev.target?.result)
            reader.onerror = reject
            reader.readAsDataURL(compressed)
          })
          if (dataUrl) {
            setExtraPhotos((prev) => [...prev.slice(0, 3), { name: file.name, url: dataUrl }])
          }
        } catch {
          // ignore unreadable file
        }
      }
    }
  }

  const removePhoto = (index) => {
    setExtraPhotos((prev) => prev.filter((_, idx) => idx !== index))
  }

  const handleSubmit = async () => {
    if (!notes.trim() && extraPhotos.length === 0) {
      setErrorMsg('Please add a brief note or at least one additional foot photo angle before submitting.')
      return
    }
    setIsSubmitting(true)
    setErrorMsg('')
    try {
      await submitPatientReverification(
        patientId,
        notes,
        extraPhotos.map((p) => p.url).filter(Boolean),
        reportNumber || null
      )
      setIsSubmitting(false)
      setIsSuccess(true)
      if (onSubmitted) onSubmitted()
      setTimeout(() => {
        setIsSuccess(false)
        setNotes('')
        setExtraPhotos([])
        onClose()
      }, 2000)
    } catch (err) {
      setIsSubmitting(false)
      setErrorMsg(err?.message || 'Could not transmit re-verification request. Please check your connection and retry.')
    }
  }

  return (
    <FluidModal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      ariaLabel="Request Physician Re-Verification"
      backdropClassName="no-print"
      panelClassName="rounded-[28px] max-h-[90vh] flex flex-col bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900"
    >
      {isSuccess ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={FLUID_SPRING}
          className="p-10 text-center space-y-4 bg-gradient-to-b from-[#edf7f6]/70 to-white"
        >
          <div className="w-16 h-16 rounded-full bg-[#aceba7]/35 text-[#12464e] flex items-center justify-center mx-auto">
            <CheckCircle weight="fill" className="text-5xl text-emerald-600" />
          </div>
          <h2 className="text-2xl font-extrabold text-[#0f3d44] tracking-tight">Report Flagged &amp; Sent to Doctor!</h2>
          <p className="text-sm text-slate-600 leading-relaxed max-w-sm mx-auto">
            Your clinical notes and additional photo angles have been transmitted directly to the Doctor Portal for manual re-verification.
          </p>
        </motion.div>
      ) : (
        <>
          {/* Deep Teal Signature Header (matched to Doctor Portal screenshots) */}
          <div className="bg-[#12464e] px-6 py-4 flex justify-between items-center gap-3 shrink-0">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-white/12 border border-white/15 text-[#aceba7] flex items-center justify-center shrink-0">
                <ArrowClockwise weight="bold" className="text-xl" />
              </div>
              <div className="min-w-0">
                <h2 className="font-extrabold text-[15.5px] text-white tracking-[-0.015em] leading-snug">Request Physician Re-Verification</h2>
                <p className="text-[12px] text-[#cfe5e2]/85 font-medium font-mono mt-0.5 fluid-metric">Patient Case ID: {patientId}</p>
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
            <p className="text-xs text-[#0f3d44] leading-relaxed bg-[#edf7f6]/85 p-3.5 rounded-2xl border border-[#12464e]/12 flex items-start gap-2.5">
              <ShieldCheck weight="fill" className="text-[#12464e] text-lg shrink-0 mt-0.5" />
              <span>
                Unsure about the AI results or missed symptoms during intake? Submit additional photo angles or clinical notes below to prompt an immediate manual review by your attending podiatrist.
              </span>
            </p>

            {/* Upload Extra Photos */}
            <div>
              <h3 className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider mb-2">1. Add Additional Photo Angles (Optional)</h3>
              <input
                type="file"
                ref={fileInputRef}
                accept="image/*"
                multiple
                onChange={handlePhotoUpload}
                className="hidden"
              />

              {extraPhotos.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2">
                    {extraPhotos.map((photo, idx) => (
                      <div key={idx} className="relative aspect-square rounded-2xl overflow-hidden border border-[#12464e]/25 group">
                        <img src={photo.url} alt="Extra Angle" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => removePhoto(idx)}
                          aria-label="Remove photo"
                          className="absolute top-1.5 right-1.5 p-1.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs shadow fluid-pressable cursor-pointer"
                        >
                          <Trash weight="bold" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2.5 bg-white hover:bg-[#edf7f6] border border-[#12464e]/20 text-[#12464e] text-xs font-bold rounded-full fluid-pressable cursor-pointer"
                  >
                    + Add More Photos
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="spotlight-card w-full border-2 border-dashed border-[#12464e]/22 rounded-2xl p-6 flex flex-col items-center justify-center text-slate-500 bg-white/75 hover:bg-[#edf7f6]/50 hover:border-[#12464e]/55 fluid-pressable group cursor-pointer"
                >
                  <CameraPlus weight="fill" className="text-3xl text-[#12464e]/60 group-hover:text-[#12464e] mb-1.5 transition-colors relative z-10" />
                  <span className="text-xs font-bold text-slate-800 relative z-10">Tap to upload additional angles (Heel, Metatarsal, Side view)</span>
                </button>
              )}
            </div>

            {/* Notes input */}
            <div>
              <h3 className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider mb-2">2. Clinical Notes / Missed Symptoms</h3>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full bg-white/90 border border-slate-200/90 rounded-2xl p-3.5 text-xs text-slate-800 focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 focus:bg-white outline-none resize-none h-24 font-medium transition-all"
                placeholder="E.g., I noticed increased redness spreading up the ankle, or I forgot to mention a fever last night..."
              />
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {errorMsg}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 py-4 bg-white/95 border-t border-[#12464e]/[0.08] flex gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 text-slate-700 bg-white border border-slate-200/90 hover:bg-slate-50 font-bold rounded-full text-xs fluid-pressable cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isSubmitting}
              className="flex-1 py-2.5 bg-[#12464e] hover:bg-[#0e373e] text-white font-bold rounded-full text-xs shadow-[0_10px_24px_-10px_rgba(18,70,78,0.55),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] flex justify-center items-center cursor-pointer disabled:opacity-60"
            >
              {isSubmitting ? <span className="animate-pulse">Transmitting Update...</span> : 'Submit Re-Verification Request'}
            </button>
          </div>
        </>
      )}
    </FluidModal>
  )
}
