import React, { useState, useEffect } from 'react'
import { X, Users, ShieldCheck, UserCheck, UserX, RefreshCw, AlertCircle } from 'lucide-react'
import { fetchClinicStaff, updateClinicStaffMember } from '../services/api'
import { FluidModal } from './fluid'
import ClinicalSelect from './ClinicalSelect'

const ROLE_OPTIONS = [
  { value: 'clinic_admin', label: 'Clinic Admin (Full Access + Staff RBAC)' },
  { value: 'attending', label: 'Attending Physician (Sign-Off & Chart Ops)' },
  { value: 'triage_nurse', label: 'Triage Nurse (Intake & Queue Prep)' }
]

export default function ClinicStaffModal({ isOpen, onClose, loggedInDoctor }) {
  const [staff, setStaff] = useState([])
  const [clinicId, setClinicId] = useState(loggedInDoctor?.clinic_id || loggedInDoctor?.clinicId || 'default-clinic')
  const [loading, setLoading] = useState(false)
  const [savingEmail, setSavingEmail] = useState('')
  const [error, setError] = useState('')

  const loadStaff = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchClinicStaff()
      setStaff(Array.isArray(res?.staff) ? res.staff : [])
      if (res?.clinicId) setClinicId(res.clinicId)
    } catch (err) {
      setError(err?.message || 'Unable to load clinic staff directory.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (isOpen) loadStaff()
  }, [isOpen])

  const handleUpdate = async (email, patch) => {
    setSavingEmail(email)
    setError('')
    try {
      const updated = await updateClinicStaffMember(email, patch)
      setStaff((prev) =>
        prev.map((m) =>
          m.email === email
            ? {
                ...m,
                clinicRole: updated.clinicRole ?? m.clinicRole,
                isActive: typeof updated.isActive === 'boolean' ? updated.isActive : m.isActive
              }
            : m
        )
      )
    } catch (err) {
      setError(err?.message || 'Failed to update staff permissions.')
    } finally {
      setSavingEmail('')
    }
  }

  const currentEmail = String(loggedInDoctor?.email || '').trim().toLowerCase()

  return (
    <FluidModal
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="max-w-3xl"
      zIndexClass="z-[100]"
      ariaLabel="Clinic Staff & Access Control"
      panelClassName="max-h-[88vh] flex flex-col text-slate-900"
    >
      <div className="flex flex-col max-h-[88vh]">
        <div className="bg-gradient-to-r from-[#0f3d44] via-[#12464e] to-[#17555f] px-6 py-4 flex items-center justify-between text-white">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#aceba7] text-[#0f3d44] flex items-center justify-center font-bold">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold">Clinic Staff &amp; Role-Based Access</h2>
              <p className="text-xs text-[#aceba7]/90 font-mono">Tenant Scope: {clinicId}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={loadStaff}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer disabled:opacity-50"
              title="Refresh staff roster"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              aria-label="Close Staff Modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 flex-1">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading && staff.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading clinic clinicians...</div>
          ) : staff.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No clinicians found for {clinicId}.</div>
          ) : (
            <div className="space-y-2.5">
              {staff.map((m) => {
                const isSelf = String(m.email || '').trim().toLowerCase() === currentEmail
                const busy = savingEmail === m.email
                return (
                  <div
                    key={m.email}
                    className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      m.isActive ? 'bg-slate-50/70 border-slate-200' : 'bg-rose-50/40 border-rose-200 opacity-75'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900">{m.name}</span>
                        {isSelf && (
                          <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#12464e] text-[#aceba7]">
                            You
                          </span>
                        )}
                        <span
                          className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                            m.isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-100 text-rose-700 border-rose-300'
                          }`}
                        >
                          {m.isActive ? 'Active' : 'Deactivated'}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-slate-600">{m.email} · {m.license || 'Verified License'}</div>
                      <div className="text-xs text-slate-500">{m.department}</div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <ClinicalSelect
                        size="sm"
                        value={m.clinicRole || 'attending'}
                        disabled={busy}
                        onChange={(val) => handleUpdate(m.email, { clinicRole: val })}
                        options={ROLE_OPTIONS}
                        ariaLabel={`Clinician role for ${m.name}`}
                        className="w-64"
                        buttonClassName="border-slate-300 font-bold"
                      />

                      {!isSelf && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleUpdate(m.email, { isActive: !m.isActive })}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer disabled:opacity-50 ${
                            m.isActive
                              ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          {m.isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                          <span>{m.isActive ? 'Deactivate' : 'Reactivate'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#12464e] shrink-0" />
          <span>Deactivating a clinician immediately revokes active JWT sessions across all workers and logs an immutable audit event.</span>
        </div>
      </div>
    </FluidModal>
  )
}
