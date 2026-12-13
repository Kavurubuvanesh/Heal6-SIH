import React, { useState } from 'react'
import { ShieldCheck, FileText, WarningCircle, Trash, ArrowLeft, CheckCircle } from '@phosphor-icons/react'
import { deleteWalkinReport, loginPatientAccount, deleteAuthenticatedAccount } from '../services/api'

export default function LegalPagesView({ pathname, onNavigate, onBack }) {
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
    { path: '/privacy', label: 'Privacy Policy', icon: ShieldCheck },
    { path: '/terms', label: 'Terms of Use', icon: FileText },
    { path: '/disclaimer', label: 'Medical Disclaimer', icon: WarningCircle },
    { path: '/account-deletion', label: 'Delete My Data', icon: Trash }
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
    } catch (err) {
      setAcctResult({ type: 'error', text: err?.message || 'Could not verify credentials or delete account.' })
    } finally {
      setAcctBusy(false)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 font-sans">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <ArrowLeft weight="bold" />
            <span>Back to Patient Screening</span>
          </button>
          <span className="text-xs font-mono font-bold text-teal-700">Heal6 Privacy &amp; Data Rights</span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 sm:py-8 space-y-5">
        <nav aria-label="Legal sections" className="flex flex-wrap gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon
            const active = activePath === tab.path
            return (
              <button
                key={tab.path}
                type="button"
                onClick={() => onNavigate(tab.path)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  active
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'bg-white text-slate-600 border border-slate-200 hover:border-teal-400'
                }`}
              >
                <Icon weight="bold" />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </nav>

        <article className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-8 shadow-xs space-y-5 text-sm leading-relaxed text-slate-700">
          {activePath === '/privacy' && (
            <>
              <h1 className="text-2xl font-extrabold text-slate-900">Heal6 Privacy Policy</h1>
              <p className="text-xs text-slate-500">Effective Date: December 2026 • Policy Version 2026-12-v1</p>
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
                  className="text-teal-700 underline font-bold cursor-pointer"
                >
                  Delete My Data
                </button>{' '}
                tab.
              </p>
            </>
          )}

          {activePath === '/terms' && (
            <>
              <h1 className="text-2xl font-extrabold text-slate-900">Terms of Use</h1>
              <p className="text-xs text-slate-500">Effective Date: December 2026 • Heal6 Medical Systems</p>
              <p>
                Heal6 provides automated visual diabetic foot screening aids and asynchronous clinician review tools.
                Screening scores and wound measurements are informational decision-support tools and are NOT a medical
                diagnosis or substitute for in-person clinical care.
              </p>
              <p>
                Keep your Walk-In Report Number and 6-character Access Code private; anyone holding both can view or
                erase that walk-in screening report.
              </p>
            </>
          )}

          {activePath === '/disclaimer' && (
            <>
              <h1 className="text-2xl font-extrabold text-slate-900">Medical &amp; AI Screening Disclaimer</h1>
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold">
                URGENT WARNING: Seek immediate in-person emergency care if you notice fever, chills, spreading redness,
                pus/foul odor, sudden severe pain, or blackened/cold toes.
              </div>
              <p>
                Automated wound area calculations without a 25 mm ArUco reference card and 2D visual depth estimates are
                approximations. Final diagnosis, Probe-to-Bone evaluation, vascular testing, and prescriptions must
                always come from a licensed clinician.
              </p>
            </>
          )}

          {activePath === '/account-deletion' && (
            <>
              <h1 className="text-2xl font-extrabold text-slate-900">Permanent Data &amp; Account Deletion</h1>
              <p className="text-xs text-slate-600">
                Permanently erase your screening photographs, generated PDF reports, appointments, referrals, and
                clinical records from Heal6 servers. This action cannot be undone.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
                <form
                  onSubmit={handleWalkinDelete}
                  className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3"
                >
                  <h2 className="text-sm font-extrabold text-slate-900">Option 1: Delete Walk-In Web Scan</h2>
                  <p className="text-xs text-slate-500">
                    Use the Report Number and 6-character Access Code shown after your web screening.
                  </p>
                  {walkinResult && (
                    <div
                      className={`p-3 rounded-xl text-xs font-bold flex items-start gap-2 ${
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
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-mono uppercase"
                  />
                  <input
                    type="text"
                    required
                    value={walkinCode}
                    onChange={(e) => setWalkinCode(e.target.value)}
                    placeholder="Access Code (XXX-XXX)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-mono uppercase tracking-widest"
                  />
                  <button
                    type="submit"
                    disabled={walkinBusy}
                    className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {walkinBusy ? 'Deleting Walk-In Data...' : 'Permanently Delete Walk-In Scan'}
                  </button>
                </form>

                <form
                  onSubmit={handleAccountDelete}
                  className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3"
                >
                  <h2 className="text-sm font-extrabold text-slate-900">Option 2: Delete Mobile App Account</h2>
                  <p className="text-xs text-slate-500">
                    Sign in to permanently delete your Heal6 mobile account and all linked clinical data.
                  </p>
                  {acctResult && (
                    <div
                      className={`p-3 rounded-xl text-xs font-bold flex items-start gap-2 ${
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
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs"
                  />
                  <input
                    type="password"
                    required
                    value={acctPassword}
                    onChange={(e) => setAcctPassword(e.target.value)}
                    placeholder="Account password"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs"
                  />
                  <label className="flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acctConfirm}
                      onChange={(e) => setAcctConfirm(e.target.checked)}
                      className="mt-0.5 rounded text-rose-600"
                    />
                    <span>I understand this permanently deletes my account and all screening records.</span>
                  </label>
                  <button
                    type="submit"
                    disabled={acctBusy || !acctConfirm}
                    className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {acctBusy ? 'Deleting Account...' : 'Permanently Delete Account'}
                  </button>
                </form>
              </div>
            </>
          )}
        </article>
      </main>
    </div>
  )
}
