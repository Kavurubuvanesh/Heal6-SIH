import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Layers,
  Search,
  Download,
  FileJson,
  CheckCircle2,
  ArrowUpDown,
  Clock,
  RefreshCw,
  FileText,
  ExternalLink,
  Archive,
  ArchiveRestore,
  Stethoscope,
  TrendingDown,
  TrendingUp,
  Minus,
  MapPin,
  Ruler,
  Send,
  Pill,
  Activity,
  Trash2,
  GitMerge
} from 'lucide-react'
import {
  fetchPatientQueue,
  fetchPatientHistory,
  fetchPatientReferrals,
  fetchOfficialPdfLink,
  getAuthToken
} from '../services/api'
import { downloadCsvBlob } from '../utils/csvExport'
import ClinicalSelect from './ClinicalSelect'
import { FluidTabs } from './fluid'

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
  } catch {
    // fallback below
  }
  return String(raw)
}

function formatDiabetesLabel(raw) {
  const txt = String(raw || '').trim()
  if (!txt) return 'Not recorded'
  const low = txt.toLowerCase()
  if (low === 'not_sure' || low === 'unknown') return 'Not specified'
  if (low === 'type1' || low === 'type 1') return 'Type 1'
  if (low === 'type2' || low === 'type 2') return 'Type 2'
  if (low === 'gestational') return 'Gestational'
  return txt
}

function formatSiteLabel(raw) {
  const txt = String(raw || '').trim()
  if (!txt) return 'Unspecified Site'
  if (txt === txt.toLowerCase()) {
    return txt.replace(/\b\w/g, (ch) => ch.toUpperCase())
  }
  return txt
}

function classifyFootZone(locationLabel, siteScore) {
  const txt = String(locationLabel || '').toLowerCase()
  if (txt.includes('heel') || txt.includes('hindfoot') || txt.includes('calcane') || txt.includes('ankle')) {
    return 'hindfoot'
  }
  if (txt.includes('midfoot') || txt.includes('arch') || txt.includes('instep')) {
    return 'midfoot'
  }
  if (
    txt.includes('forefoot') ||
    txt.includes('toe') ||
    txt.includes('hallux') ||
    txt.includes('metatarsal') ||
    txt.includes('ball') ||
    txt.includes('digit') ||
    txt.includes('plantar')
  ) {
    return 'forefoot'
  }
  if (Number(siteScore) === 1) return 'hindfoot'
  return 'other'
}

const SINBAD_FACTORS = [
  { key: 'siteScore', letter: 'S', label: 'Site (Mid/Hindfoot)' },
  { key: 'ischemiaScore', letter: 'I', label: 'Ischemia / PAD' },
  { key: 'neuropathyScore', letter: 'N', label: 'Neuropathy (LOPS)' },
  { key: 'bacterialScore', letter: 'B', label: 'Bacterial Infection' },
  { key: 'areaScore', letter: 'A', label: 'Area ≥ 1 cm²' },
  { key: 'depthScore', letter: 'D', label: 'Depth (Tendon/Bone)' }
]

