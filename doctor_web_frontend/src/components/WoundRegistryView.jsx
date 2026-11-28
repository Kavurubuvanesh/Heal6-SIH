import React, { useState } from 'react'
import {
  Layers,
  Search,
  Download,
  CheckCircle2,
  ShieldAlert,
  ArrowUpDown,
  Clock
} from 'lucide-react'

function normalizeTissue(tb) {
  if (!tb || typeof tb !== 'object') {
    return { gran: 0, slough: 0, necr: 0 }
  }
  const gran = Math.round(Number(tb.granulation ?? tb.gran ?? 0) || 0)
  const slough = Math.round(Number(tb.slough ?? 0) || 0)
  const necr = Math.round(Number(tb.necrotic ?? tb.necr ?? 0) || 0)
  return { gran, slough, necr }
}

function formatAssessedDate(raw) {
  if (!raw) return 'Recorded'
  try {
    const dt = new Date(raw)
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    }
  } catch {}
  return String(raw)
}

export default function WoundRegistryView({
  cases = [],
  onSelectPatientWound
}) {
  const [selectedFilter, setSelectedFilter] = useState('all')
  const [searchTerm, setSearchTerm] = useState('')
  const [sortField, setSortField] = useState('sinbadCurrent')
  const [sortDirection, setSortDirection] = useState('desc')

  const handleSort = (field) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(field)
      setSortDirection('asc')
    }
  }

  // Strictly use real cases from the live backend database (no synthetic schedule datasets)
  const sourceCases = Array.isArray(cases) ? cases : []

  const registryRows = sourceCases.map((c, i) => {
    const sinbad = Number(c.calculatedSinbad ?? c.sinbadScore ?? 0)
    const isCritical = sinbad >= 4
    const isLow = sinbad <= 1
    const areaVal = Number(c.woundAreaCm2 ?? 0)
    const tissue = normalizeTissue(c.tissueBreakdown)
    const verified = Boolean(c.verifiedByDoctor)

    return {
      woundId: c.reportNumber || c.assessmentId || `CASE-${String(i + 1).padStart(3, '0')}`,
      patientName: c.name || 'Unnamed Patient',
      mrn: c.id || `PT-${i + 1}`,
      anatomicalSite: c.locationLabel || 'Unspecified Site',
      sinbadCurrent: sinbad,
      areaCurrent: areaVal.toFixed(2),
      arucoDetected: Boolean(c.arucoDetected),
      tissueState: tissue,
      verified,
      reviewLabel: verified ? (c.reviewStatus || 'Physician Verified') : 'Awaiting Review',
      lastAssessed: formatAssessedDate(c.timestamp || c.generatedAt || c.dateAssessed || c.lastAssessed),
      status: isCritical ? 'High Risk' : isLow ? 'Low Risk' : 'Moderate',
      statusColor: isCritical
        ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 border-rose-200 dark:border-rose-900'
        : isLow
        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
        : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200 dark:border-amber-900'
    }
  })

  const filteredWounds = registryRows
    .filter((w) => {
      const q = searchTerm.toLowerCase()
      const matchesSearch =
        !q ||
        w.patientName.toLowerCase().includes(q) ||
        w.mrn.toLowerCase().includes(q) ||
        w.woundId.toLowerCase().includes(q) ||
        w.anatomicalSite.toLowerCase().includes(q)

      if (selectedFilter === 'critical') return matchesSearch && w.sinbadCurrent >= 4
      if (selectedFilter === 'verified') return matchesSearch && w.verified
      if (selectedFilter === 'pending') return matchesSearch && !w.verified
      return matchesSearch
    })
    .sort((a, b) => {
      let aVal = a[sortField]
      let bVal = b[sortField]
      if (sortField === 'sinbadCurrent' || sortField === 'areaCurrent') {
        aVal = parseFloat(aVal) || 0
        bVal = parseFloat(bVal) || 0
      } else {
        aVal = String(aVal || '').toLowerCase()
        bVal = String(bVal || '').toLowerCase()
      }
      if (aVal < bVal) return sortDirection === 'asc' ? -1 : 1
      if (aVal > bVal) return sortDirection === 'asc' ? 1 : -1
      return 0
    })

  const totalCount = registryRows.length
  const highRiskCount = registryRows.filter((w) => w.sinbadCurrent >= 4).length
  const verifiedCount = registryRows.filter((w) => w.verified).length
  const pendingCount = totalCount - verifiedCount

  const exportCSV = () => {
    const headers = ['Report ID', 'Patient', 'MRN', 'Site', 'SINBAD (/6)', 'Area (cm2)', 'Scale', 'Granulation %', 'Slough %', 'Necrotic %', 'Review Status', 'Risk Tier', 'Date Assessed']
    const rows = filteredWounds.map((w) => [
      w.woundId,
      `"${w.patientName.replace(/"/g, '""')}"`,
      w.mrn,
      `"${w.anatomicalSite.replace(/"/g, '""')}"`,
      w.sinbadCurrent,
      w.areaCurrent,
      w.arucoDetected ? 'ArUco Calibrated' : 'Uncalibrated Est.',
      w.tissueState.gran,
      w.tissueState.slough,
      w.tissueState.necr,
      `"${w.reviewLabel}"`,
      `"${w.status}"`,
      `"${w.lastAssessed}"`
    ])
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n')
    const encodedUri = encodeURI(csvContent)
    const link = document.createElement('a')
    link.setAttribute('href', encodedUri)
    link.setAttribute('download', `heal6_live_wound_registry_${new Date().toISOString().slice(0, 10)}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6 max-w-7xl mx-auto w-full">
      {/* Registry Title & Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#12464e]/10 dark:border-[#223229] pb-4">
        <div>
          <h2 className="text-2xl font-serif-luxury font-bold text-slate-900 dark:text-white tracking-wide">
            Diabetic Foot Ulcer Registry
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live clinical case ledger — showing only verified and queued patients from your database.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={exportCSV}
            disabled={filteredWounds.length === 0}
            className="flex items-center gap-2 px-4 py-2 text-xs font-bold font-serif-luxury text-slate-700 dark:text-slate-200 bg-white/90 dark:bg-[#0e120f]/90 border border-slate-200/80 dark:border-white/10 hover:border-[#aceba7]/50 rounded-2xl shadow-xs transition-all cursor-pointer hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
            <span>Export Registry (CSV)</span>
          </button>
        </div>
      </div>

      {/* Live Metric Quick Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel-luxury p-4 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs uppercase font-mono font-bold text-slate-400 dark:text-slate-500">Tracked Cases</span>
            <div className="text-2xl font-bold font-serif-luxury text-slate-900 dark:text-white mt-0.5">{totalCount} Active</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#aceba7]/20 dark:bg-[#aceba7]/10 text-[#12464e] dark:text-[#aceba7] flex items-center justify-center font-bold border border-[#aceba7]/30 shadow-xs">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel-luxury p-4 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs uppercase font-mono font-bold text-slate-400 dark:text-slate-500">High-Risk SINBAD (≥4)</span>
            <div className="text-2xl font-bold font-serif-luxury text-rose-600 dark:text-rose-400 mt-0.5">
              {highRiskCount} ({totalCount > 0 ? Math.round((highRiskCount / totalCount) * 100) : 0}%)
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center font-bold border border-rose-300 dark:border-rose-800 shadow-xs">
            <ShieldAlert className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel-luxury p-4 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs uppercase font-mono font-bold text-slate-400 dark:text-slate-500">Physician Verified</span>
            <div className="text-2xl font-bold font-serif-luxury text-emerald-600 dark:text-emerald-400 mt-0.5">
              {verifiedCount} / {totalCount}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold border border-emerald-300 dark:border-emerald-800 shadow-xs">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel-luxury p-4 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs uppercase font-mono font-bold text-slate-400 dark:text-slate-500">Pending Review</span>
            <div className="text-2xl font-bold font-serif-luxury text-amber-600 dark:text-amber-400 mt-0.5">
              {pendingCount} Cases
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold border border-amber-300 dark:border-amber-800 shadow-xs">
            <Clock className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filter and Search Toolbar */}
      <div className="bg-white/90 dark:bg-[#0c1524]/85 backdrop-blur-xl p-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by Patient, MRN, Site or Report ID..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 dark:bg-[#0e120f]/80 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-hidden focus:border-[#aceba7] focus:ring-1 focus:ring-[#aceba7] transition-all"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
          {[
            { id: 'all', label: `All (${totalCount})`, active: 'bg-[#12464e] text-[#aceba7] border border-[#aceba7]/30' },
            { id: 'critical', label: `Urgent ≥4 (${highRiskCount})`, active: 'bg-rose-600 text-white border border-rose-400/40' },
            { id: 'pending', label: `Pending (${pendingCount})`, active: 'bg-amber-600 text-white border border-amber-400/40' },
            { id: 'verified', label: `Verified (${verifiedCount})`, active: 'bg-emerald-600 text-white border border-emerald-400/40' }
          ].map((btn) => (
            <button
              key={btn.id}
              onClick={() => setSelectedFilter(btn.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer font-mono ${
                selectedFilter === btn.id
                  ? `${btn.active} shadow-xs`
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {/* Registry Table */}
      <div className="bg-white/95 dark:bg-[#0c1524]/90 backdrop-blur-xl rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-md overflow-x-auto w-full">
        {filteredWounds.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {totalCount === 0
              ? 'No patient wound records in your database yet.'
              : 'No cases match the current search or filter.'}
          </div>
        ) : (
          <table className="w-full text-xs border-collapse min-w-[720px]">
            <thead className="bg-slate-50/90 dark:bg-slate-900/90 border-b border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300 font-bold uppercase text-[10.5px] tracking-wider font-mono">
              <tr>
                <th
                  onClick={() => handleSort('patientName')}
                  className="px-4 py-3.5 text-left w-[24%] cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Patient & ID</span>
                    <ArrowUpDown className="w-3 h-3 opacity-50" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('anatomicalSite')}
                  className="px-4 py-3.5 text-left w-[22%] cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Anatomical Site</span>
                    <ArrowUpDown className="w-3 h-3 opacity-50" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('sinbadCurrent')}
                  className="px-3.5 py-3.5 text-center w-[10%] cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span>SINBAD</span>
                    <ArrowUpDown className="w-3 h-3 opacity-50" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('areaCurrent')}
                  className="px-3.5 py-3.5 text-center w-[13%] cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span>Measured Area</span>
                    <ArrowUpDown className="w-3 h-3 opacity-50" />
                  </div>
                </th>
                <th className="px-3.5 py-3.5 text-center w-[11%]">Tissue</th>
                <th className="px-4 py-3.5 text-left w-[10%]">Review</th>
                <th className="px-4 py-3.5 text-center w-[10%]">Risk Tier</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-slate-700 dark:text-slate-300">
              {filteredWounds.map((wound) => (
                <tr
                  key={`${wound.mrn}-${wound.woundId}`}
                  onClick={() => onSelectPatientWound && onSelectPatientWound(wound.mrn)}
                  className="hover:bg-[#aceba7]/10 dark:hover:bg-[#12464e]/25 transition-colors cursor-pointer group"
                >
                  <td className="px-4 py-3.5 text-left align-top">
                    <div className="flex flex-col">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 text-sm group-hover:text-[#12464e] dark:group-hover:text-[#aceba7] transition-colors leading-tight">
                        {wound.patientName}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        MRN: {wound.mrn} • {wound.woundId}
                      </span>
                    </div>
                  </td>

                  <td className="px-4 py-3.5 text-left align-top">
                    <div className="flex flex-col">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 leading-tight">
                        {wound.anatomicalSite}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        Assessed: {wound.lastAssessed}
                      </span>
                    </div>
                  </td>

                  <td className="px-3.5 py-3.5 text-center align-top">
                    <div className="flex flex-col items-center">
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                        {wound.sinbadCurrent} / 6
                      </span>
                    </div>
                  </td>

                  <td className="px-3.5 py-3.5 text-center align-top">
                    <div className="flex flex-col items-center font-mono">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {wound.areaCurrent} cm²
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        {wound.arucoDetected ? 'ArUco Calibrated' : 'Uncalibrated Est.'}
                      </span>
                    </div>
                  </td>

                  <td className="px-3.5 py-3.5 text-center align-top">
                    <div className="flex flex-col items-center">
                      <div
                        className="w-18 h-2 rounded-full bg-slate-200 dark:bg-slate-800 flex overflow-hidden cursor-help shadow-inner"
                        title={`Granulation: ${wound.tissueState.gran}% | Slough: ${wound.tissueState.slough}% | Necrotic: ${wound.tissueState.necr}%`}
                      >
                        <div style={{ width: `${wound.tissueState.gran}%` }} className="bg-emerald-500 h-full" />
                        <div style={{ width: `${wound.tissueState.slough}%` }} className="bg-amber-400 h-full" />
                        <div style={{ width: `${wound.tissueState.necr}%` }} className="bg-rose-500 h-full" />
                      </div>
                      <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono mt-0.5">
                        {wound.tissueState.gran}% G
                      </span>
                    </div>
                  </td>

                  <td className="px-4 py-3.5 text-left align-top">
                    <span className={`text-xs font-semibold block leading-snug ${wound.verified ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                      {wound.reviewLabel}
                    </span>
                  </td>

                  <td className="px-4 py-3.5 text-center align-top">
                    <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border inline-block whitespace-nowrap font-mono ${wound.statusColor}`}>
                      {wound.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
