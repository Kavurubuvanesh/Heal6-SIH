import React, { useState, useEffect } from 'react'
import {
  FileText,
  BookOpen,
  Copy,
  Check,
  Download,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  Stethoscope,
  Clock,
  Layers,
  Activity,
  RefreshCw,
  AlertTriangle,
  X
} from 'lucide-react'
import { generateClinicalScribeNote } from '../services/api'

export default function ClinicalRAGScribeModal({
  isOpen,
  onClose,
  activePatient
}) {
  const [activeTab, setActiveTab] = useState('soap') // 'soap' | 'orders'
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [scribeData, setScribeData] = useState(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [showCitations, setShowCitations] = useState(false)
  const [includeCitationsInExport, setIncludeCitationsInExport] = useState(true)

  // Editable SOAP sections so physicians can adjust wording before copying to EHR
  const [draftSoap, setDraftSoap] = useState({
    subjective: '',
    objective: '',
    assessment: '',
    plan: ''
  })

  useEffect(() => {
    if (isOpen && activePatient) {
      setActiveTab('soap')
      setShowCitations(false)
      setErrorMsg('')
      handleGenerateNote()
    }
  }, [isOpen, activePatient?.id])

  async function handleGenerateNote() {
    if (!activePatient) return
    setLoading(true)
    setErrorMsg('')
    try {
      const res = await generateClinicalScribeNote(activePatient)
      if (res.success && res.data) {
        setScribeData(res.data)
        const s = res.data.soap_note || {}
        setDraftSoap({
          subjective: s.subjective || '',
          objective: s.objective || '',
          assessment: s.assessment || '',
          plan: s.plan || ''
        })
      } else {
        setScribeData(null)
        setErrorMsg(
          res.error || 'Clinical SOAP scribe service is currently unavailable. No fabricated draft was substituted.'
        )
      }
    } catch (err) {
      console.error('Failed to generate clinical SOAP draft:', err)
      setScribeData(null)
      setErrorMsg(
        err?.message || 'Unable to generate SOAP draft from clinical backend. Please retry.'
      )
    } finally {
      setLoading(false)
    }
  }

  function handleCopySoap() {
    if (!scribeData) return
    const citationsBlock =
      includeCitationsInExport && (scribeData.guideline_citations || []).length > 0
        ? `\n[AUDIT CITATIONS — IWGDF 2023]\n${scribeData.guideline_citations
            .map((c) => `• [${c.id}] ${c.title} (${c.grade}) — ${c.recommendation}`)
            .join('\n')}\n`
        : ''

    const textToCopy = `=== CLINICAL SOAP & DISCHARGE NOTE ===
PATIENT: ${scribeData.patient_name || activePatient?.name || 'Patient'} (MRN: ${scribeData.patient_id || activePatient?.id || 'N/A'})
TIMESTAMP: ${scribeData.timestamp || new Date().toISOString()}

[SUBJECTIVE]
${draftSoap.subjective}

[OBJECTIVE]
${draftSoap.objective}

[ASSESSMENT]
${draftSoap.assessment}

[PLAN]
${draftSoap.plan}

[DISCHARGE ORDERS & e-Rx]
• Dressings: ${(scribeData.recommended_orders?.dressings || []).join(', ') || 'Per physician order'}
• Medications: ${(scribeData.recommended_orders?.medications || []).join(', ') || 'Per physician order'}
• Offloading: ${scribeData.recommended_orders?.offloading || 'Per physician order'}
• Follow-Up: ${scribeData.recommended_orders?.follow_up || '7 days'}
${citationsBlock}`

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(textToCopy).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 2500)
      }).catch(() => {})
    }
  }

  function handleExportMarkdown() {
    if (!scribeData) return
    const citationsMd =
      includeCitationsInExport && (scribeData.guideline_citations || []).length > 0
        ? `\n## Audit Citations (IWGDF 2023)\n${scribeData.guideline_citations
            .map((c) => `- **${c.id} — ${c.title}** (${c.grade}): ${c.recommendation}`)
            .join('\n')}\n`
        : ''

    const md = `# Clinical SOAP & Discharge Note
**Patient:** ${scribeData.patient_name || activePatient?.name || 'Patient'} (\`${scribeData.patient_id || activePatient?.id || 'N/A'}\`)  
**Generated:** ${scribeData.timestamp || new Date().toISOString()}  

---

## Subjective (S)
${draftSoap.subjective}

## Objective (O)
\`\`\`
${draftSoap.objective}
\`\`\`

## Assessment (A)
${draftSoap.assessment}

## Plan (P)
${draftSoap.plan}

---

## Discharge Orders & e-Rx
- **Topical Wound Dressing:** ${(scribeData.recommended_orders?.dressings || []).join(', ') || 'Per physician order'}
- **Pharmacotherapy:** ${(scribeData.recommended_orders?.medications || []).join(', ') || 'Per physician order'}
- **Offloading:** ${scribeData.recommended_orders?.offloading || 'Per physician order'}
- **Follow-Up:** ${scribeData.recommended_orders?.follow_up || '7 days'}
${citationsMd}`

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute(
      'download',
      `SOAP_Note_${scribeData.patient_id || activePatient?.id || 'patient'}_${new Date().toISOString().slice(0, 10)}.md`
    )
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const p = activePatient || {}
  const citations = scribeData?.guideline_citations || []
  const orders = scribeData?.recommended_orders || {}

  const displayLocation = p.locationLabel || p.wound_location || 'Plantar Foot'
  const displayArea = Number(p.woundAreaCm2 ?? p.area_cm2 ?? 0).toFixed(2)
  const rawDepthMm =
    p.depthMetrology?.max_depth_mm ??
    p.maxDepthMm ??
    p.max_depth_mm ??
    null
  const displayDepth = rawDepthMm != null && Number.isFinite(Number(rawDepthMm))
    ? `${Number(rawDepthMm).toFixed(1)} mm`
    : '--'
  const rawVolMm3 =
    p.craterVolumeMm3 ??
    p.crater_volume_mm3 ??
    (p.depthMetrology?.estimated_volume_cm3 != null
      ? Number(p.depthMetrology.estimated_volume_cm3) * 1000
      : p.woundVolumeCm3 != null
      ? Number(p.woundVolumeCm3) * 1000
      : null)
  const displayVol = rawVolMm3 != null && Number.isFinite(Number(rawVolMm3))
    ? `${Number(rawVolMm3).toFixed(1)} mm³`
    : '--'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Clinical SOAP and Discharge Note"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/75 backdrop-blur-md animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-5xl max-h-[92vh] flex flex-col bg-[#0b1120] border border-[#12464e]/60 dark:border-cyan-500/30 rounded-2xl shadow-[0_0_50px_rgba(6,182,212,0.15)] overflow-hidden text-slate-100"
      >
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/10 dark:border-slate-800/80 bg-gradient-to-r from-[#0f3d44] via-[#12464e] to-[#17555f] dark:from-slate-900/90 dark:to-slate-900/70">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-tr from-[#12464e] to-cyan-600 shadow-md shadow-cyan-500/20 text-white">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-white tracking-wide">
                  Clinical SOAP &amp; Discharge Scribe
                </h2>
                <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-950/80 text-emerald-300 border border-emerald-500/30 rounded-full flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" /> IWGDF 2023 Template Draft
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Deterministic IWGDF 2023 template populated from wound telemetry — physician edit &amp; sign-off required
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleGenerateNote}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition disabled:opacity-50 cursor-pointer"
              title="Reset draft from latest wound telemetry"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
              <span>Refresh Draft</span>
            </button>
            <button
              onClick={handleCopySoap}
              disabled={!scribeData}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow transition disabled:opacity-50 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-200" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied for EHR!' : 'Copy SOAP'}</span>
            </button>
            <button
              onClick={handleExportMarkdown}
              disabled={!scribeData}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition disabled:opacity-50 cursor-pointer"
              title="Export as Markdown"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export .md</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition ml-1 cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Patient Context Strip */}
        <div className="px-6 py-2.5 bg-slate-950/70 border-b border-slate-800/80 flex flex-wrap items-center justify-between text-xs gap-3">
          <div className="flex flex-wrap items-center gap-3 text-slate-300">
            <div className="flex items-center gap-1.5 font-medium text-white">
              <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
              {p.name || 'Patient'}
              <span className="text-slate-400 font-mono text-[11px]">({p.id || 'N/A'})</span>
            </div>
            <span className="text-slate-600">|</span>
            <span>Age: {p.age || '--'}y</span>
            <span className="text-slate-600">|</span>
            <span>
              Site: <strong className="text-cyan-300">{displayLocation}</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span>
              Area: <strong className="text-white">{displayArea} cm²</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span>
              Est. Depth (2D): <strong className="text-amber-300">{displayDepth}</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span>
              Est. Vol: <strong className="text-amber-300">{displayVol}</strong>
            </span>
          </div>

          {/* Focused 2-Tab Switcher */}
          <div className="flex items-center bg-slate-900/90 p-0.5 rounded-lg border border-slate-800">
            <button
              onClick={() => setActiveTab('soap')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                activeTab === 'soap'
                  ? 'bg-cyan-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              SOAP Note
            </button>
            <button
              onClick={() => setActiveTab('orders')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                activeTab === 'orders'
                  ? 'bg-cyan-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Orders &amp; Rx
            </button>
          </div>
        </div>

        {/* Modal Main Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center space-y-4">
              <div className="relative">
                <div className="w-12 h-12 rounded-full border-2 border-cyan-500/20 border-t-cyan-400 animate-spin"></div>
                <FileText className="w-5 h-5 text-cyan-400 absolute inset-0 m-auto" />
              </div>
              <div className="text-center">
                <p className="text-sm font-medium text-cyan-300">
                  Drafting SOAP Progress Note...
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Compiling wound planimetry, 3D depth metrics, and SINBAD score
                </p>
              </div>
            </div>
          ) : errorMsg ? (
            <div className="py-12 px-6 flex flex-col items-center justify-center text-center space-y-4 bg-rose-950/30 border border-rose-500/30 rounded-2xl">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="max-w-lg space-y-1.5">
                <p className="text-sm font-bold text-rose-200">
                  Unable to Generate Live Clinical SOAP Draft
                </p>
                <p className="text-xs text-rose-300/90 leading-relaxed">
                  {errorMsg}
                </p>
                <p className="text-[11px] text-slate-400 pt-1">
                  For patient safety, Heal6 never substitutes canned prescriptions or fabricated exam text when the live clinical scribe service is unreachable.
                </p>
              </div>
              <button
                onClick={handleGenerateNote}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow cursor-pointer transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Generation</span>
              </button>
            </div>
          ) : activeTab === 'soap' ? (
            <div className="space-y-4">
              {/* Subjective */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 hover:border-cyan-500/30 transition">
                <div className="flex items-center gap-2 mb-2">
                  <span className="px-2 py-0.5 text-[11px] font-bold bg-cyan-900/60 text-cyan-300 rounded">
                    [S] SUBJECTIVE
                  </span>
                  <span className="text-xs text-slate-400">History &amp; Symptom Narrative</span>
                </div>
                <textarea
                  value={draftSoap.subjective}
                  onChange={(e) => setDraftSoap((prev) => ({ ...prev, subjective: e.target.value }))}
                  rows={3}
                  className="w-full bg-slate-950/60 border border-slate-800 rounded-lg p-3 text-xs sm:text-sm text-slate-200 leading-relaxed focus:outline-none focus:border-cyan-500/60 resize-y"
                />
              </div>

              {/* Objective */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 hover:border-cyan-500/30 transition">
                <div className="flex items-center gap-2 mb-2">
                  <span className="px-2 py-0.5 text-[11px] font-bold bg-indigo-900/60 text-indigo-300 rounded">
                    [O] OBJECTIVE
                  </span>
                  <span className="text-xs text-slate-400">Exam, 3D Metrology &amp; Tissue Composition</span>
                </div>
                <textarea
                  value={draftSoap.objective}
                  onChange={(e) => setDraftSoap((prev) => ({ ...prev, objective: e.target.value }))}
                  rows={5}
                  className="w-full font-mono bg-slate-950/60 border border-slate-800 rounded-lg p-3 text-xs text-slate-200 leading-relaxed focus:outline-none focus:border-cyan-500/60 resize-y"
                />
              </div>

              {/* Assessment */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 hover:border-cyan-500/30 transition">
                <div className="flex items-center gap-2 mb-2">
                  <span className="px-2 py-0.5 text-[11px] font-bold bg-amber-900/60 text-amber-300 rounded">
                    [A] ASSESSMENT
                  </span>
                  <span className="text-xs text-slate-400">Clinical Formulation &amp; Risk Stratification</span>
                </div>
                <textarea
                  value={draftSoap.assessment}
                  onChange={(e) => setDraftSoap((prev) => ({ ...prev, assessment: e.target.value }))}
                  rows={3}
                  className="w-full bg-slate-950/60 border border-slate-800 rounded-lg p-3 text-xs sm:text-sm text-slate-200 leading-relaxed focus:outline-none focus:border-cyan-500/60 resize-y"
                />
              </div>

              {/* Plan */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 hover:border-cyan-500/30 transition">
                <div className="flex items-center gap-2 mb-2">
                  <span className="px-2 py-0.5 text-[11px] font-bold bg-emerald-900/60 text-emerald-300 rounded">
                    [P] PLAN
                  </span>
                  <span className="text-xs text-slate-400">Treatment &amp; Follow-Up Directives</span>
                </div>
                <textarea
                  value={draftSoap.plan}
                  onChange={(e) => setDraftSoap((prev) => ({ ...prev, plan: e.target.value }))}
                  rows={4}
                  className="w-full bg-slate-950/60 border border-slate-800 rounded-lg p-3 text-xs sm:text-sm text-slate-200 leading-relaxed focus:outline-none focus:border-cyan-500/60 resize-y"
                />
              </div>

              {/* Subtle Collapsible Medicolegal / Audit Citations Drawer */}
              {citations.length > 0 && (
                <div className="bg-slate-900/40 border border-slate-800/90 rounded-xl overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setShowCitations((prev) => !prev)}
                      className="flex items-center gap-2 text-xs font-semibold text-slate-300 hover:text-cyan-300 transition cursor-pointer"
                    >
                      {showCitations ? (
                        <ChevronDown className="w-4 h-4 text-cyan-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      )}
                      <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
                      <span>IWGDF 2023 Audit Citations ({citations.length})</span>
                      <span className="text-[11px] font-normal text-slate-500">
                        — optional medicolegal / insurance reference
                      </span>
                    </button>

                    <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeCitationsInExport}
                        onChange={(e) => setIncludeCitationsInExport(e.target.checked)}
                        className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                      />
                      <span>Include in Copy / Export</span>
                    </label>
                  </div>

                  {showCitations && (
                    <div className="px-4 pb-4 pt-1 border-t border-slate-800/70 grid grid-cols-1 md:grid-cols-2 gap-3">
                      {citations.map((c, idx) => (
                        <div
                          key={c.id || idx}
                          className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-cyan-300">{c.id}</span>
                            <span className="px-1.5 py-0.5 text-[9px] font-medium rounded bg-emerald-950/80 text-emerald-300 border border-emerald-500/30">
                              {c.grade || 'Strong'}
                            </span>
                          </div>
                          <p className="font-medium text-slate-200">{c.title}</p>
                          <p className="text-[11px] text-slate-400 leading-relaxed">
                            {c.recommendation}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* Tab 2: Discharge Orders & e-Rx Summary */
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
                <div className="flex items-center gap-2 text-cyan-300 font-semibold text-sm">
                  <Layers className="w-4 h-4 text-cyan-400" />
                  <span>Topical Wound Dressing Orders</span>
                </div>
                <ul className="space-y-2">
                  {(orders.dressings || ['Silver Calcium Alginate Ribbon', 'Sterile Polyurethane Foam Pad']).map(
                    (d, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-200">
                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 mt-1.5 shrink-0"></span>
                        <span>{d}</span>
                      </li>
                    )
                  )}
                </ul>
              </div>

              <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
                <div className="flex items-center gap-2 text-indigo-300 font-semibold text-sm">
                  <Stethoscope className="w-4 h-4 text-indigo-400" />
                  <span>Antimicrobial / Pharmacotherapy</span>
                </div>
                <ul className="space-y-2">
                  {(orders.medications || ['Per attending physician clinical discretion']).map((m, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-slate-200">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 mt-1.5 shrink-0"></span>
                      <span>{m}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
                <div className="flex items-center gap-2 text-amber-300 font-semibold text-sm">
                  <Activity className="w-4 h-4 text-amber-400" />
                  <span>Biomechanical Offloading</span>
                </div>
                <p className="text-xs text-slate-200 leading-relaxed">
                  {orders.offloading || 'Non-removable knee-high offloading device or therapeutic footwear'}
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
                <div className="flex items-center gap-2 text-emerald-300 font-semibold text-sm">
                  <Clock className="w-4 h-4 text-emerald-400" />
                  <span>Follow-Up Schedule</span>
                </div>
                <p className="text-xs text-slate-200 leading-relaxed">
                  Suggested reassessment: <strong>{orders.follow_up || '7 days for repeat planimetry'}</strong>
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3 border-t border-slate-800/80 bg-slate-950/80 flex items-center justify-between text-xs text-slate-400">
          <span className="text-[11px] text-slate-500">
            Draft generated for attending physician review — final clinical sign-off required before EHR filing.
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={handleCopySoap}
              disabled={!scribeData}
              className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-medium text-xs flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Full Note</span>
            </button>
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-xs transition cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
