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
import { FluidModal, FluidTabs } from './fluid'

function formatSiteDisplay(loc) {
  if (!loc) return 'Plantar Foot'
  const raw = String(loc).replace(/_/g, ' ').trim()
  const lower = raw.toLowerCase()
  if (!raw || lower === 'none' || lower === 'n/a') return 'Plantar Foot'
  if (lower === 'forefoot') return 'Plantar Forefoot'
  if (lower === 'hindfoot') return 'Plantar Hindfoot'
  if (lower === 'midfoot') return 'Midfoot Arch'
  return raw
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

export default function ClinicalRAGScribeModal({
  isOpen,
  onClose,
  activePatient,
  onApplyToChartNotes
}) {
  const [activeTab, setActiveTab] = useState('soap') // 'soap' | 'orders'
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [appliedToChart, setAppliedToChart] = useState(false)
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

  function handleSaveToChart() {
    if (!scribeData || typeof onApplyToChartNotes !== 'function') return
    const composed = [
      draftSoap.assessment?.trim(),
      draftSoap.plan?.trim()
    ].filter(Boolean).join('\n\n')
    if (composed) {
      onApplyToChartNotes(composed)
      setAppliedToChart(true)
      setTimeout(() => setAppliedToChart(false), 2500)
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

  const p = activePatient || {}
  const citations = scribeData?.guideline_citations || []
  const orders = scribeData?.recommended_orders || {}

  const displayLocation = formatSiteDisplay(p.locationLabel || p.wound_location || 'Plantar Foot')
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

  const soapSections = [
    {
      key: 'subjective',
      code: 'S',
      title: 'Subjective',
      subtitle: 'History & Symptom Narrative',
      badgeClass: 'bg-teal-50 text-teal-800 border-teal-200/80',
      letterClass: 'bg-[#12464e] text-[#aceba7]',
      rows: 3
    },
    {
      key: 'objective',
      code: 'O',
      title: 'Objective',
      subtitle: 'Exam, 3D Metrology & Tissue Composition',
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200/80',
      letterClass: 'bg-sky-700 text-white',
      rows: 6
    },
    {
      key: 'assessment',
      code: 'A',
      title: 'Assessment',
      subtitle: 'Clinical Formulation & Risk Stratification',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/80',
      letterClass: 'bg-amber-600 text-white',
      rows: 3
    },
    {
      key: 'plan',
      code: 'P',
      title: 'Plan',
      subtitle: 'Treatment & Follow-Up Directives',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
      letterClass: 'bg-emerald-700 text-white',
      rows: 4
    }
  ]

  return (
    <FluidModal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      maxWidthClass="max-w-5xl"
      ariaLabel="Clinical SOAP and Discharge Note"
      panelClassName="rounded-[28px] max-h-[92vh] flex flex-col my-6 bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900"
    >
      {/* Single-Row Luminous Light-Glass Header */}
      <div className="flex items-center justify-between gap-4 px-6 py-4 bg-gradient-to-b from-[#edf7f6]/95 via-[#f4faf9]/90 to-white/95 backdrop-blur-xl border-b border-[#12464e]/[0.09] shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#16555f] to-[#0f3d44] text-[#aceba7] shadow-[0_8px_20px_-8px_rgba(15,61,68,0.55),inset_0_1px_0_rgba(255,255,255,0.22)] flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[15.5px] font-extrabold text-[#0f3d44] tracking-[-0.015em] leading-snug">
                Clinical SOAP &amp; Discharge Scribe
              </h2>
              <span className="px-2.5 py-0.5 text-[10.5px] font-bold bg-[#e9f6ef] text-emerald-800 border border-emerald-200/80 rounded-full inline-flex items-center gap-1 whitespace-nowrap">
                <ShieldCheck className="w-3 h-3 text-emerald-600" />
                IWGDF 2023 Draft
              </span>
            </div>
            <p className="text-[12px] text-slate-500 font-medium mt-0.5 truncate">
              Deterministic IWGDF 2023 template populated from wound findings — physician edit &amp; sign-off required
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleGenerateNote}
            disabled={loading}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold text-[#0f3d44] bg-white/90 hover:bg-white border border-[#12464e]/15 shadow-[0_2px_8px_-3px_rgba(15,42,54,0.10)] transition-all fluid-pressable disabled:opacity-45 cursor-pointer"
            title="Reset draft from latest wound findings"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#12464e]' : ''}`} />
            <span>Refresh Draft</span>
          </button>
          <button
            type="button"
            onClick={handleExportMarkdown}
            disabled={!scribeData}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold text-[#0f3d44] bg-white/90 hover:bg-white border border-[#12464e]/15 shadow-[0_2px_8px_-3px_rgba(15,42,54,0.10)] transition-all fluid-pressable disabled:opacity-45 cursor-pointer"
            title="Export as Markdown"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export .md</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-[#12464e]/[0.06] hover:bg-[#12464e]/[0.12] text-[#0f3d44]/75 hover:text-[#0f3d44] flex items-center justify-center transition-colors shrink-0 fluid-pressable cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>
      </div>

      {/* Patient Context Chips & FluidTabs Strip */}
      <div className="px-6 py-3 bg-[#f7fbfa] border-b border-[#12464e]/[0.08] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex items-center gap-2 pr-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            <span className="font-extrabold text-[13px] text-[#0f3d44]">{p.name || 'Patient'}</span>
            <span className="font-mono text-[11px] font-semibold text-[#0f3d44] bg-white px-2.5 py-0.5 rounded-full border border-[#12464e]/12">
              {p.id || 'N/A'}
            </span>
          </div>

          <span className="px-2.5 py-1 rounded-full bg-white border border-[#12464e]/10 text-[11.5px] font-sans fluid-metric text-slate-600">
            Age <strong className="text-[#0f3d44]">{p.age || '--'}y</strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-white border border-[#12464e]/10 text-[11.5px] font-sans text-slate-600">
            Site: <strong className="text-[#0f3d44]">{displayLocation}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-white border border-[#12464e]/10 text-[11.5px] font-sans fluid-metric text-slate-600">
            Area: <strong className="text-[#0f3d44]">{displayArea} cm²</strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-amber-50/75 border border-amber-200/80 text-[11.5px] font-sans fluid-metric text-amber-900">
            Est. Depth (2D): <strong>{displayDepth}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-amber-50/75 border border-amber-200/80 text-[11.5px] font-sans fluid-metric text-amber-900">
            Est. Vol: <strong>{displayVol}</strong>
          </span>
        </div>

        <FluidTabs
          layoutId="scribe-modal-tabs"
          tone="teal"
          size="sm"
          activeId={activeTab}
          onChange={setActiveTab}
          ariaLabel="SOAP scribe section"
          tabs={[
            { id: 'soap', label: 'SOAP Note', icon: FileText },
            { id: 'orders', label: 'Orders & Rx', icon: Layers }
          ]}
        />
      </div>

      {/* Modal Main Body */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-gradient-to-b from-[#f8fcfb] via-[#fbfefd] to-white">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center space-y-4">
            <div className="relative">
              <div className="w-12 h-12 rounded-full border-2 border-[#12464e]/15 border-t-[#12464e] animate-spin" />
              <FileText className="w-5 h-5 text-[#12464e] absolute inset-0 m-auto" />
            </div>
            <div className="text-center">
              <p className="text-sm font-extrabold text-[#0f3d44]">
                Drafting SOAP Progress Note...
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Compiling wound planimetry, 3D depth metrics, and SINBAD score
              </p>
            </div>
          </div>
        ) : errorMsg ? (
          <div className="py-12 px-6 flex flex-col items-center justify-center text-center space-y-4 bg-rose-50/70 border border-rose-200/90 rounded-2xl">
            <div className="w-13 h-13 rounded-2xl bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-600">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="max-w-lg space-y-1.5">
              <p className="text-[15px] font-extrabold text-rose-900">
                Unable to Generate Live Clinical SOAP Draft
              </p>
              <p className="text-xs text-rose-700 leading-relaxed">{errorMsg}</p>
              <p className="text-[11.5px] text-slate-500 pt-1">
                For patient safety, Heal6 never substitutes canned prescriptions or fabricated exam text when the live clinical scribe service is unreachable.
              </p>
            </div>
            <button
              type="button"
              onClick={handleGenerateNote}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-b from-rose-500 to-rose-700 hover:from-rose-600 hover:to-rose-800 text-white text-xs font-bold shadow-[0_10px_24px_-10px_rgba(225,29,72,0.5)] cursor-pointer transition fluid-pressable"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Generation</span>
            </button>
          </div>
        ) : activeTab === 'soap' ? (
          <div className="space-y-4">
            {soapSections.map((sec) => (
              <div
                key={sec.key}
                className="bg-white border border-[#12464e]/10 rounded-2xl p-4 shadow-[0_6px_18px_-12px_rgba(15,42,54,0.10)] hover:border-[#12464e]/25 transition-colors space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className={`w-6 h-6 rounded-lg text-[11.5px] font-extrabold flex items-center justify-center shrink-0 ${sec.letterClass}`}>
                      {sec.code}
                    </span>
                    <span className={`px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.06em] border rounded-full ${sec.badgeClass}`}>
                      {sec.title}
                    </span>
                    <span className="text-xs font-medium text-slate-500">{sec.subtitle}</span>
                  </div>
                </div>
                <textarea
                  value={draftSoap[sec.key]}
                  onChange={(e) => setDraftSoap((prev) => ({ ...prev, [sec.key]: e.target.value }))}
                  rows={sec.rows}
                  className="w-full font-sans fluid-metric bg-[#f9fcfb] focus:bg-white border border-[#12464e]/10 focus:border-[#12464e]/40 focus:ring-4 focus:ring-[#12464e]/[0.06] rounded-xl p-3.5 text-[13px] text-slate-800 leading-relaxed focus:outline-none resize-y transition-colors"
                />
              </div>
            ))}

            {/* Collapsible Medicolegal / Audit Citations Drawer */}
            {citations.length > 0 && (
              <div className="bg-white border border-[#12464e]/10 rounded-2xl overflow-hidden shadow-[0_4px_14px_-10px_rgba(15,42,54,0.08)]">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4.5 py-3.5 bg-[#f7fbfa]">
                  <button
                    type="button"
                    onClick={() => setShowCitations((prev) => !prev)}
                    className="flex items-center gap-2 text-xs font-bold text-[#0f3d44] hover:text-[#175862] transition cursor-pointer"
                  >
                    {showCitations ? (
                      <ChevronDown className="w-4 h-4 text-[#12464e]" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    )}
                    <BookOpen className="w-3.5 h-3.5 text-[#12464e]" />
                    <span>IWGDF 2023 Audit Citations ({citations.length})</span>
                    <span className="text-[11px] font-medium text-slate-500 hidden sm:inline">
                      — optional medicolegal / insurance reference
                    </span>
                  </button>

                  <label className="flex items-center gap-2 text-[11.5px] font-medium text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeCitationsInExport}
                      onChange={(e) => setIncludeCitationsInExport(e.target.checked)}
                      className="rounded border-[#12464e]/25 text-[#12464e] focus:ring-[#12464e]/30"
                    />
                    <span>Include in Copy / Export</span>
                  </label>
                </div>

                {showCitations && (
                  <div className="p-4 border-t border-[#12464e]/[0.08] grid grid-cols-1 md:grid-cols-2 gap-3 bg-white">
                    {citations.map((c, idx) => (
                      <div
                        key={c.id || idx}
                        className="p-3.5 rounded-xl bg-[#f8fbfa] border border-[#12464e]/[0.09] text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#0f3d44]">{c.id}</span>
                          <span className="px-2 py-0.5 text-[10.5px] font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                            {c.grade || 'Strong'}
                          </span>
                        </div>
                        <p className="font-bold text-slate-800">{c.title}</p>
                        <p className="text-[11.5px] text-slate-600 leading-relaxed">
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
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Topical Wound Dressing Orders */}
              <div className="p-5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_8px_22px_-12px_rgba(15,42,54,0.10)] space-y-3.5 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-[#e8f4f3] text-[#12464e] border border-[#12464e]/12 flex items-center justify-center shrink-0">
                      <Layers className="w-4.5 h-4.5" />
                    </div>
                    <h4 className="font-extrabold text-[13.5px] text-[#0f3d44]">
                      Topical Wound Dressing Orders
                    </h4>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-[#edf6f5] text-[#0f3d44] border border-[#12464e]/12 whitespace-nowrap">
                    Wound Care
                  </span>
                </div>
                {Array.isArray(orders.dressings) && orders.dressings.length > 0 ? (
                  <ul className="space-y-2 flex-1">
                    {orders.dressings.map((d, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2.5 text-[12.5px] text-slate-700 bg-[#f7fbfa] border border-[#12464e]/[0.07] rounded-xl px-3.5 py-2.5 leading-snug"
                      >
                        <span className="w-2 h-2 rounded-full bg-[#12464e] mt-1.5 shrink-0" />
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-[12.5px] text-slate-500 italic bg-[#f7fbfa] border border-[#12464e]/[0.07] rounded-xl px-3.5 py-3">
                    None emitted by automated draft — per attending physician clinical discretion.
                  </div>
                )}
              </div>

              {/* Antimicrobial / Pharmacotherapy */}
              <div className="p-5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_8px_22px_-12px_rgba(15,42,54,0.10)] space-y-3.5 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 border border-sky-200/80 flex items-center justify-center shrink-0">
                      <Stethoscope className="w-4.5 h-4.5" />
                    </div>
                    <h4 className="font-extrabold text-[13.5px] text-[#0f3d44]">
                      Antimicrobial / Pharmacotherapy
                    </h4>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-sky-50 text-sky-800 border border-sky-200/80 whitespace-nowrap">
                    Pharmacy
                  </span>
                </div>
                {Array.isArray(orders.medications) && orders.medications.length > 0 ? (
                  <ul className="space-y-2 flex-1">
                    {orders.medications.map((m, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2.5 text-[12.5px] text-slate-700 bg-sky-50/45 border border-sky-200/60 rounded-xl px-3.5 py-2.5 leading-snug"
                      >
                        <span className="w-2 h-2 rounded-full bg-sky-600 mt-1.5 shrink-0" />
                        <span>{m}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-[12.5px] text-slate-500 italic bg-sky-50/45 border border-sky-200/60 rounded-xl px-3.5 py-3">
                    Per attending physician clinical discretion.
                  </div>
                )}
              </div>

              {/* Biomechanical Offloading */}
              <div className="p-5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_8px_22px_-12px_rgba(15,42,54,0.10)] space-y-3.5 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 border border-amber-200/80 flex items-center justify-center shrink-0">
                      <Activity className="w-4.5 h-4.5" />
                    </div>
                    <h4 className="font-extrabold text-[13.5px] text-[#0f3d44]">
                      Biomechanical Offloading
                    </h4>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200/80 whitespace-nowrap">
                    Offloading
                  </span>
                </div>
                <div className="text-[12.5px] text-slate-700 leading-relaxed bg-amber-50/45 border border-amber-200/60 rounded-xl px-4 py-3 flex-1">
                  {orders.offloading || 'Per attending physician clinical discretion (inspect for infection/ischemia prior to offloading selection).'}
                </div>
              </div>

              {/* Follow-Up Schedule */}
              <div className="p-5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_8px_22px_-12px_rgba(15,42,54,0.10)] space-y-3.5 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/80 flex items-center justify-center shrink-0">
                      <Clock className="w-4.5 h-4.5" />
                    </div>
                    <h4 className="font-extrabold text-[13.5px] text-[#0f3d44]">
                      Follow-Up Schedule
                    </h4>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/80 whitespace-nowrap">
                    Monitoring
                  </span>
                </div>
                <div className="text-[12.5px] text-slate-700 leading-relaxed bg-emerald-50/45 border border-emerald-200/60 rounded-xl px-4 py-3 flex-1">
                  Suggested reassessment:{' '}
                  <strong className="text-[#0f3d44]">
                    {orders.follow_up || 'Per attending physician clinical schedule'}
                  </strong>
                </div>
              </div>
            </div>

            {/* Clinical Verification Guardrail Strip */}
            <div className="p-4 rounded-2xl bg-gradient-to-r from-[#eef7f6] to-[#f8fcfb] border border-[#12464e]/12 flex items-start gap-3">
              <div className="w-8 h-8 rounded-full bg-[#12464e] text-[#aceba7] flex items-center justify-center shrink-0 mt-0.5">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="space-y-0.5">
                <p className="text-[12px] font-extrabold text-[#0f3d44]">
                  Clinical Verification Guardrail
                </p>
                <p className="text-[12px] text-slate-600 leading-relaxed">
                  Automated draft orders require bedside confirmation of peripheral perfusion, active infection criteria, probe-to-bone depth, antibiotic allergies, and renal function (eGFR) prior to e-Rx sign-off.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Unified Frosted Footer */}
      <div className="px-6 py-3.5 border-t border-[#12464e]/[0.09] bg-[#f6faf9]/92 backdrop-blur-md flex flex-wrap items-center justify-between gap-3 shrink-0">
        <span className="text-[11.5px] font-medium text-slate-500">
          Draft generated for attending physician review — final clinical sign-off required before EHR filing.
        </span>
        <div className="flex flex-wrap items-center gap-2.5 ml-auto">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full text-xs font-semibold text-slate-600 hover:text-[#0f3d44] hover:bg-[#12464e]/[0.06] transition-colors fluid-pressable cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleCopySoap}
            disabled={!scribeData}
            className="px-4 py-2 rounded-full text-xs font-bold text-[#0f3d44] bg-white/90 hover:bg-white border border-[#12464e]/15 shadow-[0_2px_8px_-3px_rgba(15,42,54,0.10),inset_0_1px_0_rgba(255,255,255,0.95)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700">Copied Note!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[#12464e]/75" />
                <span>Copy Full Note</span>
              </>
            )}
          </button>
          {typeof onApplyToChartNotes === 'function' && (
            <button
              type="button"
              onClick={handleSaveToChart}
              disabled={!scribeData}
              className="px-5 py-2.5 rounded-full text-xs font-bold text-white bg-gradient-to-b from-[#16555f] to-[#0f3d44] hover:from-[#1a626d] hover:to-[#12464e] shadow-[0_10px_24px_-10px_rgba(15,61,68,0.58),inset_0_1px_0_rgba(255,255,255,0.22)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {appliedToChart ? (
                <Check className="w-3.5 h-3.5 text-[#aceba7]" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-[#aceba7]" />
              )}
              <span>{appliedToChart ? 'Saved to Chart Notes' : 'Save SOAP to Chart Notes'}</span>
            </button>
          )}
        </div>
      </div>
    </FluidModal>
  )
}
