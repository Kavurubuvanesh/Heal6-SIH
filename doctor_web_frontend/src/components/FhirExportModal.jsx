import React, { useState, useEffect, useCallback } from 'react'
import {
  X,
  Download,
  Copy,
  Check,
  FileCode,
  Layers,
  Network,
  ExternalLink,
  ShieldCheck,
  Database,
  Cpu,
  Activity,
  CheckCircle2,
  RefreshCw,
  AlertTriangle
} from 'lucide-react'
import { fetchFhirBundle, getFhirDownloadUrl, getAuthHeaders } from '../services/api'
import { FluidModal, FluidTabs } from './fluid'

function formatDisplayGender(g) {
  if (!g) return 'Not Recorded'
  const raw = String(g).trim()
  return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()
}

function formatDisplaySite(text) {
  if (!text) return ''
  return String(text)
    .replace(/\bforefoot\b/gi, 'Forefoot')
    .replace(/\bhindfoot\b/gi, 'Hindfoot')
    .replace(/\bmidfoot\b/gi, 'Midfoot')
    .replace(/\bplantar\b/gi, 'Plantar')
    .replace(/\bdorsal\b/gi, 'Dorsal')
}

function formatFhirDateTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16)
  const datePart = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })
  const timePart = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  })
  return `${datePart} · ${timePart}`
}

function formatPriorityTag(p) {
  if (!p) return 'Routine'
  const low = String(p).trim().toLowerCase()
  if (low === 'asap') return 'ASAP'
  if (low === 'stat') return 'STAT'
  if (low === 'urgent') return 'Urgent'
  if (low === 'routine') return 'Routine'
  return low.charAt(0).toUpperCase() + low.slice(1)
}

