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
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, loadBundle, onClose])

  if (!isOpen) return null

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
  const patientResource = entries.find(e => e.resource?.resourceType === 'Patient')?.resource
  const reportResource = entries.find(e => e.resource?.resourceType === 'DiagnosticReport')?.resource
  const conditionResource = entries.find(e => e.resource?.resourceType === 'Condition')?.resource
  const observationResources = entries.filter(e => e.resource?.resourceType === 'Observation').map(e => e.resource)
  const medicationRequests = entries.filter(e => e.resource?.resourceType === 'MedicationRequest').map(e => e.resource)
  const serviceRequests = entries.filter(e => e.resource?.resourceType === 'ServiceRequest').map(e => e.resource)
  const carePlanResource = entries.find(e => e.resource?.resourceType === 'CarePlan')?.resource
  const hba1cObs = observationResources.find(o => o.code?.coding?.[0]?.code === '4548-4')
  const hba1cDisplay = hba1cObs?.valueQuantity?.value != null
    ? `${hba1cObs.valueQuantity.value}%`
    : (patient?.hba1c && String(patient.hba1c).toLowerCase() !== 'not recorded' ? patient.hba1c : 'Not Recorded')
  const conditionVerCode = conditionResource?.verificationStatus?.coding?.[0]?.code || 'provisional'
  const fhirBundleEndpoint = patientId ? getFhirDownloadUrl(patientId).replace(/\/download$/, '') : ''

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="HL7 FHIR R4 Export"
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-slate-900 border border-slate-700/80 dark:border-slate-800 rounded-2xl max-w-4xl w-full shadow-2xl overflow-hidden flex flex-col my-6 max-h-[90vh]"
      >
        {/* Modal Top Bar */}
        <div className="bg-gradient-to-r from-[#0f3d44] via-[#12464e] to-[#17555f] dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 px-6 py-4 border-b border-white/10 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center">
              <Network className="w-5 h-5 text-teal-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-white text-base">HL7® FHIR® R4 Interoperability Gateway</span>
                <span className="bg-teal-950 text-teal-400 text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-teal-800/60">
                  R4 v4.0.1
                </span>
                <span className="bg-slate-800 text-slate-300 text-[10px] font-mono px-2 py-0.5 rounded border border-slate-700">
                  Document Bundle
                </span>
              </div>
              <p className="text-xs text-slate-400">
                LOINC®, SNOMED CT®, and UCUM standard-coded clinical export (provisional until physician sign-off)
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Standard Terminology Badges */}
        <div className="bg-slate-950/60 px-6 py-2.5 border-b border-slate-800 flex flex-wrap items-center gap-2 text-[11px] font-mono">
          <span className="text-slate-400 font-sans text-xs flex items-center gap-1 font-semibold">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-400" /> Terminology Codes:
          </span>
          <span className="bg-slate-800/80 text-cyan-300 px-2 py-0.5 rounded border border-cyan-900/50">
            LOINC 39135-9 <span className="text-slate-400 text-[10px] font-sans">(Wound Assessment / SINBAD)</span>
          </span>
          <span className="bg-slate-800/80 text-emerald-300 px-2 py-0.5 rounded border border-emerald-900/50">
            LOINC 89260-4 <span className="text-slate-400 text-[10px] font-sans">(Surface Area cm²)</span>
          </span>
          <span className="bg-slate-800/80 text-indigo-300 px-2 py-0.5 rounded border border-indigo-900/50">
            SNOMED 371087003 <span className="text-slate-400 text-[10px] font-sans">(DFU — Active Ulcer Only)</span>
          </span>
          <span className="bg-slate-800/80 text-purple-300 px-2 py-0.5 rounded border border-purple-900/50">
            UCUM: cm2, %, {'{pixels}'}/cm
          </span>
        </div>

        {/* Navigation Tabs */}
        <div className="bg-slate-900 px-6 pt-3 border-b border-slate-800 flex gap-2">
          <button
            onClick={() => setActiveTab('json')}
            className={`px-4 py-2 text-xs font-semibold rounded-t-lg transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'json'
                ? 'bg-slate-950 text-teal-400 border-t-2 border-teal-400'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <FileCode className="w-3.5 h-3.5" />
            <span>FHIR Document Bundle JSON</span>
            <span className="text-[10px] bg-slate-800 px-1.5 py-0.2 rounded font-mono text-slate-300">
              {entries.length} entries
            </span>
          </button>

          <button
            onClick={() => setActiveTab('resources')}
            className={`px-4 py-2 text-xs font-semibold rounded-t-lg transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'resources'
                ? 'bg-slate-950 text-teal-400 border-t-2 border-teal-400'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Standard Clinical Resources</span>
            <span className="text-[10px] bg-slate-800 px-1.5 py-0.2 rounded font-mono text-slate-300">
              {entries.length} resources
            </span>
          </button>

          <button
            onClick={() => setActiveTab('interop')}
            className={`px-4 py-2 text-xs font-semibold rounded-t-lg transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'interop'
                ? 'bg-slate-950 text-teal-400 border-t-2 border-teal-400'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>EHR Integration Directives</span>
          </button>
        </div>

        {/* Tab Content Area */}
        <div className="p-6 overflow-y-auto flex-1 bg-slate-950 font-sans">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3">
              <RefreshCw className="w-8 h-8 text-teal-400 animate-spin" />
              <p className="text-xs text-slate-400 font-mono">Serializing authoritative patient record into HL7 FHIR R4 Bundle...</p>
            </div>
          ) : errorMsg ? (
            <div className="py-14 flex flex-col items-center justify-center text-center gap-4 max-w-md mx-auto">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center">
                <AlertTriangle className="w-6 h-6 text-rose-400" />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-bold text-white">FHIR R4 Export Unavailable</p>
                <p className="text-xs text-slate-400 leading-relaxed">{errorMsg}</p>
                <p className="text-[11px] text-amber-400/90">
                  For clinical safety, Heal6 does not synthesize placeholder FHIR records when the server record cannot be loaded.
                </p>
              </div>
              <button
                onClick={loadBundle}
                className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry FHIR Export</span>
              </button>
            </div>
          ) : activeTab === 'json' ? (
            <div className="relative">
              <div className="flex items-center justify-between pb-3 text-xs text-slate-400">
                <span>Standard MIME: <code className="text-teal-400 font-mono">application/fhir+json</code></span>
                <span className="font-mono text-[11px]">Size: {(new TextEncoder().encode(rawText).length / 1024).toFixed(1)} KB</span>
              </div>
              <pre className="p-4 bg-slate-900/90 border border-slate-800 rounded-xl text-[11px] font-mono text-emerald-400 overflow-x-auto max-h-[480px] leading-relaxed select-all">
                {rawText}
              </pre>
            </div>
          ) : activeTab === 'resources' ? (
            <div className="space-y-4">
              {reportResource && (
                <div className="p-4 rounded-xl bg-slate-900 border border-teal-500/30">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="bg-teal-950 text-teal-300 font-mono text-xs px-2 py-0.5 rounded border border-teal-800">
                        DiagnosticReport
                      </span>
                      <span className="font-bold text-white text-xs">{reportResource.code?.text}</span>
                    </div>
                    <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
                      reportResource.status === 'final' ? 'bg-emerald-950 text-emerald-400' : 'bg-amber-950 text-amber-300'
                    }`}>
                      Status: {reportResource.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed bg-slate-950 p-2.5 rounded-lg border border-slate-800 mb-2 font-mono">
                    {reportResource.conclusion}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                    <span>Performer: <strong className="text-slate-200">{reportResource.performer?.[0]?.display}</strong></span>
                    <span>Issued: <strong className="text-slate-200 font-mono">{reportResource.issued?.slice(0, 16)}</strong></span>
                  </div>
                </div>
              )}

              {patientResource && (
                <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="bg-blue-950 text-blue-300 font-mono text-xs px-2 py-0.5 rounded border border-blue-800">
                        Patient
                      </span>
                      <span className="font-bold text-white text-xs">{patientResource.name?.[0]?.text}</span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400">MRN: {patientResource.id}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-3 text-xs">
                    <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                      <span className="text-[10px] text-slate-500 uppercase font-bold">Gender</span>
                      <p className="font-semibold text-slate-200">{patientResource.gender}</p>
                    </div>
                    <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                      <span className="text-[10px] text-slate-500 uppercase font-bold">Diabetes Type</span>
                      <p className="font-semibold text-slate-200">{patientResource.extension?.[0]?.valueString || 'Not Recorded'}</p>
                    </div>
                    <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                      <span className="text-[10px] text-slate-500 uppercase font-bold">HbA1c</span>
                      <p className="font-semibold text-amber-400">{hba1cDisplay}</p>
                    </div>
                  </div>
                </div>
              )}

              {conditionResource ? (
                <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <span className="bg-rose-950 text-rose-300 font-mono text-xs px-2 py-0.5 rounded border border-rose-800">
                        Condition
                      </span>
                      <span className="font-bold text-white text-xs">{conditionResource.code?.text}</span>
                    </div>
                    <span className={`text-[10px] font-mono font-semibold ${
                      conditionVerCode === 'confirmed' ? 'text-emerald-400' : 'text-amber-300'
                    }`}>
                      {conditionVerCode === 'confirmed' ? 'Confirmed Active' : 'Provisional (Pending Physician Sign-Off)'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    SNOMED CT Code: <code className="text-rose-300 font-mono">{conditionResource.code?.coding?.[0]?.code || '371087003'}</code> • Body Site: <strong className="text-slate-200">{conditionResource.bodySite?.[0]?.text}</strong>
                  </p>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-400">
                  No active DFU <code className="text-teal-300 font-mono">Condition</code> resource emitted (measured ulcer area is 0.0 cm²).
                </div>
              )}

              {(medicationRequests.length > 0 || serviceRequests.length > 0 || carePlanResource) && (
                <div className="p-4 rounded-xl bg-slate-900 border border-emerald-500/30 space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="bg-emerald-950 text-emerald-300 font-mono text-xs px-2 py-0.5 rounded border border-emerald-800">
                      MedicationRequest / CarePlan / ServiceRequest
                    </span>
                    <span className="font-bold text-white text-xs">Physician-Verified Directives</span>
                  </div>
                  {medicationRequests.length > 0 && (
                    <ul className="space-y-1 text-xs text-slate-300 list-disc list-inside">
                      {medicationRequests.map((rx, idx) => (
                        <li key={rx.id || idx}>{rx.medicationCodeableConcept?.text}</li>
                      ))}
                    </ul>
                  )}
                  {serviceRequests.length > 0 && (
                    <ul className="space-y-1 text-xs text-amber-300 list-disc list-inside">
                      {serviceRequests.map((sr, idx) => (
                        <li key={sr.id || idx}>
                          {sr.code?.text || sr.code?.coding?.[0]?.display || 'Specialist Referral'} ({sr.priority || 'routine'})
                        </li>
                      ))}
                    </ul>
                  )}
                  {carePlanResource?.description && (
                    <p className="text-xs text-slate-400 pt-1">{carePlanResource.description}</p>
                  )}
                </div>
              )}

              <div className="pt-2">
                <h4 className="text-xs font-bold text-slate-300 mb-3 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-teal-400" />
                  Clinical Observations (LOINC &amp; UCUM):
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {observationResources.map((obs, idx) => (
                    <div key={idx} className="p-3 bg-slate-900/90 border border-slate-800 rounded-xl">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-slate-200">{obs.code?.text || obs.code?.coding?.[0]?.display}</span>
                        <span className="font-mono text-[10px] text-teal-400 bg-teal-950/60 px-1.5 py-0.5 rounded border border-teal-900/40">
                          {obs.code?.coding?.[0]?.code}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between mt-2">
                        <span className="text-lg font-bold font-mono text-white">
                          {obs.valueQuantity ? `${obs.valueQuantity.value} ${obs.valueQuantity.unit}` : obs.valueInteger !== undefined ? `${obs.valueInteger} / 6` : 'Recorded'}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono">Status: {obs.status}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <h4 className="font-bold text-white text-sm mb-2 flex items-center gap-2">
                  <Database className="w-4 h-4 text-teal-400" />
                  Epic Systems Integration (FHIR R4 DiagnosticReport API)
                </h4>
                <p className="text-slate-400 leading-relaxed mb-3">
                  Epic MyChart and Hyperspace accept Heal6 FHIR R4 document bundles through the standardized <code className="text-teal-300 font-mono">/api/FHIR/R4/DiagnosticReport</code> endpoint using OAuth2 SMART-on-FHIR credentials.
                </p>
                <div className="p-3 bg-slate-950 rounded-lg border border-slate-800 font-mono text-[11px] text-slate-300 space-y-1">
                  <div>POST https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4/Bundle</div>
                  <div className="text-slate-500">Authorization: Bearer [SMART_ON_FHIR_ACCESS_TOKEN]</div>
                  <div className="text-slate-500">Content-Type: application/fhir+json</div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <h4 className="font-bold text-white text-sm mb-2 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-cyan-400" />
                  Live Heal6 FHIR R4 Bundle Endpoint
                </h4>
                <p className="text-slate-400 leading-relaxed mb-3">
                  EHR connectors can retrieve this record directly in standard <code className="text-teal-300 font-mono">application/fhir+json</code> format. Unverified screenings are flagged <code className="text-amber-300 font-mono">preliminary</code>/<code className="text-amber-300 font-mono">provisional</code>.
                </p>
                <div className="p-3 bg-slate-950 rounded-lg border border-slate-800 font-mono text-[11px] text-slate-300 space-y-1 break-all">
                  <div>GET {fhirBundleEndpoint || '/api/v1/fhir/Bundle/{patient_id}'}</div>
                  <div className="text-slate-500">Accept: application/fhir+json</div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <h4 className="font-bold text-white text-sm mb-2 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  Standards-Based Clinical Export
                </h4>
                <p className="text-slate-400 leading-relaxed">
                  Uses HL7 FHIR R4 v4.0.1 Bundle structure with LOINC, SNOMED CT, and UCUM units. Confirm physician sign-off prior to finalizing any EHR problem-list entry.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Modal Action Footer */}
        <div className="bg-slate-900 px-6 py-4 border-t border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <ShieldCheck className="w-4 h-4 text-teal-400" />
            <span>HL7 FHIR Release 4 (v4.0.1) Format</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={handleCopy}
              disabled={!rawText}
              className="px-4 py-2 text-xs font-bold text-slate-200 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span className="text-emerald-400">Copied to Clipboard!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-slate-400" />
                  <span>Copy FHIR JSON</span>
                </>
              )}
            </button>

            <button
              onClick={handleDownload}
              disabled={!rawText}
              className="px-5 py-2 text-xs font-bold text-white bg-teal-600 hover:bg-teal-500 disabled:opacity-40 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download .json (EHR Import)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
