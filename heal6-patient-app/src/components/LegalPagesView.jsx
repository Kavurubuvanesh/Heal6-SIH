import React, { useState } from 'react'
import { ShieldCheck, FileText, WarningCircle, Trash, ArrowLeft, CheckCircle } from '@phosphor-icons/react'
import { GlassNav, FluidTabs, MetricBadge } from './fluid'
import { deleteWalkinReport, loginPatientAccount, deleteAuthenticatedAccount } from '../services/api'

export default function LegalPagesView({ pathname, onNavigate, onBack, onDataDeleted }) {
  const activePath = (pathname || '/privacy').replace(/\/+$/, '') || '/privacy'

  // Walk-in deletion state
  const [walkinReportNo, setWalkinReportNo] = useState('')
  const [walkinCode, setWalkinCode] = useState('')
  const [walkinBusy, setWalkinBusy] = useState(false)
  const [walkinResult, setWalkinResult] = useState(null)

  // Registered account deletion state
  const [acctEmail, setAcctEmail] = useState('')
  const [acctPassword, setAcctPassword] = useState('')
  const [acctConfirm, setAcctConfirm] = useState(false)
  const [acctBusy, setAcctBusy] = useState(false)
  const [acctResult, setAcctResult] = useState(null)

  const tabs = [
    { id: '/privacy', label: 'Privacy Policy', icon: ShieldCheck },
    { id: '/terms', label: 'Terms of Use', icon: FileText },
    { id: '/disclaimer', label: 'Medical Disclaimer', icon: WarningCircle },
    { id: '/account-deletion', label: 'Delete My Data', icon: Trash }
  ]

  const handleWalkinDelete = async (e) => {
    e.preventDefault()
    setWalkinResult(null)
    if (!walkinReportNo.trim() || !walkinCode.trim()) {
      setWalkinResult({ type: 'error', text: 'Enter both your Report Number and 6-character Access Code.' })
      return
    }
    setWalkinBusy(true)
    try {
      const res = await deleteWalkinReport(walkinReportNo, walkinCode)
      setWalkinResult({
        type: 'success',
        text: `Report ${res.reportNumber} and associated wound photos/PDFs have been permanently deleted.`
      })
      setWalkinReportNo('')
      setWalkinCode('')
      onDataDeleted?.({ type: 'walkin', reportNumber: res.reportNumber })
    } catch (err) {
      setWalkinResult({ type: 'error', text: err?.message || 'Could not delete walk-in report.' })
    } finally {
      setWalkinBusy(false)
    }
  }

  const handleAccountDelete = async (e) => {
    e.preventDefault()
    setAcctResult(null)
    if (!acctEmail.trim() || !acctPassword || !acctConfirm) {
      setAcctResult({ type: 'error', text: 'Enter your account email, password, and confirm permanent deletion.' })
      return
    }
    setAcctBusy(true)
    try {
      await loginPatientAccount(acctEmail, acctPassword)
      await deleteAuthenticatedAccount()
      setAcctResult({
        type: 'success',
        text: 'Your Heal6 account, screening reports, wound photos, and appointments have been permanently deleted.'
      })
      setAcctEmail('')
      setAcctPassword('')
      setAcctConfirm(false)
      onDataDeleted?.({ type: 'account' })
    } catch (err) {
      setAcctResult({ type: 'error', text: err?.message || 'Could not verify credentials or delete account.' })
    } finally {
      setAcctBusy(false)
    }
  }

  return (
    <div className="min-h-screen fluid-canvas text-slate-800 font-sans relative pb-12">
      <div className="ambient-light-ray" aria-hidden="true" />

      <div className="max-w-3xl mx-auto px-4 pt-4 space-y-5 relative z-10">
        <GlassNav as="header" position="header" className="sticky top-3 z-20 rounded-[24px] px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/90 hover:bg-white border border-slate-200/90 hover:border-[#12464e]/35 text-xs font-bold text-[#0f3d44] shadow-2xs fluid-pressable hover:-translate-y-[1px] cursor-pointer"
          >
            <ArrowLeft weight="bold" />
            <span>Back to Patient Screening</span>
          </button>
          <MetricBadge tone="accent" dot>
            Heal6 Privacy &amp; Data Rights
          </MetricBadge>
        </GlassNav>

        <nav aria-label="Legal sections" className="flex justify-start overflow-x-auto pb-1">
          <FluidTabs
            layoutId="legal-page-tabs"
            tone="teal"
            size="sm"
            activeId={activePath}
            onChange={(id) => onNavigate(id)}
            tabs={tabs}
            ariaLabel="Legal sections"
          />
        </nav>

        <article className="glass-panel-luxury spotlight-card rounded-[28px] p-6 sm:p-9 space-y-5 text-sm leading-relaxed text-slate-700 animate-fade-in">
          {activePath === '/privacy' && (
            <div className="relative z-10 space-y-4">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0f3d44] tracking-tight">Heal6 Privacy Policy</h1>
              <p className="text-xs font-mono text-slate-500">Effective Date: December 2026 • Policy Version 2026-12-v1</p>
              <p>
                Heal6 collects only the foot photographs, clinical symptom answers, and contact details you explicitly
                submit to generate diabetic foot screening reports and connect you with authorized clinicians.
              </p>
              <p>
                Data is encrypted in transit via HTTPS/TLS. Offline cached wound photos stored temporarily in your
                browser when you have no internet signal are automatically erased from browser storage as soon as they
                finish syncing to the clinic server. We never sell or share health data with advertisers.
              </p>
              <p>
                You can permanently delete your walk-in screening report or registered Heal6 account at any time using
                the{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('/account-deletion')}
                  className="text-[#12464e] underline font-bold cursor-pointer fluid-pressable"
                >
                  Delete My Data
                </button>{' '}
                tab.
              </p>
            </div>
          )}

          {activePath === '/terms' && (
            <div className="relative z-10 space-y-4">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0f3d44] tracking-tight">Terms of Use</h1>
              <p className="text-xs font-mono text-slate-500">Effective Date: December 2026 • Heal6 Medical Systems</p>
              <p>
                Heal6 provides automated visual diabetic foot screening aids and asynchronous clinician review tools.
                Screening scores and wound measurements are informational decision-support tools and are NOT a medical
                diagnosis or substitute for in-person clinical care.
              </p>
              <p>
                Keep your Walk-In Report Number and 6-character Access Code private; anyone holding both can view or
                erase that walk-in screening report.
              </p>
            </div>
          )}

          {activePath === '/disclaimer' && (
            <div className="relative z-10 space-y-4">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0f3d44] tracking-tight">Medical &amp; AI Screening Disclaimer</h1>
              <div className="p-4 rounded-2xl bg-rose-50/90 border border-rose-200/90 text-rose-900 text-xs font-bold">
                URGENT WARNING: Seek immediate in-person emergency care if you notice fever, chills, spreading redness,
                pus/foul odor, sudden severe pain, or blackened/cold toes.
              </div>
              <p>
                Automated wound area calculations without a 25 mm ArUco reference card and 2D visual depth estimates are
                approximations. Final diagnosis, Probe-to-Bone evaluation, vascular testing, and prescriptions must
                always come from a licensed clinician.
              </p>
            </div>
          )}

          {activePath === '/account-deletion' && (
            <div className="relative z-10 space-y-5">
              <div>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0f3d44] tracking-tight">Permanent Data &amp; Account Deletion</h1>
                <p className="text-xs text-slate-600 mt-1.5">
                  Permanently erase your screening photographs, generated PDF reports, appointments, referrals, and
                  clinical records from Heal6 servers. This action cannot be undone.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
                <form
                  onSubmit={handleWalkinDelete}
                  className="spotlight-card p-5 rounded-2xl bg-white/95 border border-[#12464e]/12 shadow-[0_10px_24px_-14px_rgba(12,46,58,0.14)] space-y-3"
                >
                  <h2 className="text-sm font-extrabold text-[#0f3d44] relative z-10">Option 1: Delete Walk-In Web Scan</h2>
                  <p className="text-xs text-slate-500 relative z-10">
                    Use the Report Number and 6-character Access Code shown after your web screening.
                  </p>
                  {walkinResult && (
                    <div
                      className={`p-3 rounded-xl text-xs font-bold flex items-start gap-2 relative z-10 ${
                        walkinResult.type === 'success'
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border border-rose-200 text-rose-700'
                      }`}
                    >
                      {walkinResult.type === 'success' ? <CheckCircle weight="fill" className="text-base shrink-0 mt-0.5" /> : null}
                      <span>{walkinResult.text}</span>
                    </div>
                  )}
                  <input
                    type="text"
                    required
                    value={walkinReportNo}
                    onChange={(e) => setWalkinReportNo(e.target.value)}
                    placeholder="Report Number (e.g. H6-20261207-AB12CD)"
                    className="relative z-10 w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 text-xs font-mono uppercase focus:outline-none focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 transition-all"
                  />
                  <input
                    type="text"
                    required
                    value={walkinCode}
                    onChange={(e) => setWalkinCode(e.target.value)}
                    placeholder="Access Code (XXX-XXX)"
                    className="relative z-10 w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 text-xs font-mono uppercase tracking-widest focus:outline-none focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 transition-all"
                  />
                  <button
                    type="submit"
                    disabled={walkinBusy}
                    className="relative z-10 w-full py-2.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-[0_8px_20px_-8px_rgba(225,29,72,0.5)] fluid-pressable hover:-translate-y-[1px] disabled:opacity-50 cursor-pointer"
                  >
                    {walkinBusy ? 'Deleting Walk-In Data...' : 'Permanently Delete Walk-In Scan'}
                  </button>
                </form>

                <form
                  onSubmit={handleAccountDelete}
                  className="spotlight-card p-5 rounded-2xl bg-white/95 border border-[#12464e]/12 shadow-[0_10px_24px_-14px_rgba(12,46,58,0.14)] space-y-3"
                >
                  <h2 className="text-sm font-extrabold text-[#0f3d44] relative z-10">Option 2: Delete Mobile App Account</h2>
                  <p className="text-xs text-slate-500 relative z-10">
                    Sign in to permanently delete your Heal6 mobile account and all linked clinical data.
                  </p>
                  {acctResult && (
                    <div
                      className={`p-3 rounded-xl text-xs font-bold flex items-start gap-2 relative z-10 ${
                        acctResult.type === 'success'
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border border-rose-200 text-rose-700'
                      }`}
                    >
                      {acctResult.type === 'success' ? <CheckCircle weight="fill" className="text-base shrink-0 mt-0.5" /> : null}
                      <span>{acctResult.text}</span>
                    </div>
                  )}
                  <input
                    type="email"
                    required
                    value={acctEmail}
                    onChange={(e) => setAcctEmail(e.target.value)}
                    placeholder="Registered patient email"
                    className="relative z-10 w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 text-xs focus:outline-none focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 transition-all"
                  />
                  <input
                    type="password"
                    required
                    value={acctPassword}
                    onChange={(e) => setAcctPassword(e.target.value)}
                    placeholder="Account password"
                    className="relative z-10 w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white/90 text-xs focus:outline-none focus:border-[#12464e] focus:ring-2 focus:ring-[#aceba7]/50 transition-all"
                  />
                  <label className="relative z-10 flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acctConfirm}
                      onChange={(e) => setAcctConfirm(e.target.checked)}
                      className="mt-0.5 rounded accent-rose-600"
                    />
                    <span>I understand this permanently deletes my account and all screening records.</span>
                  </label>
                  <button
                    type="submit"
                    disabled={acctBusy || !acctConfirm}
                    className="relative z-10 w-full py-2.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-[0_8px_20px_-8px_rgba(225,29,72,0.5)] fluid-pressable hover:-translate-y-[1px] disabled:opacity-50 cursor-pointer"
                  >
                    {acctBusy ? 'Deleting Account...' : 'Permanently Delete Account'}
                  </button>
                </form>
              </div>
            </div>
          )}
        </article>
      </div>
    </div>
  )
}