export default function FhirExportModal({
  isOpen,
  onClose,
  patient
}) {
  const [activeTab, setActiveTab] = useState('json')
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [bundle, setBundle] = useState(null)
  const [copied, setCopied] = useState(false)
  const [copiedSnippet, setCopiedSnippet] = useState(null)
  const [rawText, setRawText] = useState('')

  const patientId = patient?.id || ''

  const loadBundle = useCallback(async () => {
    if (!patientId) {
      setBundle(null)
      setRawText('')
      setErrorMsg('No patient record selected. Select a valid patient case to export an authoritative FHIR R4 Bundle.')
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const res = await fetchFhirBundle(patientId)
      if (res.success && res.data) {
        setBundle(res.data)
        setRawText(JSON.stringify(res.data, null, 2))
      } else {
        setBundle(null)
        setRawText('')
        setErrorMsg(
          res.error ||
          'Unable to load the authoritative HL7 FHIR R4 Bundle from the clinical server. Retry once connected.'
        )
      }
    } catch (err) {
      setBundle(null)
      setRawText('')
      setErrorMsg(err?.message || 'Unable to reach the FHIR R4 export endpoint.')
    } finally {
      setLoading(false)
    }
  }, [patientId])

  useEffect(() => {
    if (!isOpen) return
    loadBundle()
  }, [isOpen, loadBundle])

  const handleCopy = async () => {
    if (!rawText) return
    try {
      await navigator.clipboard.writeText(rawText)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch (err) {
      console.error('Failed to copy FHIR bundle:', err)
    }
  }

  const handleCopySnippet = async (id, text) => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedSnippet(id)
      setTimeout(() => setCopiedSnippet((prev) => (prev === id ? null : prev)), 2200)
    } catch {
      // Ignore clipboard permission errors
    }
  }

  const handleDownload = async () => {
    if (!rawText && !patientId) return
    const triggerBlobDownload = (blobObj) => {
      const url = URL.createObjectURL(blobObj)
      const a = document.createElement('a')
      a.href = url
      a.download = `Heal6_FHIR_R4_${patientId || 'export'}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    }
    if (patientId) {
      try {
        const res = await fetch(getFhirDownloadUrl(patientId), { headers: getAuthHeaders() })
        if (res.ok) {
          const blob = await res.blob()
          triggerBlobDownload(blob)
          return
        }
      } catch {
        // Fallback to cached rawText below
      }
    }
    if (rawText) {
      triggerBlobDownload(new Blob([rawText], { type: 'application/fhir+json' }))
    }
  }

  const entries = bundle?.entry || []
  const patientResource = entries.find((e) => e.resource?.resourceType === 'Patient')?.resource
  const reportResource = entries.find((e) => e.resource?.resourceType === 'DiagnosticReport')?.resource
  const conditionResource = entries.find((e) => e.resource?.resourceType === 'Condition')?.resource
  const observationResources = entries.filter((e) => e.resource?.resourceType === 'Observation').map((e) => e.resource)
  const medicationRequests = entries.filter((e) => e.resource?.resourceType === 'MedicationRequest').map((e) => e.resource)
  const serviceRequests = entries.filter((e) => e.resource?.resourceType === 'ServiceRequest').map((e) => e.resource)
  const carePlanResource = entries.find((e) => e.resource?.resourceType === 'CarePlan')?.resource
  const diabetesTypeExt = patientResource?.extension?.find((ext) => String(ext?.url || '').endsWith('/diabetes-type'))?.valueString
  const hba1cExt = patientResource?.extension?.find((ext) => String(ext?.url || '').endsWith('/hba1c'))?.valueString
  const hba1cObs = observationResources.find((o) => o.code?.coding?.[0]?.code === '4548-4')
  const hba1cDisplay = hba1cObs?.valueQuantity?.value != null
    ? `${hba1cObs.valueQuantity.value}%`
    : (hba1cExt || (patient?.hba1c && String(patient.hba1c).toLowerCase() !== 'not recorded' ? patient.hba1c : 'Not Recorded'))
  const conditionVerCode = conditionResource?.verificationStatus?.coding?.[0]?.code || 'provisional'
  const fhirBundleEndpoint = patientId ? getFhirDownloadUrl(patientId).replace(/\/download$/, '') : ''
  const epicSnippet = `POST https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4/Bundle\nAuthorization: Bearer [SMART_ON_FHIR_ACCESS_TOKEN]\nContent-Type: application/fhir+json`
  const endpointSnippet = `GET ${fhirBundleEndpoint || '/api/v1/fhir/Bundle/{patient_id}'}\nAccept: application/fhir+json`
  const payloadSizeKb = rawText ? (new TextEncoder().encode(rawText).length / 1024).toFixed(1) : '0.0'

  return (
    <FluidModal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      maxWidthClass="max-w-4xl"
      ariaLabel="HL7 FHIR R4 Export"
      panelClassName="rounded-[28px] max-h-[92vh] flex flex-col my-6 bg-white/95 backdrop-blur-2xl border border-white/85 shadow-[0_36px_90px_-20px_rgba(12,38,48,0.34),0_6px_20px_-6px_rgba(12,38,48,0.12),inset_0_1.5px_0_rgba(255,255,255,0.96)] text-slate-900"
    >
      {/* Luminous Light-Glass Header */}
      <div className="bg-gradient-to-b from-[#edf7f6]/95 via-[#f4faf9]/90 to-white/95 backdrop-blur-xl px-6 py-4 border-b border-[#12464e]/[0.09] shrink-0">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#16555f] to-[#0f3d44] text-[#aceba7] shadow-[0_8px_20px_-8px_rgba(15,61,68,0.55),inset_0_1px_0_rgba(255,255,255,0.22)] flex items-center justify-center shrink-0">
              <Network className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-[15.5px] font-extrabold text-[#0f3d44] tracking-[-0.015em] leading-snug">
                  HL7® FHIR® R4 Interoperability Gateway
                </h3>
                <span className="bg-[#12464e]/[0.07] text-[#0f3d44] border border-[#12464e]/12 text-[10.5px] font-mono font-bold px-2.5 py-0.5 rounded-full">
                  R4 v4.0.1
                </span>
                <span className="bg-[#12464e]/[0.07] text-[#0f3d44] border border-[#12464e]/12 text-[10.5px] font-bold px-2.5 py-0.5 rounded-full">
                  Document Bundle
                </span>
              </div>
              <p className="text-[12px] text-slate-500 font-medium mt-0.5">
                LOINC®, SNOMED CT®, and UCUM standard-coded clinical export (provisional until physician sign-off)
              </p>
            </div>
          </div>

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

      {/* Integrated Navigation & Terminology Toolbar */}
      <div className="bg-[#f7fbfa] px-6 py-3 border-b border-[#12464e]/[0.08] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <FluidTabs
          layoutId="fhir-modal-tabs"
          tone="teal"
          size="sm"
          activeId={activeTab}
          onChange={setActiveTab}
          ariaLabel="FHIR export view"
          tabs={[
            { id: 'json', label: 'Bundle JSON', icon: FileCode, count: entries.length },
            { id: 'resources', label: 'Clinical Resources', icon: Layers, count: entries.length },
            { id: 'interop', label: 'EHR Directives', icon: ExternalLink }
          ]}
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <span
            title="LOINC 39135-9 — Wound Assessment / SINBAD Score"
            className="bg-white border border-[#12464e]/12 text-[#0f3d44] rounded-full px-2.5 py-0.5 text-[10.5px] font-mono font-semibold"
          >
            LOINC 39135-9
          </span>
          <span
            title="LOINC 89260-4 — Wound Surface Area (cm²)"
            className="bg-white border border-[#12464e]/12 text-[#0f3d44] rounded-full px-2.5 py-0.5 text-[10.5px] font-mono font-semibold"
          >
            LOINC 89260-4
          </span>
          <span
            title="SNOMED CT 371087003 — Diabetic Foot Ulcer (Active Ulcer Only)"
            className="bg-white border border-[#12464e]/12 text-[#0f3d44] rounded-full px-2.5 py-0.5 text-[10.5px] font-mono font-semibold"
          >
            SNOMED 371087003
          </span>
          <span
            title="UCUM Units — cm2, %, {pixels}/cm"
            className="bg-white border border-[#12464e]/12 text-[#0f3d44] rounded-full px-2.5 py-0.5 text-[10.5px] font-mono font-semibold"
          >
            UCUM
          </span>
        </div>
      </div>

      {/* Tab Content Area */}
      <div className="p-6 overflow-y-auto flex-1 bg-gradient-to-b from-[#f8fcfb] via-[#fbfefd] to-white font-sans">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3">
            <RefreshCw className="w-7 h-7 text-[#12464e] animate-spin" />
            <p className="text-xs text-slate-600 font-medium">
              Serializing authoritative patient record into HL7 FHIR R4 Bundle...
            </p>
          </div>
        ) : errorMsg ? (
          <div className="py-14 flex flex-col items-center justify-center text-center gap-4 max-w-md mx-auto">
            <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200/80 flex items-center justify-center">
              <AlertTriangle className="w-7 h-7 text-rose-600" />
            </div>
            <div className="space-y-1.5">
              <p className="text-[15px] font-extrabold text-[#0f3d44]">FHIR R4 Export Unavailable</p>
              <p className="text-xs text-slate-600 leading-relaxed">{errorMsg}</p>
              <p className="text-[11.5px] text-amber-700 font-medium">
                For clinical safety, Heal6 does not synthesize placeholder FHIR records when the server record cannot be loaded.
              </p>
            </div>
            <button
              type="button"
              onClick={loadBundle}
              className="px-5 py-2.5 rounded-full text-xs font-bold text-white bg-gradient-to-b from-[#16555f] to-[#0f3d44] hover:from-[#1a626d] hover:to-[#12464e] shadow-[0_10px_24px_-10px_rgba(15,61,68,0.58),inset_0_1px_0_rgba(255,255,255,0.22)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry FHIR Export</span>
            </button>
          </div>
        ) : activeTab === 'json' ? (
          <div className="rounded-2xl overflow-hidden border border-[#0f2930]/20 bg-[#0c171d] shadow-[0_14px_34px_-14px_rgba(10,28,36,0.45)]">
            <div className="px-4 py-2.5 bg-white/[0.04] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1.5" aria-hidden="true">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-400/75" />
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-300/75" />
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/75" />
                </div>
                <code className="text-[11px] font-mono font-semibold text-teal-200">
                  application/fhir+json
                </code>
                <span className="text-[11px] font-sans fluid-metric font-semibold text-slate-300 bg-white/[0.08] px-2 py-0.5 rounded-full">
                  {payloadSizeKb} KB
                </span>
              </div>

              <button
                type="button"
                onClick={handleCopy}
                disabled={!rawText}
                className="px-3 py-1 rounded-full text-[11px] font-bold bg-white/10 hover:bg-white/18 text-teal-100 border border-white/15 transition-colors fluid-pressable inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="p-4.5 text-[11.5px] font-mono text-emerald-300 overflow-x-auto max-h-[460px] leading-relaxed select-all">
              {rawText}
            </pre>
          </div>
        ) : activeTab === 'resources' ? (
          <div className="space-y-4">
            {reportResource && (
              <div className="p-4.5 rounded-2xl bg-white border border-[#12464e]/12 shadow-[0_6px_18px_-10px_rgba(15,42,54,0.08)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-[#e8f4f3] text-[#0f3d44] font-mono font-bold text-[11px] px-2.5 py-0.5 rounded-full border border-[#12464e]/14">
                      DiagnosticReport
                    </span>
                    <span className="font-extrabold text-[#0f3d44] text-[13px]">{reportResource.code?.text}</span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                      reportResource.status === 'final'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        reportResource.status === 'final' ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    {reportResource.status === 'final' ? 'Final' : 'Preliminary'}
                  </span>
                </div>
                <p className="font-sans text-[13px] text-slate-700 leading-relaxed bg-[#f7fbfa] p-3.5 rounded-xl border border-[#12464e]/[0.08]">
                  {reportResource.conclusion}
                </p>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] text-slate-500">
                  <span>
                    Performer: <strong className="text-[#0f3d44]">{reportResource.performer?.[0]?.display || '—'}</strong>
                  </span>
                  <span className="fluid-metric">
                    Issued: <strong className="text-[#0f3d44]">{formatFhirDateTime(reportResource.issued)}</strong>
                  </span>
                </div>
              </div>
            )}

            {patientResource && (
              <div className="p-4.5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_6px_18px_-10px_rgba(15,42,54,0.08)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="bg-sky-50 text-sky-800 font-mono font-bold text-[11px] px-2.5 py-0.5 rounded-full border border-sky-200/80">
                      Patient
                    </span>
                    <span className="font-extrabold text-[#0f3d44] text-[13px]">{patientResource.name?.[0]?.text}</span>
                  </div>
                  <span className="text-[11px] font-mono font-semibold text-[#0f3d44] bg-[#edf6f5] px-2.5 py-0.5 rounded-full border border-[#12464e]/10">
                    MRN: {patientResource.id}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="bg-[#f8fbfa] p-3 rounded-xl border border-[#12464e]/[0.08]">
                    <span className="text-[10.5px] text-slate-500 uppercase tracking-[0.06em] font-bold">Gender</span>
                    <p className="font-bold text-[13px] text-[#0f3d44] mt-0.5">
                      {formatDisplayGender(patientResource.gender)}
                    </p>
                  </div>
                  <div className="bg-[#f8fbfa] p-3 rounded-xl border border-[#12464e]/[0.08]">
                    <span className="text-[10.5px] text-slate-500 uppercase tracking-[0.06em] font-bold">Diabetes Type</span>
                    <p className="font-bold text-[13px] text-[#0f3d44] mt-0.5">
                      {diabetesTypeExt || 'Not Recorded'}
                    </p>
                  </div>
                  <div className="bg-[#f8fbfa] p-3 rounded-xl border border-[#12464e]/[0.08]">
                    <span className="text-[10.5px] text-slate-500 uppercase tracking-[0.06em] font-bold">HbA1c</span>
                    <p className={`font-bold text-[13px] mt-0.5 fluid-metric ${hba1cDisplay === 'Not Recorded' ? 'text-amber-700' : 'text-[#0f3d44]'}`}>
                      {hba1cDisplay}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {conditionResource ? (
              <div className="p-4.5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_6px_18px_-10px_rgba(15,42,54,0.08)] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-rose-50 text-rose-700 font-mono font-bold text-[11px] px-2.5 py-0.5 rounded-full border border-rose-200/80">
                      Condition
                    </span>
                    <span className="font-extrabold text-[#0f3d44] text-[13px]">
                      {formatDisplaySite(conditionResource.code?.text)}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                      conditionVerCode === 'confirmed'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        conditionVerCode === 'confirmed' ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    {conditionVerCode === 'confirmed' ? 'Confirmed Active' : 'Provisional'}
                  </span>
                </div>
                <p className="text-[12px] text-slate-600">
                  SNOMED CT Code:{' '}
                  <code className="text-[#0f3d44] font-mono font-bold bg-[#f2f8f7] px-1.5 py-0.5 rounded">
                    {conditionResource.code?.coding?.[0]?.code || '371087003'}
                  </code>{' '}
                  · Body Site:{' '}
                  <strong className="text-[#0f3d44]">
                    {formatDisplaySite(conditionResource.bodySite?.[0]?.text)}
                  </strong>
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[#f8fbfa] border border-[#12464e]/10 text-xs text-slate-600">
                No active DFU <code className="text-[#0f3d44] font-mono font-semibold">Condition</code> resource emitted (measured ulcer area is 0.0 cm²).
              </div>
            )}

            {(medicationRequests.length > 0 || serviceRequests.length > 0 || carePlanResource) && (
              <div className="p-4.5 rounded-2xl bg-gradient-to-br from-[#eff8f3] to-white border border-emerald-200/80 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="bg-emerald-100/90 text-emerald-900 font-mono font-bold text-[10.5px] px-2.5 py-0.5 rounded-full border border-emerald-200">
                    MedicationRequest / CarePlan / ServiceRequest
                  </span>
                  <span className="font-extrabold text-[#0f3d44] text-[13px]">Physician-Verified Directives</span>
                </div>
                {medicationRequests.length > 0 && (
                  <ul className="space-y-1.5 text-[12.5px] text-slate-700">
                    {medicationRequests.map((rx, idx) => (
                      <li key={rx.id || idx} className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-2 shrink-0" />
                        <span>{rx.medicationCodeableConcept?.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {serviceRequests.length > 0 && (
                  <ul className="space-y-1.5 text-[12.5px] text-slate-800">
                    {serviceRequests.map((sr, idx) => (
                      <li key={sr.id || idx} className="flex items-center flex-wrap gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                        <span className="font-semibold">
                          {sr.code?.text || sr.code?.coding?.[0]?.display || 'Specialist Referral'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200/80">
                          {formatPriorityTag(sr.priority)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {carePlanResource?.description && (
                  <p className="text-[12.5px] text-slate-600 pt-1 leading-relaxed">{carePlanResource.description}</p>
                )}
              </div>
            )}

            <div className="pt-1 space-y-3">
              <h4 className="text-[12px] font-extrabold uppercase tracking-[0.06em] text-[#12464e]/80 flex items-center gap-2">
                <Activity className="w-3.5 h-3.5 text-[#12464e]" />
                Clinical Observations (LOINC &amp; UCUM)
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {observationResources.map((obs, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 bg-white border border-[#12464e]/10 rounded-2xl shadow-[0_4px_14px_-8px_rgba(15,42,54,0.08)] flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-[12.5px] text-slate-800 leading-snug">
                        {obs.code?.text || obs.code?.coding?.[0]?.display}
                      </span>
                      <span className="font-mono font-bold text-[10.5px] text-[#0f3d44] bg-[#edf6f5] px-2 py-0.5 rounded-full border border-[#12464e]/12 shrink-0">
                        {obs.code?.coding?.[0]?.code}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-sans fluid-metric text-[18px] font-extrabold text-[#0f3d44]">
                        {obs.valueQuantity
                          ? `${obs.valueQuantity.value} ${obs.valueQuantity.unit}`
                          : obs.valueInteger !== undefined
                          ? `${obs.valueInteger} / 6`
                          : 'Recorded'}
                      </span>
                      <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 capitalize">
                        {obs.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="p-5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_6px_18px_-10px_rgba(15,42,54,0.08)] space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#edf6f5] border border-[#12464e]/12 text-[#12464e] flex items-center justify-center shrink-0">
                  <Database className="w-4.5 h-4.5" />
                </div>
                <h4 className="font-extrabold text-[#0f3d44] text-[14px]">
                  Epic Systems Integration (FHIR R4 DiagnosticReport API)
                </h4>
              </div>
              <p className="text-[12.5px] text-slate-600 leading-relaxed">
                Epic MyChart and Hyperspace accept Heal6 FHIR R4 document bundles through the standardized{' '}
                <code className="text-[#0f3d44] bg-[#edf6f5] px-1.5 py-0.5 rounded font-mono text-[11.5px]">
                  /api/FHIR/R4/DiagnosticReport
                </code>{' '}
                endpoint using OAuth2 SMART-on-FHIR credentials.
              </p>
              <div className="relative p-3.5 pr-20 bg-[#0c171d] rounded-xl border border-[#0f2930]/30 font-mono text-[11.5px] text-emerald-300 space-y-1">
                <button
                  type="button"
                  onClick={() => handleCopySnippet('epic', epicSnippet)}
                  className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full text-[10.5px] font-sans font-bold bg-white/10 hover:bg-white/20 text-teal-100 border border-white/15 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  {copiedSnippet === 'epic' ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedSnippet === 'epic' ? 'Copied' : 'Copy'}</span>
                </button>
                <div className="break-all">POST https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4/Bundle</div>
                <div className="text-slate-400">Authorization: Bearer [SMART_ON_FHIR_ACCESS_TOKEN]</div>
                <div className="text-slate-400">Content-Type: application/fhir+json</div>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white border border-[#12464e]/10 shadow-[0_6px_18px_-10px_rgba(15,42,54,0.08)] space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200/80 text-sky-700 flex items-center justify-center shrink-0">
                  <Cpu className="w-4.5 h-4.5" />
                </div>
                <h4 className="font-extrabold text-[#0f3d44] text-[14px]">
                  Live Heal6 FHIR R4 Bundle Endpoint
                </h4>
              </div>
              <p className="text-[12.5px] text-slate-600 leading-relaxed">
                EHR connectors can retrieve this record directly in standard{' '}
                <code className="text-[#0f3d44] bg-[#edf6f5] px-1.5 py-0.5 rounded font-mono text-[11.5px]">
                  application/fhir+json
                </code>{' '}
                format. Unverified screenings are flagged{' '}
                <code className="text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded font-mono text-[11.5px]">
                  preliminary
                </code>{' '}
                /{' '}
                <code className="text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded font-mono text-[11.5px]">
                  provisional
                </code>.
              </p>
              <div className="relative p-3.5 pr-20 bg-[#0c171d] rounded-xl border border-[#0f2930]/30 font-mono text-[11.5px] text-emerald-300 space-y-1 break-all">
                <button
                  type="button"
                  onClick={() => handleCopySnippet('endpoint', endpointSnippet)}
                  className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full text-[10.5px] font-sans font-bold bg-white/10 hover:bg-white/20 text-teal-100 border border-white/15 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  {copiedSnippet === 'endpoint' ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedSnippet === 'endpoint' ? 'Copied' : 'Copy'}</span>
                </button>
                <div>GET {fhirBundleEndpoint || '/api/v1/fhir/Bundle/{patient_id}'}</div>
                <div className="text-slate-400">Accept: application/fhir+json</div>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-gradient-to-br from-[#eff8f3] to-white border border-emerald-200/80 flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4.5 h-4.5" />
              </div>
              <div className="space-y-1">
                <h4 className="font-extrabold text-[#0f3d44] text-[14px]">Standards-Based Clinical Export</h4>
                <p className="text-[12.5px] text-slate-600 leading-relaxed">
                  Uses HL7 FHIR R4 v4.0.1 Bundle structure with LOINC, SNOMED CT, and UCUM units. Confirm physician sign-off prior to finalizing any EHR problem-list entry.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Unified Frosted Footer */}
      <div className="bg-[#f6faf9]/92 backdrop-blur-md px-6 py-3.5 border-t border-[#12464e]/[0.09] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 text-[11.5px] font-medium text-slate-500">
          <ShieldCheck className="w-4 h-4 text-[#12464e]" />
          <span>HL7 FHIR Release 4 (v4.0.1) Format</span>
        </div>

        <div className="flex items-center gap-2.5 ml-auto">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!rawText}
            className="px-4 py-2 rounded-full text-xs font-bold text-[#0f3d44] bg-white/90 hover:bg-white border border-[#12464e]/15 shadow-[0_2px_8px_-3px_rgba(15,42,54,0.10),inset_0_1px_0_rgba(255,255,255,0.95)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[#12464e]/75" />
                <span>Copy FHIR JSON</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            disabled={!rawText}
            className="px-5 py-2.5 rounded-full text-xs font-bold text-white bg-gradient-to-b from-[#16555f] to-[#0f3d44] hover:from-[#1a626d] hover:to-[#12464e] shadow-[0_10px_24px_-10px_rgba(15,61,68,0.58),inset_0_1px_0_rgba(255,255,255,0.22)] transition-all fluid-pressable inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <Download className="w-3.5 h-3.5 text-[#aceba7]" />
            <span>Download .json (EHR Import)</span>
          </button>
        </div>
      </div>
    </FluidModal>
  )
}