export default function WoundRegistryView({
  cases = [],
  loggedInDoctor,
  onSelectPatientWound,
  onOpenFhirForPatient,
  onArchivePatient,
  onUnarchivePatient,
  onDeletePatient,
  onMergePatients
}) {
  const canModifyRecords = ['clinic_admin', 'attending'].includes(loggedInDoctor?.clinic_role || loggedInDoctor?.clinicRole || 'attending')
  const [archiveCases, setArchiveCases] = useState(() => (Array.isArray(cases) ? cases : []))
  const [archiveTotalCount, setArchiveTotalCount] = useState(null)
  const [archiveLoading, setArchiveLoading] = useState(false)
  const [loadingMoreArchive, setLoadingMoreArchive] = useState(false)
  const [archiveError, setArchiveError] = useState('')

  const [archiveScope, setArchiveScope] = useState('all') // 'all' | 'active' | 'archived'
  const [searchTerm, setSearchTerm] = useState('')
  const [zoneFilter, setZoneFilter] = useState('all') // 'all' | 'forefoot' | 'midfoot' | 'hindfoot' | 'other'
  const [scaleFilter, setScaleFilter] = useState('all') // 'all' | 'calibrated' | 'uncalibrated'
  const [tissueFilter, setTissueFilter] = useState('all') // 'all' | 'necrotic' | 'slough' | 'granulating'
  const [repeatOnly, setRepeatOnly] = useState(false)
  const [sortField, setSortField] = useState('timestamp')
  const [sortDirection, setSortDirection] = useState('desc')

  const [selectedMrn, setSelectedMrn] = useState(null)
  const [hoveredVisitIdx, setHoveredVisitIdx] = useState(null)
  const [historyVisits, setHistoryVisits] = useState([])
  const [patientReferrals, setPatientReferrals] = useState([])
  const [dossierLoading, setDossierLoading] = useState(false)
  const [pdfOpening, setPdfOpening] = useState(false)
  const [dossierNotice, setDossierNotice] = useState('')
  const [archivingBusy, setArchivingBusy] = useState(false)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [mergeModalOpen, setMergeModalOpen] = useState(false)
  const [mergeSourceMrn, setMergeSourceMrn] = useState('')
  const [mergeBusy, setMergeBusy] = useState(false)
  const [showAllVisits, setShowAllVisits] = useState(false)
  const dossierBodyRef = React.useRef(null)
  const mountedSearchRef = React.useRef(false)

  const loadFullArchive = useCallback(async ({ search = '', offset = 0, append = false } = {}) => {
    if (!getAuthToken()) return
    if (append) {
      setLoadingMoreArchive(true)
    } else {
      setArchiveLoading(true)
    }
    setArchiveError('')
    try {
      const res = await fetchPatientQueue({
        includeArchived: true,
        search: search || undefined,
        limit: 100,
        offset
      })
      if (res.success && Array.isArray(res.data)) {
        if (append) {
          setArchiveCases((prev) => {
            const map = new Map()
            ;(prev || []).forEach((p) => p?.id && map.set(String(p.id).toLowerCase(), p))
            res.data.forEach((p) => p?.id && map.set(String(p.id).toLowerCase(), p))
            return Array.from(map.values())
          })
        } else {
          setArchiveCases(res.data)
        }
        if (typeof res.totalCount === 'number') {
          setArchiveTotalCount(res.totalCount)
        }
      } else if (res.error) {
        setArchiveError(res.error)
      }
    } catch (err) {
      setArchiveError(err?.message || 'Could not synchronize full registry archive.')
    } finally {
      setArchiveLoading(false)
      setLoadingMoreArchive(false)
    }
  }, [])

  useEffect(() => {
    loadFullArchive({ search: '' })
  }, [loadFullArchive])

  useEffect(() => {
    if (!mountedSearchRef.current) {
      mountedSearchRef.current = true
      return
    }
    const timer = setTimeout(() => {
      loadFullArchive({ search: searchTerm.trim(), offset: 0, append: false })
    }, 320)
    return () => clearTimeout(timer)
  }, [searchTerm, loadFullArchive])

  // Merge live WebSocket/parent queue updates into archiveCases without dropping archived rows
  useEffect(() => {
    if (!Array.isArray(cases) || cases.length === 0) return
    setArchiveCases((prev) => {
      if (!prev || prev.length === 0) return cases
      const map = new Map()
      prev.forEach((p) => {
        if (p?.id) map.set(String(p.id).toLowerCase(), p)
      })
      cases.forEach((c) => {
        if (c?.id) {
          const k = String(c.id).toLowerCase()
          const existing = map.get(k)
          map.set(k, existing ? { ...existing, ...c } : c)
        }
      })
      return Array.from(map.values())
    })
  }, [cases])

  const handleSort = (field) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(field)
      setSortDirection(field === 'name' || field === 'anatomicalSite' ? 'asc' : 'desc')
    }
  }

  const registryRows = useMemo(() => {
    return (Array.isArray(archiveCases) ? archiveCases : []).map((c, i) => {
      const sinbad = Number(c.calculatedSinbad ?? c.sinbadScore ?? 0)
      const areaVal = Number(c.woundAreaCm2 ?? 0)
      const tissue = normalizeTissue(c.tissueBreakdown)
      const verified = Boolean(c.verifiedByDoctor)
      const rawTs = c.timestamp || c.generatedAt || c.dateAssessed || c.lastAssessed || ''
      const zone = classifyFootZone(c.locationLabel, c.siteScore)
      const scanCount = Number(c.scanCount || 1)
      const bacterialFlag = Number(c.bacterialScore || 0) === 1
      const tlUpper = String(c.triageLevel || '').toUpperCase()
      const isHighTier = sinbad >= 4 || tlUpper.includes('CRITICAL') || tlUpper.includes('URGENT') || tlUpper.includes('HIGH')

      return {
        raw: c,
        woundId: c.reportNumber || c.assessmentId || `CASE-${String(i + 1).padStart(3, '0')}`,
        patientName: c.name || 'Unnamed Patient',
        mrn: c.id || `PT-${i + 1}`,
        age: c.age || null,
        gender: c.gender || 'Unknown',
        diabetesType: formatDiabetesLabel(c.diabetesType || 'Not recorded'),
        hba1c: c.hba1c || 'Not recorded',
        anatomicalSite: formatSiteLabel(c.locationLabel || 'Unspecified Site'),
        zone,
        sinbadCurrent: sinbad,
        factors: {
          siteScore: Number(c.siteScore || 0) === 1 ? 1 : 0,
          ischemiaScore: Number(c.ischemiaScore || 0) === 1 ? 1 : 0,
          neuropathyScore: Number(c.neuropathyScore || 0) === 1 ? 1 : 0,
          bacterialScore: bacterialFlag ? 1 : 0,
          areaScore: Number(c.areaScore || 0) === 1 ? 1 : 0,
          depthScore: Number(c.depthScore || 0) === 1 ? 1 : 0
        },
        areaNum: areaVal,
        areaCurrent: areaVal.toFixed(2),
        arucoDetected: Boolean(c.arucoDetected),
        tissueState: tissue,
        scanCount,
        verified,
        isArchived: Boolean(c.isArchived),
        reviewLabel: verified ? (c.reviewStatus || 'Physician Verified') : 'Awaiting Review',
        rawTs,
        lastAssessed: formatAssessedDate(rawTs),
        status: isHighTier ? 'High Risk' : (sinbad <= 1 && !tlUpper.includes('MODERATE') ? 'Low Risk' : 'Moderate')
      }
    })
  }, [archiveCases])

  const scopeCounts = useMemo(() => {
    const all = registryRows.length
    const archived = registryRows.filter((r) => r.isArchived).length
    return { all, active: all - archived, archived }
  }, [registryRows])

  const filteredWounds = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    return registryRows
      .filter((w) => {
        if (archiveScope === 'active' && w.isArchived) return false
        if (archiveScope === 'archived' && !w.isArchived) return false
        if (zoneFilter !== 'all' && w.zone !== zoneFilter) return false
        if (scaleFilter === 'calibrated' && !w.arucoDetected) return false
        if (scaleFilter === 'uncalibrated' && w.arucoDetected) return false
        if (tissueFilter === 'necrotic' && w.tissueState.necr < 20) return false
        if (tissueFilter === 'slough' && w.tissueState.slough < 40) return false
        if (tissueFilter === 'granulating' && w.tissueState.gran < 50) return false
        if (repeatOnly && w.scanCount < 2) return false

        if (!q) return true
        return (
          w.patientName.toLowerCase().includes(q) ||
          w.mrn.toLowerCase().includes(q) ||
          w.woundId.toLowerCase().includes(q) ||
          w.anatomicalSite.toLowerCase().includes(q) ||
          w.diabetesType.toLowerCase().includes(q) ||
          String(w.hba1c || '').toLowerCase().includes(q)
        )
      })
      .sort((a, b) => {
        let aVal = a[sortField]
        let bVal = b[sortField]
        if (sortField === 'sinbadCurrent' || sortField === 'areaNum' || sortField === 'scanCount') {
          aVal = Number(aVal) || 0
          bVal = Number(bVal) || 0
        } else if (sortField === 'timestamp') {
          aVal = String(a.rawTs || '')
          bVal = String(b.rawTs || '')
        } else {
          aVal = String(aVal || '').toLowerCase()
          bVal = String(bVal || '').toLowerCase()
        }
        if (aVal < bVal) return sortDirection === 'asc' ? -1 : 1
        if (aVal > bVal) return sortDirection === 'asc' ? 1 : -1
        return 0
      })
  }, [registryRows, archiveScope, zoneFilter, scaleFilter, tissueFilter, repeatOnly, searchTerm, sortField, sortDirection])

  // Keep selectedMrn anchored to a valid visible row when list changes
  useEffect(() => {
    if (filteredWounds.length === 0) {
      setSelectedMrn(null)
      return
    }
    const stillVisible = selectedMrn && filteredWounds.some((w) => w.mrn === selectedMrn)
    if (!stillVisible) {
      setSelectedMrn(filteredWounds[0].mrn)
    }
  }, [filteredWounds, selectedMrn])

  const selectedRow = useMemo(
    () => filteredWounds.find((w) => w.mrn === selectedMrn) || null,
    [filteredWounds, selectedMrn]
  )

  // Fetch multi-visit history & specialist referrals for the selected longitudinal dossier
  useEffect(() => {
    setHoveredVisitIdx(null)
    setShowAllVisits(false)
    if (dossierBodyRef.current) {
      dossierBodyRef.current.scrollTop = 0
    }
    if (!selectedMrn) {
      setHistoryVisits([])
      setPatientReferrals([])
      return
    }
    let cancelled = false
    setDossierLoading(true)
    setDossierNotice('')
    Promise.all([
      fetchPatientHistory(selectedMrn, 30),
      fetchPatientReferrals(selectedMrn)
    ])
      .then(([histRes, refRes]) => {
        if (cancelled) return
        setHistoryVisits(histRes?.success && Array.isArray(histRes.assessments) ? histRes.assessments : [])
        setPatientReferrals(refRes?.success && Array.isArray(refRes.referrals) ? refRes.referrals : [])
      })
      .catch(() => {
        if (cancelled) return
        setHistoryVisits([])
        setPatientReferrals([])
      })
      .finally(() => {
        if (!cancelled) setDossierLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedMrn])

  // Oldest -> Newest for SVG healing trajectory chart
  const chronologicalVisits = useMemo(() => {
    if (!Array.isArray(historyVisits) || historyVisits.length === 0) return []
    return [...historyVisits].reverse()
  }, [historyVisits])

  const trajectoryMetrics = useMemo(() => {
    if (chronologicalVisits.length < 2) return null
    const first = chronologicalVisits[0]
    const latest = chronologicalVisits[chronologicalVisits.length - 1]
    const firstArea = Number(first.woundAreaCm2 || 0)
    const latestArea = Number(latest.woundAreaCm2 || 0)
    const deltaArea = latestArea - firstArea
    const pctChange = firstArea > 0 ? Math.round((deltaArea / firstArea) * 100) : null
    const firstSinbad = Number(first.calculatedSinbad ?? first.sinbadScore ?? 0)
    const latestSinbad = Number(latest.calculatedSinbad ?? latest.sinbadScore ?? 0)
    return {
      firstArea,
      latestArea,
      deltaArea,
      pctChange,
      firstSinbad,
      latestSinbad,
      deltaSinbad: latestSinbad - firstSinbad
    }
  }, [chronologicalVisits])

  const handleOpenOfficialPdf = async () => {
    const rep = selectedRow?.raw?.reportNumber
    if (!rep) return
    setPdfOpening(true)
    setDossierNotice('')
    try {
      const url = await fetchOfficialPdfLink(rep)
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer')
      } else {
        setDossierNotice('Official PDF URL is unavailable for this record.')
      }
    } catch (err) {
      setDossierNotice(err?.message || 'Could not retrieve signed clinical PDF.')
    } finally {
      setPdfOpening(false)
    }
  }

  const handleToggleDossierArchive = async () => {
    if (!selectedRow?.mrn) return
    setArchivingBusy(true)
    setDossierNotice('')
    try {
      if (selectedRow.isArchived) {
        if (onUnarchivePatient) await onUnarchivePatient(selectedRow.mrn)
      } else {
        if (onArchivePatient) await onArchivePatient(selectedRow.mrn)
      }
      await loadFullArchive({ search: searchTerm.trim() })
    } catch (err) {
      setDossierNotice(err?.message || 'Could not update archive status.')
    } finally {
      setArchivingBusy(false)
    }
  }

  const handleConfirmDelete = async (e) => {
    e.preventDefault()
    if (!onDeletePatient || !selectedRow?.mrn) return
    if (deleteConfirmText.trim().toUpperCase() !== String(selectedRow.mrn).toUpperCase()) return
    setDeleteBusy(true)
    setDossierNotice('')
    try {
      await onDeletePatient(selectedRow.mrn)
      setDeleteModalOpen(false)
      setDeleteConfirmText('')
      await loadFullArchive({ search: searchTerm.trim() })
    } catch (err) {
      setDossierNotice(err?.message || 'Could not delete patient chart.')
    } finally {
      setDeleteBusy(false)
    }
  }

  const handleConfirmMerge = async (e) => {
    e.preventDefault()
    if (!onMergePatients || !selectedRow?.mrn || !mergeSourceMrn.trim()) return
    setMergeBusy(true)
    setDossierNotice('')
    try {
      await onMergePatients(selectedRow.mrn, mergeSourceMrn.trim())
      setMergeModalOpen(false)
      setMergeSourceMrn('')
      await loadFullArchive({ search: searchTerm.trim() })
    } catch (err) {
      setDossierNotice(err?.message || 'Could not merge duplicate patient charts.')
    } finally {
      setMergeBusy(false)
    }
  }

  const exportCSV = () => {
    const headers = [
      'Report ID', 'Patient', 'MRN', 'Age', 'Gender', 'Diabetes Type', 'HbA1c',
      'Foot Zone', 'Anatomical Site', 'SINBAD (/6)', 'S', 'I', 'N', 'B', 'A', 'D',
      'Area (cm2)', 'Scale', 'Granulation %', 'Slough %', 'Necrotic %',
      'Visit Count', 'Archive State', 'Review Status', 'Risk Tier', 'Date Assessed'
    ]
    const rows = filteredWounds.map((w) => [
      w.woundId,
      w.patientName,
      w.mrn,
      w.age || '',
      w.gender || '',
      w.diabetesType || '',
      w.hba1c || '',
      w.zone,
      w.anatomicalSite,
      w.sinbadCurrent,
      w.factors.siteScore,
      w.factors.ischemiaScore,
      w.factors.neuropathyScore,
      w.factors.bacterialScore,
      w.factors.areaScore,
      w.factors.depthScore,
      w.areaCurrent,
      w.arucoDetected ? 'ArUco Calibrated' : 'Uncalibrated Est.',
      w.tissueState.gran,
      w.tissueState.slough,
      w.tissueState.necr,
      w.scanCount,
      w.isArchived ? 'Archived' : 'Active',
      w.reviewLabel,
      w.status,
      w.lastAssessed
    ])
    downloadCsvBlob(
      `heal6_dfu_registry_archive_${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    )
  }

  const exportJSONAudit = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      scope: archiveScope,
      recordCount: filteredWounds.length,
      records: filteredWounds.map((w) => ({
        mrn: w.mrn,
        reportId: w.woundId,
        patientName: w.patientName,
        demographics: { age: w.age, gender: w.gender, diabetesType: w.diabetesType, hba1c: w.hba1c },
        anatomicalZone: w.zone,
        anatomicalSite: w.anatomicalSite,
        sinbadScore: w.sinbadCurrent,
        sinbadFactors: w.factors,
        woundAreaCm2: w.areaNum,
        arucoCalibrated: w.arucoDetected,
        tissueComposition: w.tissueState,
        visitCount: w.scanCount,
        archived: w.isArchived,
        reviewStatus: w.reviewLabel,
        assessedAt: w.rawTs
      }))
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.setAttribute('href', url)
    link.setAttribute('download', `heal6_dfu_audit_${new Date().toISOString().slice(0, 10)}.json`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  // SVG Healing Trajectory Chart Geometry (smooth clamped curve, decluttered ticks, scrub-hover)
  const renderTrajectoryChart = () => {
    if (chronologicalVisits.length < 2) return null
    const W = 420
    const H = 162
    const PAD_L = 40
    const PAD_R = 18
    const PAD_T = 24
    const PAD_B = 26
    const plotW = W - PAD_L - PAD_R
    const plotH = H - PAD_T - PAD_B
    const baseY = PAD_T + plotH
    const areas = chronologicalVisits.map((v) => Math.max(0, Number(v.woundAreaCm2 || 0)))
    const maxArea = Math.max(1, ...areas) * 1.18
    const midArea = maxArea / 2
    const n = chronologicalVisits.length

    const coords = chronologicalVisits.map((v, idx) => {
      const x = PAD_L + (n > 1 ? (idx / (n - 1)) * plotW : plotW / 2)
      const areaVal = Math.max(0, Number(v.woundAreaCm2 || 0))
      const y = baseY - (areaVal / maxArea) * plotH
      return {
        x,
        y,
        areaVal,
        sinbad: Number(v.calculatedSinbad ?? v.sinbadScore ?? 0),
        visitNum: v.visitNumber || idx + 1,
        dateLabel: formatAssessedDate(v.timestamp || v.generatedAt)
      }
    })

    // Clamped monotone-safe horizontal-tangent cubic Bézier path (never dips below 0 or overshoots flats)
    let linePath = `M ${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`
    for (let i = 0; i < coords.length - 1; i += 1) {
      const p0 = coords[i]
      const p1 = coords[i + 1]
      if (Math.abs(p1.y - p0.y) < 0.25) {
        linePath += ` L ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`
      } else {
        const cx = ((p0.x + p1.x) / 2).toFixed(1)
        const cy0 = Math.min(baseY, Math.max(PAD_T, p0.y)).toFixed(1)
        const cy1 = Math.min(baseY, Math.max(PAD_T, p1.y)).toFixed(1)
        linePath += ` C ${cx},${cy0} ${cx},${cy1} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`
      }
    }
    const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)},${baseY.toFixed(1)} L ${coords[0].x.toFixed(1)},${baseY.toFixed(1)} Z`

    // Decluttered X-axis ticks (max ~5 evenly spaced labels, zero overlap even at 30 visits)
    const tickStep = n <= 6 ? 1 : Math.ceil((n - 1) / 4)
    const shouldShowTick = (idx) =>
      idx === 0 || idx === n - 1 || (idx % tickStep === 0 && n - 1 - idx >= Math.ceil(tickStep / 2))

    // Peak non-zero index + latest index for quiet static callouts
    let peakIdx = -1
    let peakVal = 0
    coords.forEach((pt, idx) => {
      if (pt.areaVal > peakVal) {
        peakVal = pt.areaVal
        peakIdx = idx
      }
    })
    const lastIdx = coords.length - 1
    const lastPt = coords[lastIdx]
    const activeIdx =
      hoveredVisitIdx !== null && hoveredVisitIdx >= 0 && hoveredVisitIdx < coords.length
        ? hoveredVisitIdx
        : null
    const activePt = activeIdx !== null ? coords[activeIdx] : null

    const getDotColor = (score) => (score >= 4 ? '#f43f5e' : score >= 2 ? '#f59e0b' : '#10b981')
    const getDotTailwind = (score) => (score >= 4 ? 'bg-rose-500' : score >= 2 ? 'bg-amber-400' : 'bg-emerald-500')

    return (
      <div className="space-y-1.5">
        {/* Stable Fixed-Height Scrub Readout Slot (zero layout shift on hover) */}
        <div className="h-7 flex items-center">
          {activePt ? (
            <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-[#12464e] text-white text-[11px] font-mono font-bold fluid-metric max-w-full truncate">
              <span className={`w-2 h-2 rounded-full shrink-0 ${getDotTailwind(activePt.sinbad)}`} />
              <span className="truncate">
                V{activePt.visitNum} · {activePt.dateLabel} · <strong className="text-[#aceba7]">{activePt.areaVal.toFixed(2)} cm²</strong> · SINBAD {activePt.sinbad}/6
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-[#12464e]/[0.06] text-slate-500 text-[10.5px] font-medium max-w-full truncate">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${getDotTailwind(lastPt.sinbad)}`} />
              <span className="truncate fluid-metric">
                Latest V{lastPt.visitNum} · {lastPt.areaVal.toFixed(2)} cm² · {lastPt.sinbad}/6 · Hover chart to inspect
              </span>
            </span>
          )}
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-40 overflow-visible"
          onMouseLeave={() => setHoveredVisitIdx(null)}
        >
          <defs>
            <linearGradient id="heal6RegAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#12464e" stopOpacity="0.22" />
              <stop offset="65%" stopColor="#14b8a6" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#aceba7" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Subtle Y-Axis Gridlines (Max / Mid / Baseline) */}
          <line x1={PAD_L} y1={PAD_T} x2={W - PAD_R} y2={PAD_T} stroke="currentColor" strokeDasharray="3 3" className="text-slate-200/80" strokeWidth="1" />
          <line x1={PAD_L} y1={PAD_T + plotH / 2} x2={W - PAD_R} y2={PAD_T + plotH / 2} stroke="currentColor" strokeDasharray="3 3" className="text-slate-200/60" strokeWidth="1" />
          <line x1={PAD_L} y1={baseY} x2={W - PAD_R} y2={baseY} stroke="currentColor" className="text-slate-200" strokeWidth="1" />

          <text x={PAD_L - 6} y={PAD_T - 9} textAnchor="end" className="fill-slate-400 text-[8.5px] font-mono font-semibold">
            cm²
          </text>
          <text x={PAD_L - 6} y={PAD_T + 3} textAnchor="end" className="fill-slate-400 text-[9.5px] font-mono fluid-metric">
            {maxArea.toFixed(1)}
          </text>
          <text x={PAD_L - 6} y={PAD_T + plotH / 2 + 3} textAnchor="end" className="fill-slate-400 text-[9.5px] font-mono fluid-metric">
            {midArea.toFixed(1)}
          </text>
          <text x={PAD_L - 6} y={baseY + 3} textAnchor="end" className="fill-slate-400 text-[9.5px] font-mono fluid-metric">
            0.0
          </text>

          {/* Smooth Area + Line */}
          <path d={areaPath} fill="url(#heal6RegAreaGrad)" pointerEvents="none" />
          <path d={linePath} fill="none" stroke="#12464e" strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" pointerEvents="none" />

          {/* Vertical Hover Guide Line */}
          {activePt && (
            <line
              x1={activePt.x}
              y1={PAD_T}
              x2={activePt.x}
              y2={baseY}
              stroke="#12464e"
              strokeWidth="1"
              strokeDasharray="3 3"
              opacity="0.45"
              pointerEvents="none"
            />
          )}

          {/* Decluttered X-Axis Tick Labels */}
          {coords.map((pt, idx) => {
            if (!shouldShowTick(idx)) return null
            const anchor = idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle'
            return (
              <text
                key={`tk-${idx}`}
                x={pt.x}
                y={H - 7}
                textAnchor={anchor}
                className={`text-[9.5px] font-mono fluid-metric ${activeIdx === idx ? 'fill-[#12464e] font-bold' : 'fill-slate-400'}`}
              >
                V{pt.visitNum}
              </text>
            )
          })}

          {/* Visit Dots & Quiet Peak/Latest Labels */}
          {coords.map((pt, idx) => {
            const isHovered = activeIdx === idx
            const dotColor = getDotColor(pt.sinbad)
            const showQuietLabel =
              activeIdx === null &&
              pt.areaVal > 0 &&
              (idx === peakIdx || idx === lastIdx) &&
              !(idx === lastIdx && peakIdx >= 0 && peakIdx !== lastIdx && Math.abs(coords[peakIdx].x - pt.x) < 34)
            const baseR = n > 14 ? 3 : 3.75

            return (
              <g key={`pt-${idx}`} pointerEvents="none">
                {isHovered && (
                  <circle cx={pt.x} cy={pt.y} r="8.5" fill={dotColor} fillOpacity="0.22" />
                )}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isHovered ? 5.2 : baseR}
                  fill={dotColor}
                  stroke="#ffffff"
                  strokeWidth={isHovered ? 2 : 1.5}
                />
                {showQuietLabel && (
                  <text
                    x={Math.min(W - PAD_R - 10, Math.max(PAD_L + 10, pt.x))}
                    y={Math.max(PAD_T - 6, pt.y - 8)}
                    textAnchor="middle"
                    stroke="#ffffff"
                    strokeWidth="3"
                    paintOrder="stroke"
                    className="fill-slate-700 text-[9.5px] font-mono font-bold fluid-metric"
                  >
                    {pt.areaVal.toFixed(1)}
                  </text>
                )}
              </g>
            )
          })}

          {/* Hovered Inline Value Pill (clamped inside chart width) */}
          {activePt && (() => {
            const pillW = 54
            const pillH = 17
            const pillX = Math.min(W - PAD_R - pillW, Math.max(PAD_L, activePt.x - pillW / 2))
            const pillY = Math.max(2, activePt.y - 26)
            return (
              <g pointerEvents="none">
                <rect x={pillX} y={pillY} width={pillW} height={pillH} rx="8.5" fill="#12464e" />
                <text
                  x={pillX + pillW / 2}
                  y={pillY + 11.5}
                  textAnchor="middle"
                  className="fill-[#aceba7] text-[9px] font-mono font-bold fluid-metric"
                >
                  {activePt.areaVal.toFixed(2)}
                </text>
              </g>
            )
          })()}

          {/* Full-Height Midpoint-to-Midpoint Scrub Hit Columns */}
          {coords.map((pt, idx) => {
            const leftEdge = idx === 0 ? PAD_L - 8 : (coords[idx - 1].x + pt.x) / 2
            const rightEdge = idx === n - 1 ? W - PAD_R + 8 : (pt.x + coords[idx + 1].x) / 2
            return (
              <rect
                key={`hit-${idx}`}
                x={leftEdge}
                y={PAD_T - 12}
                width={Math.max(6, rightEdge - leftEdge)}
                height={plotH + 34}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoveredVisitIdx(idx)}
              />
            )
          })}
        </svg>

        {/* Subtle Inline Risk-Dot Legend */}
        <div className="flex items-center justify-end gap-3 text-[10px] font-medium text-slate-500 pt-0.5">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Low 0–1
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-amber-400" /> Mod 2–3
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-rose-500" /> High ≥4
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5 lg:p-6 max-w-[1440px] mx-auto w-full min-w-0 pb-12 [@media(min-width:1280px)_and_(min-height:720px)]:h-[100dvh] [@media(min-width:1280px)_and_(min-height:720px)]:overflow-hidden [@media(min-width:1280px)_and_(min-height:720px)]:pb-5">
      {/* 1. Longitudinal Archive Header + Scope Switcher + Audit Export */}
      <div className="relative z-20 shrink-0 glass-panel-luxury p-4 sm:p-5 rounded-[26px] flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#12464e]/8 dark:border-white/5 pb-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#12464e] dark:bg-[#aceba7] text-white dark:text-[#0e120f] flex items-center justify-center shadow-xs">
                <Layers className="w-4 h-4" />
              </div>
              <h2 className="text-2xl font-serif-luxury font-bold text-[#12464e] dark:text-white tracking-tight">
                Diabetic Foot Ulcer Registry
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Longitudinal multi-visit case archive, SINBAD 6-factor audit matrix &amp; historical healing trajectories.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={archiveLoading}
              onClick={() => loadFullArchive({ search: searchTerm.trim() })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-full bg-white/75 hover:bg-white/95 border border-white/85 backdrop-blur-md text-[#12464e] shadow-[inset_0_1px_0_rgba(255,255,255,0.92)] fluid-pressable cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${archiveLoading ? 'animate-spin' : ''}`} />
              <span>Sync Archive</span>
            </button>
            <button
              type="button"
              onClick={exportCSV}
              disabled={filteredWounds.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-700 bg-white/75 hover:bg-white/95 border border-white/85 backdrop-blur-md rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.92)] fluid-pressable cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-[#12464e]" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={exportJSONAudit}
              disabled={filteredWounds.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#12464e] rounded-full shadow-[0_8px_18px_-8px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-95 fluid-pressable cursor-pointer disabled:opacity-50"
            >
              <FileJson className="w-3.5 h-3.5 text-[#aceba7]" />
              <span>JSON Audit</span>
            </button>
          </div>
        </div>

        {/* Archive Scope Switcher + Multi-Facet Clinical Filters */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <FluidTabs
              layoutId="registry-scope-pill"
              ariaLabel="Archive scope"
              activeId={archiveScope}
              onChange={setArchiveScope}
              tabs={[
                { id: 'all', label: 'All Records', count: scopeCounts.all },
                { id: 'active', label: 'Active Cohort', count: scopeCounts.active },
                { id: 'archived', label: 'Archived / Discharged', count: scopeCounts.archived }
              ]}
            />

            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search MRN, patient, HbA1c, site, report..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 rounded-full border border-white/85 bg-white/80 focus:bg-white/95 backdrop-blur-md text-xs font-medium text-slate-800 shadow-[inset_0_1px_2px_rgba(12,46,58,0.05)] focus:outline-hidden focus:border-[#12464e]/40 focus:ring-2 focus:ring-[#aceba7]/50 transition-all"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ClinicalSelect
              size="sm"
              value={zoneFilter}
              onChange={setZoneFilter}
              options={[
                { value: 'all', label: 'Zone: All Anatomical Sites' },
                { value: 'forefoot', label: 'Zone: Forefoot / Toes' },
                { value: 'midfoot', label: 'Zone: Midfoot / Arch' },
                { value: 'hindfoot', label: 'Zone: Hindfoot / Heel' },
                { value: 'other', label: 'Zone: Other / Unspecified' }
              ]}
              className="w-full sm:w-[196px]"
              buttonClassName="rounded-full bg-white/80 hover:bg-white/95 border-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
            />

            <ClinicalSelect
              size="sm"
              value={scaleFilter}
              onChange={setScaleFilter}
              options={[
                { value: 'all', label: 'Metrology: All Scales' },
                { value: 'calibrated', label: 'ArUco Optical Calibrated' },
                { value: 'uncalibrated', label: 'Uncalibrated Estimate' }
              ]}
              className="w-full sm:w-[180px]"
              buttonClassName="rounded-full bg-white/80 hover:bg-white/95 border-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
            />

            <ClinicalSelect
              size="sm"
              value={tissueFilter}
              onChange={setTissueFilter}
              options={[
                { value: 'all', label: 'Tissue: All Profiles' },
                { value: 'necrotic', label: 'Alert: Necrotic ≥ 20%' },
                { value: 'slough', label: 'Slough Burden ≥ 40%' },
                { value: 'granulating', label: 'Healing: Granulation ≥ 50%' }
              ]}
              className="w-full sm:w-[180px]"
              buttonClassName="rounded-full bg-white/80 hover:bg-white/95 border-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
            />

            <button
              type="button"
              onClick={() => setRepeatOnly((prev) => !prev)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold border backdrop-blur-md transition-all cursor-pointer fluid-pressable whitespace-nowrap ${
                repeatOnly
                  ? 'bg-[#12464e] text-[#aceba7] border-[#12464e] shadow-[0_6px_16px_-6px_rgba(18,70,78,0.45)]'
                  : 'bg-white/80 hover:bg-white/95 text-slate-600 border-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
              }`}
            >
              Repeat Visits (2+ Scans)
            </button>

            <span className="ml-auto text-[11px] font-mono font-semibold text-slate-500">
              {filteredWounds.length} shown{archiveTotalCount !== null && archiveTotalCount > archiveCases.length ? ` (${archiveTotalCount} total)` : ''}
            </span>
          </div>
        </div>
      </div>

      {archiveError && (
        <div className="shrink-0 p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-800 dark:text-amber-300">
          Could not fetch full archive ({archiveError}); displaying current queue records.
        </div>
      )}

      {/* 2. Split-Pane EMR Workspace: Left Longitudinal Ledger (7 cols) + Right Case Dossier (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 lg:gap-5 items-start [@media(min-width:1280px)_and_(min-height:720px)]:flex-1 [@media(min-width:1280px)_and_(min-height:720px)]:min-h-0 [@media(min-width:1280px)_and_(min-height:720px)]:grid-rows-[minmax(0,1fr)]">
        {/* LEFT: Compact Sortable Clinical Archive Ledger */}
        <div className="xl:col-span-7 glass-panel-luxury rounded-[26px] border border-[#12464e]/12 dark:border-[#223229] shadow-sm overflow-hidden flex flex-col [@media(min-width:1280px)_and_(min-height:720px)]:max-h-full [@media(min-width:1280px)_and_(min-height:720px)]:self-start">
          {filteredWounds.length === 0 ? (
            <div className="p-12 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
              <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                {registryRows.length === 0 ? 'No wound records archived yet' : 'No registry records match your facets'}
              </p>
              <p>Click a filter pill above or reset search facets to browse longitudinal patient charts.</p>
            </div>
          ) : (
            <>
              {/* Mobile / Tablet Cards (< lg) */}
              <div className="lg:hidden divide-y divide-slate-100">
                {filteredWounds.map((w) => {
                  const isSelected = selectedMrn === w.mrn
                  return (
                    <div
                      key={`card-${w.mrn}-${w.woundId}`}
                      onClick={() => setSelectedMrn(w.mrn)}
                      className={`p-4 space-y-2 cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#12464e]/[0.07]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                            <span>{w.patientName}</span>
                            {w.isArchived && (
                              <span className="text-[11px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                                Archived
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {w.mrn} {w.age ? `· ${w.age}y` : ''} · {w.diabetesType}
                          </div>
                        </div>
                        <span className={`font-mono font-extrabold text-xs px-2 py-0.5 rounded-md border ${
                          w.sinbadCurrent >= 4
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : w.sinbadCurrent >= 2
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}>
                          {w.sinbadCurrent}/6
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span>{w.anatomicalSite} · <strong>{w.areaCurrent} cm²</strong></span>
                        <span className="font-mono text-[11px]">{w.lastAssessed}</span>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Desktop Archive Table */}
              <div className="hidden lg:block w-full overflow-x-auto [@media(min-width:1280px)_and_(min-height:720px)]:flex-auto [@media(min-width:1280px)_and_(min-height:720px)]:min-h-0 [@media(min-width:1280px)_and_(min-height:720px)]:overflow-y-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-[#edf5f3]/95 backdrop-blur-md border-b border-[#12464e]/10 text-[#12464e]/75 font-bold uppercase text-[10px] tracking-wider font-sans">
                  <tr>
                    <th
                      onClick={() => handleSort('patientName')}
                      className="px-3.5 py-3 text-left cursor-pointer hover:text-[#12464e]"
                    >
                      <div className="flex items-center gap-1">
                        <span>Patient &amp; Metabolic</span>
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      </div>
                    </th>
                    <th
                      onClick={() => handleSort('areaNum')}
                      className="px-2.5 py-3 text-left cursor-pointer hover:text-[#12464e]"
                    >
                      <div className="flex items-center gap-1">
                        <span>Site &amp; Visits</span>
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      </div>
                    </th>
                    <th
                      onClick={() => handleSort('sinbadCurrent')}
                      className="px-2.5 py-3 text-center cursor-pointer hover:text-[#12464e]"
                    >
                      <div className="flex items-center justify-center gap-1">
                        <span>SINBAD</span>
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      </div>
                    </th>
                    <th className="px-2.5 py-3 text-center">Tissue</th>
                    <th
                      onClick={() => handleSort('timestamp')}
                      className="px-3.5 py-3 text-right cursor-pointer hover:text-[#12464e] whitespace-nowrap"
                    >
                      <div className="flex items-center justify-end gap-1">
                        <span>Last Visit</span>
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white/65 divide-y divide-[#12464e]/8 text-slate-700">
                  {filteredWounds.map((w) => {
                    const isSelected = selectedMrn === w.mrn
                    return (
                      <tr
                        key={`${w.mrn}-${w.woundId}`}
                        onClick={() => setSelectedMrn(w.mrn)}
                        onDoubleClick={() => onSelectPatientWound && onSelectPatientWound(w.mrn, w.raw)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#12464e]/[0.08] ring-1 ring-inset ring-[#12464e]/25'
                            : 'hover:bg-[#12464e]/[0.03]'
                        }`}
                      >
                        <td className="px-3.5 py-3 align-top">
                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-[13px] text-slate-900 dark:text-white leading-tight">
                                {w.patientName}
                              </span>
                              {w.isArchived && (
                                <span className="text-[11px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                  Archived
                                </span>
                              )}
                            </div>
                            <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                              {w.mrn} {w.age ? `· ${w.age}y` : ''} {w.gender && w.gender !== 'Unknown' ? `· ${w.gender}` : ''}
                            </span>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#16231c] text-slate-600 dark:text-slate-300">
                                {w.diabetesType}
                              </span>
                              {w.hba1c && w.hba1c !== 'Not recorded' && (
                                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#12464e]/8 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]">
                                  HbA1c {w.hba1c}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="px-2.5 py-3 align-top">
                          <div className="flex flex-col gap-1">
                            <span className="font-semibold text-slate-800 dark:text-slate-200 leading-tight max-w-[120px] 2xl:max-w-[165px] truncate" title={w.anatomicalSite}>
                              {w.anatomicalSite}
                            </span>
                            <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                              <span className="font-bold text-[#12464e] dark:text-[#aceba7]">
                                {w.areaCurrent} cm²
                              </span>
                              <span className={w.arucoDetected ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                                {w.arucoDetected ? '• ArUco' : '• Est.'}
                              </span>
                            </div>
                            <span className="inline-flex w-fit items-center text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#16231c] text-slate-600 dark:text-slate-300">
                              {w.scanCount} {w.scanCount === 1 ? 'visit' : 'visits'}
                            </span>
                          </div>
                        </td>

                        <td className="px-2.5 py-3 align-top text-center">
                          <div className="inline-flex flex-col items-center gap-1">
                            <span
                              className={`font-mono font-extrabold text-[11px] px-2 py-0.5 rounded-md border ${
                                w.sinbadCurrent >= 4
                                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                  : w.sinbadCurrent >= 2
                                  ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                  : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              }`}
                            >
                              {w.sinbadCurrent}/6
                            </span>
                            <div className="flex items-center gap-0.5" title="S · I · N · B · A · D binary factors">
                              {SINBAD_FACTORS.map((f) => {
                                const active = w.factors[f.key] === 1
                                return (
                                  <span
                                    key={f.letter}
                                    title={`${f.label}: ${active ? 'Present (+1)' : 'Absent (0)'}`}
                                    className={`w-3.5 h-3.5 rounded text-[10px] font-mono font-extrabold flex items-center justify-center ${
                                      active
                                        ? w.sinbadCurrent >= 4
                                          ? 'bg-rose-600 text-white'
                                          : 'bg-[#12464e] text-[#aceba7] dark:bg-[#aceba7] dark:text-[#0e120f]'
                                        : 'bg-slate-100 dark:bg-[#1a2820] text-slate-400 dark:text-slate-600'
                                    }`}
                                  >
                                    {f.letter}
                                  </span>
                                )
                              })}
                            </div>
                          </div>
                        </td>

                        <td className="px-2.5 py-3 align-top text-center">
                          <div className="flex flex-col items-center gap-1">
                            <div
                              className="w-12 h-2 rounded-full bg-slate-200 dark:bg-slate-800 flex overflow-hidden"
                              title={`Granulation ${w.tissueState.gran}% · Slough ${w.tissueState.slough}% · Necrotic ${w.tissueState.necr}%`}
                            >
                              <div style={{ width: `${w.tissueState.gran}%` }} className="bg-emerald-500 h-full" />
                              <div style={{ width: `${w.tissueState.slough}%` }} className="bg-amber-400 h-full" />
                              <div style={{ width: `${w.tissueState.necr}%` }} className="bg-rose-500 h-full" />
                            </div>
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {w.tissueState.necr >= 20 ? `${w.tissueState.necr}% Necr` : `${w.tissueState.gran}% Gran`}
                            </span>
                          </div>
                        </td>

                        <td className="px-3.5 py-3 align-top text-right whitespace-nowrap">
                          <div className="flex flex-col items-end gap-1">
                            <span className="font-mono text-[10.5px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                              {w.lastAssessed}
                            </span>
                            {w.verified ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="w-3 h-3" />
                                Verified
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                                <Clock className="w-3 h-3" />
                                Pending
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {archiveTotalCount !== null && archiveTotalCount > archiveCases.length && (
              <div className="shrink-0 p-3 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">
                  Loaded {archiveCases.length} of {archiveTotalCount} archive records
                </span>
                <button
                  type="button"
                  disabled={loadingMoreArchive}
                  onClick={() => loadFullArchive({ search: searchTerm.trim(), offset: archiveCases.length, append: true })}
                  className="px-3.5 py-1.5 rounded-xl bg-[#12464e] text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {loadingMoreArchive ? 'Loading...' : `Load More Archive Records (${archiveTotalCount - archiveCases.length} remaining)`}
                </button>
              </div>
            )}
            </>
          )}
        </div>

        {/* RIGHT: Sticky Live Longitudinal Case Dossier */}
        <aside className="xl:col-span-5 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] [@media(min-width:1280px)_and_(min-height:720px)]:static [@media(min-width:1280px)_and_(min-height:720px)]:max-h-full [@media(min-width:1280px)_and_(min-height:720px)]:self-start glass-panel-luxury rounded-[26px] p-4 sm:p-5 border border-[#12464e]/15 dark:border-[#223229] shadow-sm flex flex-col gap-3.5 min-w-0 xl:overflow-hidden">
          {!selectedRow ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Select any patient row on the left to inspect their longitudinal wound history, visit deltas, and clinical referrals.
            </div>
          ) : (
            <>
              {/* Dossier Identity Header */}
              <div className="shrink-0 flex items-start justify-between gap-3 border-b border-[#12464e]/10 dark:border-white/5 pb-3.5">
                <div className="flex items-start gap-3 min-w-0">
                  {typeof selectedRow.raw?.image === 'string' &&
                  (selectedRow.raw.image.startsWith('data:image') || selectedRow.raw.image.startsWith('http')) ? (
                    <img
                      src={selectedRow.raw.image}
                      alt={selectedRow.patientName}
                      className="w-12 h-12 rounded-2xl object-cover ring-1 ring-[#12464e]/20 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-[#12464e] text-[#aceba7] flex items-center justify-center font-extrabold text-sm shrink-0">
                      {selectedRow.patientName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-extrabold text-[#12464e] dark:text-white truncate">
                        {selectedRow.patientName}
                      </h3>
                      {selectedRow.isArchived && (
                        <span className="text-[9.5px] font-mono font-bold uppercase px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          Archived Chart
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                      MRN: {selectedRow.mrn} · {selectedRow.woundId}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[10.5px]">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-[#16231c] text-slate-700 dark:text-slate-300 font-semibold">
                        {selectedRow.age ? `${selectedRow.age} yrs` : 'Age N/R'} · {selectedRow.gender}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-[#12464e]/8 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7] font-semibold">
                        {selectedRow.diabetesType}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-[#16231c] text-slate-700 dark:text-slate-300 font-mono font-bold">
                        HbA1c: {selectedRow.hba1c}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick Dossier Actions (2-tier clean layout so primary CTA never wraps) */}
              <div className="shrink-0 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => onSelectPatientWound && onSelectPatientWound(selectedRow.mrn, selectedRow.raw)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-[#12464e] text-white text-xs font-extrabold whitespace-nowrap shadow-[0_8px_18px_-8px_rgba(18,70,78,0.52),inset_0_1px_0_rgba(255,255,255,0.2)] hover:opacity-95 fluid-pressable cursor-pointer"
                >
                  <Stethoscope className="w-3.5 h-3.5 shrink-0 text-[#aceba7]" />
                  <span>Open 3D Command Center</span>
                </button>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {selectedRow.raw?.reportNumber && (
                      <button
                        type="button"
                        disabled={pdfOpening}
                        onClick={handleOpenOfficialPdf}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/80 hover:bg-white border border-white/85 text-xs font-bold text-slate-700 hover:border-[#12464e]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] fluid-pressable cursor-pointer disabled:opacity-50"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#12464e]" />
                        <span>{pdfOpening ? 'Opening...' : 'PDF'}</span>
                      </button>
                    )}

                    {onOpenFhirForPatient && (
                      <button
                        type="button"
                        onClick={() => onOpenFhirForPatient(selectedRow.mrn, selectedRow.raw)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/80 hover:bg-white border border-white/85 text-xs font-bold text-slate-700 hover:border-[#12464e]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] fluid-pressable cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[#12464e]" />
                        <span>FHIR</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto">
                    {(onArchivePatient || onUnarchivePatient) && (
                      <button
                        type="button"
                        disabled={archivingBusy}
                        onClick={handleToggleDossierArchive}
                        title={selectedRow.isArchived ? 'Restore to Active Queue' : 'Archive / Discharge'}
                        className="w-8 h-8 rounded-full flex items-center justify-center bg-white/80 hover:bg-white border border-white/85 text-slate-600 hover:text-amber-700 hover:border-amber-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] fluid-pressable cursor-pointer disabled:opacity-50"
                      >
                        {selectedRow.isArchived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                      </button>
                    )}
                    {canModifyRecords && onMergePatients && (
                      <button
                        type="button"
                        onClick={() => {
                          setMergeSourceMrn('')
                          setDossierNotice('')
                          setMergeModalOpen(true)
                          if (dossierBodyRef.current) dossierBodyRef.current.scrollTop = 0
                        }}
                        title="Merge Duplicate Patient Chart Into This Record"
                        className="w-8 h-8 rounded-full flex items-center justify-center bg-white/80 hover:bg-white border border-white/85 text-slate-600 hover:text-teal-700 hover:border-teal-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] fluid-pressable cursor-pointer"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canModifyRecords && onDeletePatient && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteConfirmText('')
                          setDossierNotice('')
                          setDeleteModalOpen(true)
                          if (dossierBodyRef.current) dossierBodyRef.current.scrollTop = 0
                        }}
                        title="Permanently Delete Patient Chart"
                        className="w-8 h-8 rounded-full flex items-center justify-center bg-white/80 hover:bg-white border border-white/85 text-slate-600 hover:text-rose-700 hover:border-rose-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] fluid-pressable cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div ref={dossierBodyRef} className="flex flex-col gap-4 xl:flex-auto xl:min-h-0 xl:overflow-y-auto xl:pr-1.5">
              {deleteModalOpen && (
                <form onSubmit={handleConfirmDelete} className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 space-y-2">
                  <p className="text-xs font-extrabold text-rose-900">
                    Permanently Delete Patient Chart ({selectedRow.mrn})?
                  </p>
                  <p className="text-[11px] text-rose-700">
                    This permanently deletes all wound assessments, clinical images, PDFs, and referrals for {selectedRow.patientName}. Type <strong>{selectedRow.mrn}</strong> to confirm:
                  </p>
                  <input
                    type="text"
                    required
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder={`Type ${selectedRow.mrn}`}
                    className="w-full px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-xs font-mono text-slate-900"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={deleteBusy}
                      onClick={() => setDeleteModalOpen(false)}
                      className="px-3 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={deleteBusy || deleteConfirmText.trim().toUpperCase() !== String(selectedRow.mrn).toUpperCase()}
                      className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
                    >
                      {deleteBusy ? 'Deleting...' : 'Confirm Permanent Delete'}
                    </button>
                  </div>
                </form>
              )}

              {mergeModalOpen && (
                <form onSubmit={handleConfirmMerge} className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200 space-y-2">
                  <p className="text-xs font-extrabold text-[#12464e]">
                    Merge Duplicate MRN into {selectedRow.mrn}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    All visits, reports, and appointments from the duplicate source MRN will move into {selectedRow.mrn}, and the duplicate record will be deleted.
                  </p>
                  <ClinicalSelect
                    size="sm"
                    value={mergeSourceMrn}
                    onChange={setMergeSourceMrn}
                    placeholder="Select duplicate patient MRN to merge..."
                    ariaLabel="Select duplicate patient MRN to merge"
                    options={registryRows
                      .filter((r) => r.mrn !== selectedRow.mrn)
                      .map((r) => ({
                        value: r.mrn,
                        label: `${r.patientName} (${r.mrn})`,
                        subtitle: `${r.scanCount} ${r.scanCount === 1 ? 'visit' : 'visits'}`
                      }))}
                    buttonClassName="border-teal-300 bg-white font-mono"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={mergeBusy}
                      onClick={() => setMergeModalOpen(false)}
                      className="px-3 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={mergeBusy || !mergeSourceMrn}
                      className="px-3 py-1 rounded-lg bg-[#12464e] text-white text-xs font-bold cursor-pointer disabled:opacity-40"
                    >
                      {mergeBusy ? 'Merging...' : 'Merge Charts'}
                    </button>
                  </div>
                </form>
              )}

              {dossierNotice && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  {dossierNotice}
                </div>
              )}

              {/* Longitudinal Healing Trajectory OR Baseline Morphometry Card */}
              <div className="p-4 rounded-2xl bg-white/80 dark:bg-[#0e1612]/80 border border-[#12464e]/10 dark:border-[#223229] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#12464e] dark:text-[#aceba7] flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5" />
                    {chronologicalVisits.length >= 2 ? 'Longitudinal Healing Trajectory' : 'Baseline Wound Morphometry'}
                  </span>
                  {dossierLoading ? (
                    <span className="text-[10px] font-mono text-slate-400">Loading visits...</span>
                  ) : (
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#12464e]/8 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]">
                      {Math.max(chronologicalVisits.length, selectedRow.scanCount)} {Math.max(chronologicalVisits.length, selectedRow.scanCount) === 1 ? 'Visit' : 'Visits'}
                    </span>
                  )}
                </div>

                {trajectoryMetrics ? (
                  <>
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#141e18] border border-slate-200/70 dark:border-[#223229]">
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Area Progression</span>
                        <div className="flex items-center gap-1.5 mt-0.5 font-mono font-extrabold">
                          {trajectoryMetrics.deltaArea < 0 ? (
                            <TrendingDown className="w-3.5 h-3.5 text-emerald-500" />
                          ) : trajectoryMetrics.deltaArea > 0 ? (
                            <TrendingUp className="w-3.5 h-3.5 text-rose-500" />
                          ) : (
                            <Minus className="w-3.5 h-3.5 text-slate-400" />
                          )}
                          <span className={trajectoryMetrics.deltaArea <= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                            {trajectoryMetrics.deltaArea > 0 ? '+' : ''}
                            {trajectoryMetrics.deltaArea.toFixed(2)} cm²
                          </span>
                          {trajectoryMetrics.pctChange !== null && (
                            <span className="text-[10px] text-slate-500">
                              ({trajectoryMetrics.pctChange > 0 ? '+' : ''}{trajectoryMetrics.pctChange}%)
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#141e18] border border-slate-200/70 dark:border-[#223229]">
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">SINBAD Trajectory</span>
                        <div className="flex items-center gap-1.5 mt-0.5 font-mono font-extrabold text-slate-800 dark:text-white">
                          <span>{trajectoryMetrics.firstSinbad}/6 → {trajectoryMetrics.latestSinbad}/6</span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded ${trajectoryMetrics.deltaSinbad <= 0 ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300' : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'}`}>
                            {trajectoryMetrics.deltaSinbad > 0 ? `+${trajectoryMetrics.deltaSinbad}` : trajectoryMetrics.deltaSinbad}
                          </span>
                        </div>
                      </div>
                    </div>

                    {renderTrajectoryChart()}
                  </>
                ) : (
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#141e18] border border-slate-200/70 dark:border-[#223229]">
                      <span className="text-[10px] font-mono text-slate-400 block">Planar Area</span>
                      <span className="font-mono font-extrabold text-[#12464e] dark:text-[#aceba7]">
                        {selectedRow.areaCurrent} cm²
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#141e18] border border-slate-200/70 dark:border-[#223229]">
                      <span className="text-[10px] font-mono text-slate-400 block">Max Depth</span>
                      <span className="font-mono font-extrabold text-slate-800 dark:text-white">
                        {Number(selectedRow.raw?.maxDepthMm || 0).toFixed(1)} mm
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#141e18] border border-slate-200/70 dark:border-[#223229]">
                      <span className="text-[10px] font-mono text-slate-400 block">Scale</span>
                      <span className="font-mono font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1">
                        <Ruler className="w-3 h-3" />
                        {selectedRow.arucoDetected ? 'ArUco' : 'Est.'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* 6-Factor SINBAD Clinical Breakdown */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    SINBAD Domain Breakdown
                  </span>
                  <span className="font-mono font-bold text-[#12464e] dark:text-[#aceba7]">
                    Total {selectedRow.sinbadCurrent} / 6
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {SINBAD_FACTORS.map((f) => {
                    const active = selectedRow.factors[f.key] === 1
                    return (
                      <div
                        key={f.key}
                        className={`px-2.5 py-1.5 rounded-xl border flex items-center justify-between gap-2 ${
                          active
                            ? 'bg-rose-50/70 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
                            : 'bg-slate-50/80 dark:bg-[#141e18] border-slate-200/70 dark:border-[#223229] text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <span className="truncate font-semibold">{f.letter} · {f.label}</span>
                        <span className="font-mono font-extrabold shrink-0">{active ? '+1' : '0'}</span>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Chronological Visit Timeline */}
              {(() => {
                const allVisits = historyVisits.length > 0 ? historyVisits : [selectedRow.raw]
                const visibleVisits = showAllVisits ? allVisits : allVisits.slice(0, 4)
                return (
                  <div className="space-y-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                      Chronological Visit Log ({allVisits.length})
                    </span>
                    <div className="space-y-1.5">
                      {visibleVisits.map((v, idx) => {
                        const vScore = Number(v.calculatedSinbad ?? v.sinbadScore ?? 0)
                        const vArea = Number(v.woundAreaCm2 ?? 0).toFixed(2)
                        const vNum = v.visitNumber || (historyVisits.length > 0 ? historyVisits.length - idx : 1)
                        return (
                          <div
                            key={v.assessmentId || v.reportNumber || idx}
                            className="p-2.5 rounded-xl bg-white dark:bg-[#141e18] border border-slate-200/80 dark:border-[#223229] flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-extrabold text-[10px] px-1.5 py-0.5 rounded bg-[#12464e]/10 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]">
                                  Visit #{vNum}
                                </span>
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {formatAssessedDate(v.timestamp || v.generatedAt)}
                                </span>
                                {v.verifiedByDoctor && <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />}
                              </div>
                              <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                {v.reportNumber || 'Assessment'} · <MapPin className="w-2.5 h-2.5 inline" /> {v.locationLabel || selectedRow.anatomicalSite}
                              </div>
                            </div>
                            <div className="text-right font-mono shrink-0">
                              <div className="font-extrabold text-[#12464e] dark:text-[#aceba7]">{vArea} cm²</div>
                              <div className="text-[10px] text-slate-500">SINBAD {vScore}/6</div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    {allVisits.length > 4 && (
                      <button
                        type="button"
                        onClick={() => setShowAllVisits((prev) => !prev)}
                        className="w-full py-1.5 px-3 rounded-full bg-[#12464e]/[0.06] hover:bg-[#12464e]/[0.12] border border-[#12464e]/12 text-[11px] font-bold text-[#12464e] transition-colors cursor-pointer"
                      >
                        {showAllVisits ? 'Show latest 4 visits' : `Show all ${allVisits.length} visits`}
                      </button>
                    )}
                  </div>
                )
              })()}

              {/* Specialist Referrals & Active Care Plan */}
              <div className="grid grid-cols-1 gap-2.5 pt-1 border-t border-[#12464e]/10 dark:border-white/5">
                <div className="space-y-1.5">
                  <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <Send className="w-3 h-3" /> Specialist Referrals ({patientReferrals.length})
                  </span>
                  {patientReferrals.length === 0 ? (
                    <p className="text-[11px] text-slate-400 dark:text-slate-500 italic">No specialist referrals dispatched for this MRN.</p>
                  ) : (
                    <div className="space-y-1">
                      {patientReferrals.slice(0, 3).map((ref, idx) => (
                        <div key={ref.id || idx} className="px-2.5 py-1.5 rounded-xl bg-rose-50/60 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-900/50 text-[11px] flex items-center justify-between gap-2">
                          <span
                            className="font-semibold text-slate-800 dark:text-slate-200 truncate"
                            title={`${ref.referralCode || ''}${ref.physicianName ? ` · ${ref.physicianName}` : ''}`}
                          >
                            {ref.departmentLabel || ref.department || ref.specialty || 'Specialist Unit'}
                          </span>
                          <span className="font-mono font-bold text-[10px] uppercase text-rose-700 dark:text-rose-300 shrink-0">
                            {ref.priority || 'URGENT'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {selectedRow.verified && Array.isArray(selectedRow.raw?.prescriptions) && selectedRow.raw.prescriptions.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                      <Pill className="w-3 h-3" /> Verified Regimen ({selectedRow.raw.prescriptions.length})
                    </span>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50 rounded-xl p-2.5">
                      {selectedRow.raw.prescriptions.slice(0, 3).map((rx, i) => (
                        <div key={i} className="truncate">• {typeof rx === 'string' ? rx : (rx?.name || rx?.medication || JSON.stringify(rx))}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
