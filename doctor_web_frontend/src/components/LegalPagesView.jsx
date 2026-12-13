import React from 'react'
import { ShieldCheck, FileText, AlertTriangle, Trash2, ArrowLeft, Mail } from 'lucide-react'

const LEGAL_PATHS = ['/privacy', '/terms', '/disclaimer', '/account-deletion']

export function isLegalRoute(pathname) {
  const clean = (pathname || '').replace(/\/+$/, '') || '/'
  return LEGAL_PATHS.includes(clean)
}

export default function LegalPagesView({ pathname, onNavigate, onBack }) {
  const activePath = (pathname || '/privacy').replace(/\/+$/, '') || '/privacy'

  const tabs = [
    { path: '/privacy', label: 'Privacy Policy', icon: ShieldCheck },
    { path: '/terms', label: 'Terms of Use', icon: FileText },
    { path: '/disclaimer', label: 'Medical Disclaimer', icon: AlertTriangle },
    { path: '/account-deletion', label: 'Account & Data Deletion', icon: Trash2 }
  ]

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0b1116] text-slate-800 dark:text-slate-100 font-sans">
      <header className="sticky top-0 z-20 bg-white/90 dark:bg-[#0d141a]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Heal6 Portal</span>
          </button>
          <span className="text-xs font-mono text-teal-700 dark:text-teal-400 font-bold">
            Heal6 Clinical Privacy &amp; Compliance Center
          </span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <nav aria-label="Legal documents" className="flex flex-wrap gap-2">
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
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-teal-400'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </nav>

        <article className="bg-white dark:bg-[#101820] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
          {activePath === '/privacy' && (
            <>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Heal6 Privacy Policy</h1>
              <p className="text-xs text-slate-500">Effective Date: December 2026 • Version 2026-12-v1</p>
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">1. Data We Collect</h2>
                <p>
                  Heal6 collects only the clinical and account information necessary to provide diabetic foot screening
                  and clinician review: foot photographs you choose to submit, optional symptom checklists, clinician
                  review notes/prescriptions, appointment details, and (for registered accounts) your email address and
                  profile details. Optional device location is used solely to assist clinic routing when granted.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">2. How Data Is Protected</h2>
                <p>
                  All clinical traffic is encrypted in transit over HTTPS/TLS. Media downloads use short-lived signed
                  tokens, clinician workstations require authenticated sessions with cryptographic token revocation on
                  sign-out, and access to patient records is logged in an audit trail. We never sell or share patient
                  data with third-party advertisers.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">3. Retention &amp; Your Rights</h2>
                <p>
                  You may view, export (PDF or HL7 FHIR R4 JSON), or permanently delete your account and associated
                  screening records at any time from the Heal6 mobile app, the Patient Web Portal, or the{' '}
                  <button type="button" onClick={() => onNavigate('/account-deletion')} className="text-teal-600 dark:text-teal-400 underline font-semibold cursor-pointer">
                    Account &amp; Data Deletion
                  </button>{' '}
                  page.
                </p>
              </section>
            </>
          )}

          {activePath === '/terms' && (
            <>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Terms of Use</h1>
              <p className="text-xs text-slate-500">Effective Date: December 2026 • Heal6 Medical Systems</p>
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">1. Intended Clinical Scope</h2>
                <p>
                  Heal6 provides photographic diabetic foot screening, wound planimetry estimation, and clinician
                  communication workflows. Automated outputs are decision-support aids for licensed healthcare
                  professionals and informational summaries for patients — they do not establish a standalone diagnosis.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">2. Clinician Responsibilities</h2>
                <p>
                  Authorized clinicians accessing the Doctor Command Center are responsible for independent bedside
                  verification (including pedal pulses/ABI, 10g monofilament testing, sterile Probe-to-Bone assessment,
                  and antimicrobial allergy/renal checks) prior to signing off or prescribing treatment.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">3. Account Security</h2>
                <p>
                  Clinicians must protect their login credentials and sign out on shared clinical workstations. Signing
                  out or resetting a password immediately revokes prior session tokens across all servers.
                </p>
              </section>
            </>
          )}

          {activePath === '/disclaimer' && (
            <>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Clinical &amp; AI Medical Disclaimer</h1>
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-200 text-xs font-semibold">
                EMERGENCY NOTICE: If you have fever, chills, spreading redness or red streaks on the foot/leg, foul
                drainage, sudden worsening pain, or dark/cold toes, seek urgent in-person emergency medical care
                immediately. Do not wait for an automated screening review.
              </div>
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Decision Support Only</h2>
                <p>
                  Heal6 AI models (ConvNeXt ulcer screening and UNet++ tissue segmentation) are screening and
                  documentation aids, not cleared standalone medical diagnostic devices. Uncalibrated area measurements
                  (without a 25 mm ArUco fiducial marker) and 2D shading depth estimates are visual approximations and
                  must be confirmed by an attending clinician.
                </p>
              </section>
            </>
          )}

          {activePath === '/account-deletion' && (
            <>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Account &amp; Personal Data Deletion</h1>
              <p>
                Heal6 supports permanent self-service erasure of patient accounts, wound photographs, PDF reports,
                appointments, referrals, and clinical screening records in compliance with Apple App Store and Google
                Play data deletion standards.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <h2 className="font-bold text-slate-900 dark:text-white text-sm">Mobile App Users</h2>
                  <p className="text-xs">
                    Open the Heal6 Mobile App → <strong>Profile</strong> → <strong>Privacy &amp; Data Rights</strong> →
                    tap <strong>Delete Account &amp; Data</strong>. Deletion is immediate and irreversible.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <h2 className="font-bold text-slate-900 dark:text-white text-sm">Walk-In Patient Web Users</h2>
                  <p className="text-xs">
                    Visit the Patient Web Portal’s <code>/account-deletion</code> page and submit your{' '}
                    <strong>Report Number</strong> and 6-character <strong>Access Code</strong> to immediately erase your
                    walk-in scan, photos, PDF, and clinical record.
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-500 pt-2 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-teal-600" />
                <span>
                  Need clinician account deactivation or data assistance? Email{' '}
                  <a href="mailto:heal6.health@gmail.com" className="text-teal-600 dark:text-teal-400 font-bold underline">
                    heal6.health@gmail.com
                  </a>
                  .
                </span>
              </p>
            </>
          )}
        </article>
      </main>
    </div>
  )
}
