import React, { useState, useEffect, useMemo } from 'react'
import {
  Activity,
  ShieldAlert,
  Download,
  BarChart3,
  Crosshair,
  HeartPulse,
  Ruler,
  Calendar,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Footprints,
  SlidersHorizontal
} from 'lucide-react'
import { fetchClinicAnalyticsSummary, getAuthToken } from '../services/api'
import { downloadCsvBlob } from '../utils/csvExport'
import ClinicalSelect from './ClinicalSelect'
import { FluidTabs } from './fluid'

function getTissuePct(tissue, key, shortKey) {
  if (!tissue || typeof tissue !== 'object') return 0
  const val = tissue[key] ?? tissue[shortKey] ?? 0
  return Number.isFinite(Number(val)) ? Number(val) : 0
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
  return 'unspecified'
}

function getEtiologyKey(c) {
  const neuro = Number(c.neuropathyScore) === 1
  const isch = Number(c.ischemiaScore) === 1
  if (neuro && isch) return 'neuro_ischemic'
  if (neuro && !isch) return 'pure_neuropathic'
  if (!neuro && isch) return 'pure_ischemic'
  return 'no_deficit'
}

function parseHba1cValue(raw) {
  if (!raw || typeof raw !== 'string' && typeof raw !== 'number') return null
  const match = String(raw).match(/(\d+(?:\.\d+)?)/)
  if (!match) return null
  const num = parseFloat(match[1])
  if (!Number.isFinite(num) || num <= 2 || num > 25) return null
  return num
}

export default function AnalyticsView({
  cases = [],
  appointments = [],
  onSelectPatient,
  onNavigateToQueue
}) {
  const [includeArchived, setIncludeArchived] = useState(false)
  const [serverSummary, setServerSummary] = useState(null)
  const [loadingArchive, setLoadingArchive] = useState(false)

  const [cohortSlice, setCohortSlice] = useState('all') // 'all' | 'ulcers' | 'critical' | 'verified' | 'unverified'
  const [etiologyFilter, setEtiologyFilter] = useState('all')
  const [hoveredTier, setHoveredTier] = useState(null)
  const [selectedZone, setSelectedZone] = useState(null) // 'forefoot' | 'midfoot' | 'hindfoot' | 'unspecified' | null
  const [hoveredDot, setHoveredDot] = useState(null)
  const [showAllScatterPills, setShowAllScatterPills] = useState(false)

  useEffect(() => {
    if (!getAuthToken()) return
    let cancelled = false
    setLoadingArchive(true)
    fetchClinicAnalyticsSummary({
      includeArchived,
      slice: cohortSlice,
      etiology: etiologyFilter
    })
      .then((res) => {
        if (cancelled) return
        if (res.success && res.data) {
          setServerSummary(res.data)
        } else {
          setServerSummary(null)
        }
      })
      .catch(() => {
        if (!cancelled) setServerSummary(null)
      })
      .finally(() => {
        if (!cancelled) setLoadingArchive(false)
      })
    return () => {
      cancelled = true
    }
  }, [includeArchived, cohortSlice, etiologyFilter, cases?.length])

  // Local fallback cohort when offline or summary endpoint unavailable
  const baseCohort = useMemo(() => {
    return Array.isArray(cases) ? cases : []
  }, [cases])

  // Apply interactive cohort slicer
  const filteredCohort = useMemo(() => {
    return baseCohort.filter((c) => {
      const sinbad = Number(c.calculatedSinbad ?? c.sinbadScore ?? 0)
      const area = Number(c.woundAreaCm2 ?? 0)
      if (cohortSlice === 'ulcers' && area <= 0) return false
      if (cohortSlice === 'critical' && sinbad < 4) return false
      if (cohortSlice === 'verified' && !c.verifiedByDoctor) return false
      if (cohortSlice === 'unverified' && c.verifiedByDoctor) return false
      if (etiologyFilter !== 'all' && getEtiologyKey(c) !== etiologyFilter) return false
      return true
    })
  }, [baseCohort, cohortSlice, etiologyFilter])

  const analytics = useMemo(() => {
    // Appointment Pipeline Funnel (from real appointments prop)
    const safeAppts = Array.isArray(appointments) ? appointments : []
    const apptRequested = safeAppts.filter((a) => String(a.status || 'REQUESTED').toUpperCase() === 'REQUESTED').length
    const apptConfirmed = safeAppts.filter((a) => String(a.status || '').toUpperCase() === 'CONFIRMED').length
    const apptRescheduled = safeAppts.filter((a) => String(a.status || '').toUpperCase() === 'RESCHEDULED').length
    const apptCompleted = safeAppts.filter((a) => String(a.status || '').toUpperCase() === 'COMPLETED').length
    const apptCancelled = safeAppts.filter((a) => String(a.status || '').toUpperCase() === 'CANCELLED').length

    if (serverSummary && typeof serverSummary.count === 'number') {
      const sCount = serverSummary.count
      const sPct = (n) => (sCount > 0 ? Math.round((n / sCount) * 100) : 0)
      const hist = Array.isArray(serverSummary.histogram) ? serverSummary.histogram : []
      const hasServerAppts = typeof serverSummary.apptsTotal === 'number' && Array.isArray(serverSummary.apptStages)
      return {
        ...serverSummary,
        maxHist: Math.max(1, ...hist.map((h) => h.count || 0)),
        apptsTotal: hasServerAppts ? serverSummary.apptsTotal : safeAppts.length,
        apptStages: hasServerAppts
          ? serverSummary.apptStages
          : [
            { label: 'Requested', count: apptRequested, color: 'bg-amber-400' },
            { label: 'Confirmed', count: apptConfirmed, color: 'bg-emerald-500' },
            { label: 'Rescheduled', count: apptRescheduled, color: 'bg-sky-500' },
            { label: 'Completed', count: apptCompleted, color: 'bg-[#12464e] dark:bg-[#aceba7]' },
            { label: 'Cancelled', count: apptCancelled, color: 'bg-rose-500' }
          ],
        pct: sPct
      }
    }

    const count = filteredCohort.length
    const pct = (n) => (count > 0 ? Math.round((n / count) * 100) : 0)

    const sinbadScores = filteredCohort.map((c) => Math.max(0, Math.min(6, Math.round(Number(c.calculatedSinbad ?? c.sinbadScore ?? 0)))))
    const meanSinbad = count > 0 ? (sinbadScores.reduce((a, b) => a + b, 0) / count).toFixed(1) : '0.0'

    const areas = filteredCohort.map((c) => Number(c.woundAreaCm2 || 0)).sort((a, b) => a - b)
    let medianArea = '0.00'
    if (count > 0) {
      const mid = Math.floor(count / 2)
      const med = count % 2 !== 0 ? areas[mid] : (areas[mid - 1] + areas[mid]) / 2
      medianArea = med.toFixed(2)
    }
    const meanArea = count > 0 ? (areas.reduce((a, b) => a + b, 0) / count).toFixed(2) : '0.00'

    const verifiedCount = filteredCohort.filter((c) => Boolean(c.verifiedByDoctor)).length
    const verifiedPct = pct(verifiedCount)
    const calibratedCount = filteredCohort.filter((c) => Boolean(c.arucoDetected)).length
    const calibratedPct = pct(calibratedCount)
    const reverifyCount = filteredCohort.filter((c) => Boolean(c.reverificationRequested)).length
    const unreviewedCriticalCount = filteredCohort.filter(
      (c) => Number(c.calculatedSinbad ?? c.sinbadScore ?? 0) >= 4 && !c.verifiedByDoctor
    ).length

    // 4-Tier Risk Stratification
    const tierLow = filteredCohort.filter((c) => Number(c.calculatedSinbad ?? 0) <= 1).length
    const tierMod = filteredCohort.filter((c) => {
      const s = Number(c.calculatedSinbad ?? 0)
      return s >= 2 && s <= 3
    }).length
    const tierUrg = filteredCohort.filter((c) => {
      const s = Number(c.calculatedSinbad ?? 0)
      return s >= 4 && s <= 5
    }).length
    const tierCrit6 = filteredCohort.filter((c) => Number(c.calculatedSinbad ?? 0) >= 6).length

    // Exact 7-bucket 0..6 histogram
    const histogram = [0, 1, 2, 3, 4, 5, 6].map((score) => {
      const n = sinbadScores.filter((s) => s === score).length
      return { score, count: n, pct: pct(n) }
    })
    const maxHist = Math.max(1, ...histogram.map((h) => h.count))

    // 6-Factor SINBAD Clinical Driver Matrix
    const factorDefs = [
      { key: 'siteScore', letter: 'S', name: 'Site (Mid / Hindfoot)', test: (c) => Number(c.siteScore) === 1 },
      { key: 'ischemiaScore', letter: 'I', name: 'Ischemia / PAD', test: (c) => Number(c.ischemiaScore) === 1 },
      { key: 'neuropathyScore', letter: 'N', name: 'Neuropathy (LOPS)', test: (c) => Number(c.neuropathyScore) === 1 },
      { key: 'bacterialScore', letter: 'B', name: 'Bacterial Infection', test: (c) => Number(c.bacterialScore) === 1 },
      { key: 'areaScore', letter: 'A', name: 'Area ≥ 1.0 cm²', test: (c) => Number(c.areaScore) === 1 },
      { key: 'depthScore', letter: 'D', name: 'Depth (Tendon / Bone)', test: (c) => Number(c.depthScore) === 1 }
    ]
    const factors = factorDefs.map((f) => {
      const matched = filteredCohort.filter(f.test)
      const n = matched.length
      const avgSinbadWhenPresent = n > 0
        ? (matched.reduce((acc, c) => acc + Number(c.calculatedSinbad ?? 0), 0) / n).toFixed(1)
        : '—'
      return {
        ...f,
        count: n,
        pct: pct(n),
        avgSinbadWhenPresent
      }
    })

    // Anatomical Foot Zones
    const zoneBuckets = {
      forefoot: { id: 'forefoot', label: 'Forefoot & Toes', cases: [] },
      midfoot: { id: 'midfoot', label: 'Midfoot / Arch', cases: [] },
      hindfoot: { id: 'hindfoot', label: 'Hindfoot & Heel', cases: [] },
      unspecified: { id: 'unspecified', label: 'Unspecified / Other', cases: [] }
    }
    filteredCohort.forEach((c) => {
      const z = classifyFootZone(c.locationLabel, c.siteScore)
      zoneBuckets[z].cases.push(c)
    })
    const zones = Object.values(zoneBuckets).map((z) => {
      const n = z.cases.length
      const highRisk = z.cases.filter((c) => Number(c.calculatedSinbad ?? 0) >= 4).length
      const avgArea = n > 0 ? (z.cases.reduce((a, c) => a + Number(c.woundAreaCm2 || 0), 0) / n).toFixed(2) : '0.00'
      const highPct = n > 0 ? Math.round((highRisk / n) * 100) : 0
      return { id: z.id, label: z.label, count: n, sharePct: pct(n), highRisk, highPct, avgArea }
    })

    // Etiology Cross-Matrix
    const etioGroups = [
      { id: 'pure_neuropathic', label: 'Pure Neuropathic', dot: 'bg-[#aceba7]', text: 'text-[#12464e] dark:text-[#aceba7]' },
      { id: 'neuro_ischemic', label: 'Neuro-Ischemic', dot: 'bg-rose-500', text: 'text-rose-600 dark:text-rose-400' },
      { id: 'pure_ischemic', label: 'Pure Ischemic', dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400' },
      { id: 'no_deficit', label: 'No Deficit Recorded', dot: 'bg-slate-400', text: 'text-slate-600 dark:text-slate-300' }
    ].map((g) => {
      const grp = filteredCohort.filter((c) => getEtiologyKey(c) === g.id)
      const n = grp.length
      return {
        ...g,
        count: n,
        pct: pct(n),
        meanSinbad: n > 0 ? (grp.reduce((a, c) => a + Number(c.calculatedSinbad ?? 0), 0) / n).toFixed(1) : '—',
        meanArea: n > 0 ? (grp.reduce((a, c) => a + Number(c.woundAreaCm2 || 0), 0) / n).toFixed(2) : '—'
      }
    })

    // Active Ulcer Tissue Morphometry
    const ulcerCases = filteredCohort.filter((c) => Number(c.woundAreaCm2 || 0) > 0)
    const ulcerCount = ulcerCases.length
    const avgGran = ulcerCount > 0 ? Math.round(ulcerCases.reduce((a, c) => a + getTissuePct(c.tissueBreakdown, 'granulation', 'gran'), 0) / ulcerCount) : 0
    const avgSlough = ulcerCount > 0 ? Math.round(ulcerCases.reduce((a, c) => a + getTissuePct(c.tissueBreakdown, 'slough', 'slough'), 0) / ulcerCount) : 0
    const avgNecr = ulcerCount > 0 ? Math.round(ulcerCases.reduce((a, c) => a + getTissuePct(c.tissueBreakdown, 'necrotic', 'necr'), 0) / ulcerCount) : 0

    // Glycemic Burden (HbA1c Distribution)
    let hbLow = 0
    let hbElevated = 0
    let hbHigh = 0
    let hbUnknown = 0
    filteredCohort.forEach((c) => {
      const val = parseHba1cValue(c.hba1c)
      if (val === null) hbUnknown += 1
      else if (val < 7.0) hbLow += 1
      else if (val < 9.0) hbElevated += 1
      else hbHigh += 1
    })

    // Appointment Pipeline Funnel (from real appointments prop) - computed at top of analytics memo

    return {
      count,
      meanSinbad,
      medianArea,
      meanArea,
      verifiedCount,
      verifiedPct,
      calibratedCount,
      calibratedPct,
      reverifyCount,
      unreviewedCriticalCount,
      tierLow,
      tierMod,
      tierUrg,
      tierCrit6,
      histogram,
      maxHist,
      factors,
      zones,
      etioGroups,
      ulcerCount,
      avgGran,
      avgSlough,
      avgNecr,
      glycemic: [
        { label: '< 7.0% Controlled', count: hbLow, pct: pct(hbLow), color: 'bg-emerald-500' },
        { label: '7.0 – 8.9% Elevated', count: hbElevated, pct: pct(hbElevated), color: 'bg-amber-400' },
        { label: '≥ 9.0% Poor Control', count: hbHigh, pct: pct(hbHigh), color: 'bg-rose-500' },
        { label: 'Not Recorded', count: hbUnknown, pct: pct(hbUnknown), color: 'bg-slate-300 dark:bg-slate-700' }
      ],
      apptsTotal: safeAppts.length,
      apptStages: [
        { label: 'Requested', count: apptRequested, color: 'bg-amber-400' },
        { label: 'Confirmed', count: apptConfirmed, color: 'bg-emerald-500' },
        { label: 'Rescheduled', count: apptRescheduled, color: 'bg-sky-500' },
        { label: 'Completed', count: apptCompleted, color: 'bg-[#12464e] dark:bg-[#aceba7]' },
        { label: 'Cancelled', count: apptCancelled, color: 'bg-rose-500' }
      ],
      pct
    }
  }, [filteredCohort, appointments, serverSummary])

  const exportEpidemiologyCSV = () => {
    const headers = ['Section', 'Metric', 'Value']
    const rows = [
      ['Cohort', 'Total Analyzed Cases', analytics.count],
      ['Cohort', 'Include Archived', includeArchived ? 'Yes' : 'No'],
      ['Cohort', 'Mean SINBAD Score', analytics.meanSinbad],
      ['Cohort', 'Median Wound Area (cm2)', analytics.medianArea],
      ['Cohort', 'Mean Wound Area (cm2)', analytics.meanArea],
      ['Quality', 'Physician Verified', `${analytics.verifiedCount} (${analytics.verifiedPct}%)`],
      ['Quality', 'ArUco Calibrated', `${analytics.calibratedCount} (${analytics.calibratedPct}%)`],
      ['Quality', 'Unreviewed Critical >=4', analytics.unreviewedCriticalCount],
      ...(analytics.histogram || []).map((h) => ['Histogram', `SINBAD ${h.score}/6`, `${h.count} (${h.pct}%)`]),
      ...(analytics.factors || []).map((f) => ['SINBAD Factor', `${f.letter} - ${f.name}`, `${f.count} (${f.pct}%) | Avg SINBAD ${f.avgSinbadWhenPresent}`]),
      ...(analytics.zones || []).map((z) => ['Foot Zone', z.label, `${z.count} (${z.sharePct}%) | High Risk ${z.highPct}%`]),
      ...(analytics.etioGroups || []).map((e) => ['Etiology', e.label, `${e.count} (${e.pct}%) | Mean SINBAD ${e.meanSinbad}`]),
      ['Tissue', `Active Ulcers (${analytics.ulcerCount})`, `Gran ${analytics.avgGran}% / Slough ${analytics.avgSlough}% / Necr ${analytics.avgNecr}%`],
      ...(analytics.apptStages || []).map((s) => ['Appointments', s.label, s.count])
    ]
    downloadCsvBlob(
      `heal6_population_analytics_${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    )
  }

  // Donut Ring Math
  const DONUT_R = 42
  const DONUT_C = 2 * Math.PI * DONUT_R
  const tierSegments = [
    { id: 'low', label: 'Low Risk (0–1)', count: analytics.tierLow, color: '#aceba7', pct: analytics.pct(analytics.tierLow) },
    { id: 'mod', label: 'Moderate (2–3)', count: analytics.tierMod, color: '#f59e0b', pct: analytics.pct(analytics.tierMod) },
    { id: 'urg', label: 'Urgent (4–5)', count: analytics.tierUrg, color: '#f43f5e', pct: analytics.pct(analytics.tierUrg) },
    { id: 'crit6', label: 'Critical (6)', count: analytics.tierCrit6, color: '#be123c', pct: analytics.pct(analytics.tierCrit6) }
  ]
  let runningOffset = 0
  const arcs = tierSegments.map((seg) => {
    const len = analytics.count > 0 ? (seg.count / analytics.count) * DONUT_C : 0
    const offset = -runningOffset
    runningOffset += len
    return { ...seg, len, offset }
  })

  // Scatter Plot Geometry (Area cm² vs SINBAD 0–6)
  const scatterGeometry = useMemo(() => {
    const W = 460
    const H = 236
    const PAD_L = 36
    const PAD_R = 22
    const PAD_T = 20
    const PAD_B = 30
    const plotW = W - PAD_L - PAD_R
    const plotH = H - PAD_T - PAD_B
    const sourcePoints = Array.isArray(serverSummary?.scatterPoints)
      ? serverSummary.scatterPoints.map((pt) => ({
        raw: {
          id: pt.id,
          name: pt.name,
          calculatedSinbad: pt.sinbad,
          woundAreaCm2: pt.area,
          infectionRiskPercent: pt.inf,
          verifiedByDoctor: Boolean(pt.verified)
        },
        id: pt.id,
        name: pt.name || pt.id,
        area: Math.max(0, Number(pt.area || 0)),
        sinbad: Math.max(0, Math.min(6, Number(pt.sinbad || 0))),
        inf: Number(pt.inf || 0),
        verified: Boolean(pt.verified)
      }))
      : filteredCohort.map((c) => ({
        raw: c,
        id: c.id,
        name: c.name || c.id,
        area: Math.max(0, Number(c.woundAreaCm2 || 0)),
        sinbad: Math.max(0, Math.min(6, Number(c.calculatedSinbad ?? c.sinbadScore ?? 0))),
        inf: Number(c.infectionRiskPercent || 0),
        verified: Boolean(c.verifiedByDoctor)
      }))

    const maxArea = Math.max(5, ...sourcePoints.map((pt) => pt.area * 1.12))
    const logDenom = Math.log1p(maxArea)
    const mapX = (areaVal) => PAD_L + (Math.log1p(Math.max(0, areaVal)) / logDenom) * plotW
    const mapY = (sinbadVal) => PAD_T + plotH - (Math.max(0, Math.min(6, sinbadVal)) / 6) * plotH

    const sortedSource = [...sourcePoints].sort((a, b) => {
      if (a.sinbad !== b.sinbad) return a.sinbad - b.sinbad
      if (a.area !== b.area) return a.area - b.area
      return String(a.id).localeCompare(String(b.id))
    })

    const nodes = sortedSource.map((pt, idx) => {
      const targetX = mapX(pt.area)
      const targetY = mapY(pt.sinbad)
      const r = Math.max(8.5, Math.min(12.5, 8.5 + pt.inf / 26))
      const words = String(pt.name || pt.id || '?').trim().split(/\s+/).filter(Boolean)
      const initials =
        words.length >= 2
          ? `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
          : String(words[0] || '?').slice(0, 2).toUpperCase()
      return {
        ...pt,
        initials,
        targetX,
        targetY,
        x: targetX + (((idx % 3) - 1) * 0.5),
        y: targetY + ((Math.floor(idx / 3) % 3) - 1) * 0.5,
        r
      }
    })

    // Deterministic pairwise force-relaxation so coincident/nearby nodes never overlap
    for (let iter = 0; iter < 36; iter += 1) {
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i]
          const b = nodes[j]
          let dx = b.x - a.x
          let dy = b.y - a.y
          let dist = Math.hypot(dx, dy)
          const minDist = a.r + b.r + 3.5
          if (dist < minDist) {
            if (dist < 0.001) {
              const angle = ((i * 2.399963) + (j * 0.7)) % (Math.PI * 2)
              dx = Math.cos(angle)
              dy = Math.sin(angle)
              dist = 1
            }
            const push = (minDist - dist) * 0.5
            const nx = dx / dist
            const ny = dy / dist
            a.x -= nx * push
            a.y -= ny * push
            b.x += nx * push
            b.y += ny * push
          }
        }
      }
      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i]
        n.x += (n.targetX - n.x) * 0.08
        n.y += (n.targetY - n.y) * 0.08
        n.x = Math.min(W - PAD_R - n.r - 2, Math.max(PAD_L + n.r + 2, n.x))
        n.y = Math.min(PAD_T + plotH - n.r - 2, Math.max(PAD_T + n.r + 2, n.y))
      }
    }

    const candidateTicks = [0, 1, 5, 15, 30, 50].filter((val) => val === 0 || val < maxArea * 0.85)
    const tickItems = []
    candidateTicks.forEach((val) => {
      const x = mapX(val)
      const tooCloseToMax = W - PAD_R - x < 58
      const prev = tickItems[tickItems.length - 1]
      const tooCloseToPrev = prev ? x - prev.x < 44 : false
      if (val === 0 || (!tooCloseToMax && !tooCloseToPrev)) {
        tickItems.push({
          val,
          label: val === 0 ? '0' : `${val} cm²`,
          x
        })
      }
    })

    const dangerX = mapX(1.0)
    const dangerY = mapY(4)
    return { W, H, PAD_L, PAD_R, PAD_T, PAD_B, plotW, plotH, maxArea, points: nodes, xTicks: tickItems, dangerX, dangerY }
  }, [filteredCohort, serverSummary])

  const getZoneFill = (zoneId) => {
    const z = analytics.zones.find((item) => item.id === zoneId)
    if (!z || z.count === 0) return 'fill-slate-200/70 dark:fill-[#192820]'
    if (z.highPct >= 50) return 'fill-rose-500/75 dark:fill-rose-500/70'
    if (z.highPct >= 20) return 'fill-amber-400/80 dark:fill-amber-500/70'
    return 'fill-[#12464e]/75 dark:fill-[#aceba7]/70'
  }

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6 md:p-8 max-w-7xl mx-auto w-full min-w-0 pb-12">
      {/* 1. Studio Header + Interactive Cohort Slicer */}
      <div className="relative z-20 glass-panel-luxury p-5 sm:p-6 rounded-[26px] flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#12464e]/8 dark:border-white/5 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#12464e] dark:bg-[#aceba7] text-white dark:text-[#0e120f] flex items-center justify-center shadow-xs">
                <BarChart3 className="w-4 h-4" />
              </div>
              <h2 className="text-2xl font-serif-luxury font-bold text-[#12464e] dark:text-white tracking-tight">
                Population Health &amp; Clinical Analytics
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cohort epidemiology, 6-factor SINBAD drivers, plantar risk distribution &amp; care-quality benchmarks.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIncludeArchived((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold border backdrop-blur-md fluid-pressable transition-all cursor-pointer ${includeArchived
                ? 'bg-[#12464e] text-[#aceba7] border-[#12464e] shadow-[0_8px_18px_-8px_rgba(18,70,78,0.48)]'
                : 'bg-white/75 hover:bg-white/95 text-slate-700 border-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.92)]'
                }`}
            >
              <span>{loadingArchive ? 'Loading Archive...' : includeArchived ? 'Cohort: Active + Archived' : 'Cohort: Active Only'}</span>
            </button>

            <button
              type="button"
              onClick={exportEpidemiologyCSV}
              disabled={analytics.count === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-700 bg-white/75 hover:bg-white/95 border border-white/85 backdrop-blur-md rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.92)] fluid-pressable cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-[#12464e]" />
              <span>Export Epidemiology CSV</span>
            </button>
          </div>
        </div>

        {/* Interactive Slicer Pills */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold uppercase text-slate-400 mr-1">
              <SlidersHorizontal className="w-3 h-3" /> Slice:
            </span>
            <FluidTabs
              layoutId="analytics-cohort-slice"
              ariaLabel="Analytics cohort slice"
              size="sm"
              activeId={cohortSlice}
              onChange={setCohortSlice}
              tabs={[
                { id: 'all', label: 'All', count: serverSummary?.totalBase ?? baseCohort.length },
                { id: 'ulcers', label: 'Active Ulcers' },
                { id: 'critical', label: 'High-Risk ≥4' },
                { id: 'verified', label: 'Verified' },
                { id: 'unverified', label: 'Unverified' }
              ]}
            />
          </div>

          <ClinicalSelect
            size="sm"
            value={etiologyFilter}
            onChange={setEtiologyFilter}
            options={[
              { value: 'all', label: 'Etiology: All Pathways' },
              { value: 'pure_neuropathic', label: 'Etiology: Pure Neuropathic' },
              { value: 'neuro_ischemic', label: 'Etiology: Neuro-Ischemic' },
              { value: 'pure_ischemic', label: 'Etiology: Pure Ischemic' },
              { value: 'no_deficit', label: 'Etiology: No Deficit Recorded' }
            ]}
            className="w-56"
          />
        </div>
      </div>

      {/* 2. Unified Dark-Teal 5-Index Executive Telemetry Ribbon */}
      <div className="rounded-3xl bg-gradient-to-r from-[#0f3d44] via-[#12464e] to-[#1a5258] text-white p-5 sm:p-6 shadow-md border border-[#aceba7]/20 grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="space-y-1">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[#aceba7]/80 flex items-center gap-1">
            <Activity className="w-3 h-3" /> Analyzed Cohort
          </span>
          <div className="text-2xl sm:text-3xl font-black tabular-nums">{analytics.count}</div>
          <span className="text-[10.5px] text-white/70 font-mono">
            of {serverSummary?.totalBase ?? baseCohort.length} total records
            {serverSummary && ' · Server Cohort'}
          </span>
        </div>

        <div className="space-y-1">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[#aceba7]/80 flex items-center gap-1">
            <ShieldAlert className="w-3 h-3" /> Mean SINBAD
          </span>
          <div className="text-2xl sm:text-3xl font-black tabular-nums text-[#aceba7]">
            {analytics.meanSinbad} <span className="text-sm font-normal text-white/70">/ 6</span>
          </div>
          <span className="text-[10.5px] text-white/70 font-mono">Cohort severity index</span>
        </div>

        <div className="space-y-1">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[#aceba7]/80 flex items-center gap-1">
            <Crosshair className="w-3 h-3" /> Median Wound Area
          </span>
          <div className="text-2xl sm:text-3xl font-black tabular-nums">
            {analytics.medianArea} <span className="text-sm font-normal text-white/70">cm²</span>
          </div>
          <span className="text-[10.5px] text-white/70 font-mono">Mean: {analytics.meanArea} cm²</span>
        </div>

        <div className="space-y-1">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[#aceba7]/80 flex items-center gap-1">
            <HeartPulse className="w-3 h-3" /> Physician Sign-Off
          </span>
          <div className="text-2xl sm:text-3xl font-black tabular-nums">{analytics.verifiedPct}%</div>
          <span className="text-[10.5px] text-white/70 font-mono">
            {analytics.verifiedCount} / {analytics.count} signed
          </span>
        </div>

        <div className="space-y-1 col-span-2 md:col-span-1">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[#aceba7]/80 flex items-center gap-1">
            <Ruler className="w-3 h-3" /> ArUco Precision
          </span>
          <div className="text-2xl sm:text-3xl font-black tabular-nums">{analytics.calibratedPct}%</div>
          <span className="text-[10.5px] text-white/70 font-mono">
            {analytics.calibratedCount} calibrated scans
          </span>
        </div>
      </div>

      {analytics.count === 0 ? (
        <div className="glass-panel-luxury p-10 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] text-center space-y-2">
          <p className="text-base font-bold text-slate-800 dark:text-white">
            {baseCohort.length === 0 ? 'No Live Patient Assessments Recorded Yet' : 'No Assessments Match Current Cohort Slice'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {baseCohort.length === 0
              ? 'Epidemiological distributions populate automatically as real screenings arrive from patients or clinic intake.'
              : 'Reset your cohort slice or etiology filter above to inspect all clinic data.'}
          </p>
        </div>
      ) : (
        <>
          {/* ROW 1: Risk Stratification Orbital Donut (exclusive to Analytics) + Exact 7-Bucket SINBAD Histogram */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-5 spotlight-card glass-panel-luxury p-6 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] shadow-xs flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between border-b border-[#12464e]/8 dark:border-white/5 pb-3">
                <div>
                  <h3 className="text-base font-serif-luxury font-bold text-[#12464e] dark:text-white">
                    Population Risk Stratification
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Hover segments to inspect tier share</p>
                </div>
                <span className="text-[10.5px] font-mono font-bold px-2.5 py-1 rounded-full bg-[#12464e]/8 dark:bg-[#aceba7]/15 text-[#12464e] dark:text-[#aceba7]">
                  n = {analytics.count}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-around gap-5 my-auto py-2">
                <div className="relative w-36 h-36 flex items-center justify-center shrink-0">
                  <div className="absolute inset-0 rounded-full border border-dashed border-[#aceba7]/35 animate-orbit-slow pointer-events-none" />
                  <svg className="w-32 h-32 transform -rotate-90" viewBox="0 0 100 100">
                    <circle cx="50" cy="50" r={DONUT_R} stroke="currentColor" className="text-slate-100 dark:text-slate-800" strokeWidth="11" fill="transparent" />
                    {arcs.map((seg) =>
                      seg.len > 0 ? (
                        <circle
                          key={seg.id}
                          cx="50"
                          cy="50"
                          r={DONUT_R}
                          stroke={seg.color}
                          strokeWidth={hoveredTier?.id === seg.id ? 14 : 11}
                          strokeDasharray={`${seg.len} ${DONUT_C - seg.len}`}
                          strokeDashoffset={seg.offset}
                          fill="transparent"
                          className="transition-all duration-200 cursor-pointer"
                          onMouseEnter={() => setHoveredTier(seg)}
                          onMouseLeave={() => setHoveredTier(null)}
                        />
                      ) : null
                    )}
                  </svg>
                  <div className="absolute flex flex-col items-center justify-center text-center pointer-events-none px-2">
                    <span className="text-2xl font-black text-[#12464e] dark:text-white leading-none">
                      {hoveredTier ? hoveredTier.count : analytics.count}
                    </span>
                    <span className="text-[11px] font-mono uppercase text-slate-500 dark:text-slate-400 font-bold mt-1 leading-tight">
                      {hoveredTier ? `${hoveredTier.pct}%` : 'Monitored'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-2.5 flex-1 w-full max-w-[210px] text-xs">
                  {arcs.map((seg) => (
                    <div
                      key={seg.id}
                      onMouseEnter={() => setHoveredTier(seg)}
                      onMouseLeave={() => setHoveredTier(null)}
                      className="cursor-pointer rounded-xl p-1.5 hover:bg-slate-50 dark:hover:bg-[#141e18] transition-colors"
                    >
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: seg.color }} />
                          {seg.label}
                        </span>
                        <span className="font-mono font-extrabold text-slate-700 dark:text-slate-200">
                          {seg.pct}% ({seg.count})
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${seg.pct}%`, backgroundColor: seg.color }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 spotlight-card glass-panel-luxury p-6 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] shadow-xs flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between border-b border-[#12464e]/8 dark:border-white/5 pb-3">
                <div>
                  <h3 className="text-base font-serif-luxury font-bold text-[#12464e] dark:text-white">
                    SINBAD 0–6 Granular Score Histogram
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Exact distribution across all seven IWGDF score buckets (threshold ≥4 triggers urgent salvage protocol)
                  </p>
                </div>
                <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                  Urgent ≥4: {analytics.tierUrg + analytics.tierCrit6}
                </span>
              </div>

              <svg viewBox="0 0 460 190" className="w-full h-52 overflow-visible">
                {/* Urgent Threshold Divider between Score 3 and Score 4 */}
                <line x1="262" y1="14" x2="262" y2="155" stroke="#f43f5e" strokeDasharray="4 4" strokeWidth="1.5" opacity="0.6" />
                <text x="268" y="24" className="fill-rose-500 text-[11px] font-mono font-bold">
                  URGENT ≥4 THRESHOLD →
                </text>

                <line x1="20" y1="155" x2="445" y2="155" stroke="currentColor" className="text-slate-200 dark:text-slate-800" strokeWidth="1" />

                {analytics.histogram.map((h, idx) => {
                  const barW = 38
                  const gap = 22
                  const x = 32 + idx * (barW + gap)
                  const maxBarH = 112
                  const barH = h.count > 0 ? Math.max(8, (h.count / analytics.maxHist) * maxBarH) : 4
                  const y = 155 - barH
                  const fill =
                    h.score >= 6
                      ? '#be123c'
                      : h.score >= 4
                        ? '#f43f5e'
                        : h.score >= 2
                          ? '#f59e0b'
                          : '#12464e'

                  return (
                    <g key={h.score}>
                      <rect
                        x={x}
                        y={y}
                        width={barW}
                        height={barH}
                        rx="8"
                        fill={h.count > 0 ? fill : 'currentColor'}
                        className={h.count === 0 ? 'text-slate-100 dark:text-slate-800/70' : 'transition-all duration-300'}
                      />
                      {h.count > 0 && (
                        <text x={x + barW / 2} y={y - 6} textAnchor="middle" className="fill-slate-800 dark:fill-white text-[11px] font-mono font-extrabold">
                          {h.count}
                        </text>
                      )}
                      <text x={x + barW / 2} y="172" textAnchor="middle" className="fill-slate-600 dark:fill-slate-300 text-[10.5px] font-mono font-bold">
                        Score {h.score}
                      </text>
                      <text x={x + barW / 2} y="185" textAnchor="middle" className="fill-slate-500 text-[11px] font-mono">
                        {h.pct}%
                      </text>
                    </g>
                  )
                })}
              </svg>
            </div>
          </div>

          {/* ROW 2: 6-Factor SINBAD Clinical Driver Matrix + Interactive Plantar Foot Anatomical Risk Map */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-6 spotlight-card glass-panel-luxury p-6 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] shadow-xs flex flex-col gap-4">
              <div className="border-b border-[#12464e]/8 dark:border-white/5 pb-3">
                <h3 className="text-base font-serif-luxury font-bold text-[#12464e] dark:text-white">
                  6-Factor SINBAD Clinical Driver Matrix
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Prevalence of each binary risk domain and mean cohort SINBAD score when present
                </p>
              </div>

              <div className="space-y-3 my-auto">
                {analytics.factors.map((f) => (
                  <div key={f.key} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-[#12464e] dark:bg-[#aceba7] text-[#aceba7] dark:text-[#0e120f] font-mono font-extrabold text-[11px] flex items-center justify-center shrink-0">
                          {f.letter}
                        </span>
                        <span className="font-bold text-slate-800 dark:text-slate-200 truncate">{f.name}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">
                          Avg SINBAD <strong className="text-[#12464e] dark:text-[#aceba7]">{f.avgSinbadWhenPresent}</strong>
                        </span>
                        <span className="font-extrabold text-slate-900 dark:text-white w-16 text-right">
                          {f.count} ({f.pct}%)
                        </span>
                      </div>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${f.pct >= 50
                          ? 'bg-gradient-to-r from-amber-500 to-rose-500'
                          : 'bg-gradient-to-r from-[#12464e] to-[#aceba7]'
                          }`}
                        style={{ width: `${f.count > 0 ? Math.max(f.pct, 4) : 0}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 spotlight-card glass-panel-luxury p-6 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] shadow-xs flex flex-col gap-4">
              <div className="flex items-start justify-between gap-2 border-b border-[#12464e]/8 dark:border-white/5 pb-3">
                <div>
                  <h3 className="text-base font-serif-luxury font-bold text-[#12464e] dark:text-white flex items-center gap-2">
                    <Footprints className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
                    <span>Anatomical Foot Zone Risk Map</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Click a plantar region to inspect regional ulcer acuity &amp; mean area
                  </p>
                </div>
                {selectedZone && (
                  <button
                    type="button"
                    onClick={() => setSelectedZone(null)}
                    className="shrink-0 text-[10.5px] font-bold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-[#15221b] text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Clear Zone
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center my-auto">
                {/* Custom SVG Plantar Foot Zones */}
                <div className="sm:col-span-5 flex flex-col items-center justify-center">
                  <svg viewBox="0 0 180 300" className="w-40 h-60 select-none">
                    {/* Toe Digits Accent */}
                    <circle cx="55" cy="28" r="12" className={`${getZoneFill('forefoot')} opacity-85 cursor-pointer`} onClick={() => setSelectedZone('forefoot')} />
                    <circle cx="80" cy="23" r="10" className={`${getZoneFill('forefoot')} opacity-85 cursor-pointer`} onClick={() => setSelectedZone('forefoot')} />
                    <circle cx="101" cy="29" r="9" className={`${getZoneFill('forefoot')} opacity-85 cursor-pointer`} onClick={() => setSelectedZone('forefoot')} />
                    <circle cx="119" cy="40" r="8" className={`${getZoneFill('forefoot')} opacity-85 cursor-pointer`} onClick={() => setSelectedZone('forefoot')} />
                    <circle cx="133" cy="54" r="7" className={`${getZoneFill('forefoot')} opacity-85 cursor-pointer`} onClick={() => setSelectedZone('forefoot')} />

                    {/* Forefoot Pad */}
                    <path
                      d="M42,88 C40,56 62,42 95,46 C125,50 140,70 135,105 L44,114 Z"
                      onClick={() => setSelectedZone('forefoot')}
                      className={`${getZoneFill('forefoot')} cursor-pointer transition-all stroke-white dark:stroke-[#0e120f] ${selectedZone === 'forefoot' ? 'stroke-[3px] opacity-100' : 'stroke-[1.5px] hover:opacity-90'
                        }`}
                    />
                    <text x="89" y="84" textAnchor="middle" className="fill-white text-[10px] font-mono font-extrabold pointer-events-none">
                      FOREFOOT
                    </text>

                    {/* Midfoot Arch */}
                    <path
                      d="M45,118 L134,109 C130,145 125,172 119,195 L53,195 C52,165 46,142 45,118 Z"
                      onClick={() => setSelectedZone('midfoot')}
                      className={`${getZoneFill('midfoot')} cursor-pointer transition-all stroke-white dark:stroke-[#0e120f] ${selectedZone === 'midfoot' ? 'stroke-[3px] opacity-100' : 'stroke-[1.5px] hover:opacity-90'
                        }`}
                    />
                    <text x="89" y="158" textAnchor="middle" className="fill-white text-[10px] font-mono font-extrabold pointer-events-none">
                      MIDFOOT
                    </text>

                    {/* Hindfoot Heel */}
                    <path
                      d="M53,199 L119,199 C120,242 108,274 86,274 C63,274 52,242 53,199 Z"
                      onClick={() => setSelectedZone('hindfoot')}
                      className={`${getZoneFill('hindfoot')} cursor-pointer transition-all stroke-white dark:stroke-[#0e120f] ${selectedZone === 'hindfoot' ? 'stroke-[3px] opacity-100' : 'stroke-[1.5px] hover:opacity-90'
                        }`}
                    />
                    <text x="86" y="239" textAnchor="middle" className="fill-white text-[10px] font-mono font-extrabold pointer-events-none">
                      HINDFOOT
                    </text>
                  </svg>
                </div>

                {/* Zone Metrics Table */}
                <div className="sm:col-span-7 space-y-2">
                  {analytics.zones.map((z) => {
                    const isSel = selectedZone === z.id
                    return (
                      <button
                        key={z.id}
                        type="button"
                        onClick={() => setSelectedZone(isSel ? null : z.id)}
                        className={`w-full text-left p-3 rounded-2xl border transition-all cursor-pointer ${isSel
                          ? 'bg-[#12464e] text-white border-[#12464e] shadow-xs'
                          : 'bg-white/75 dark:bg-[#141e18] border-slate-200/80 dark:border-[#223229] hover:border-[#12464e]/35'
                          }`}
                      >
                        <div className="flex items-center justify-between text-xs font-bold">
                          <span>{z.label}</span>
                          <span className="font-mono">
                            {z.count} ({z.sharePct}%)
                          </span>
                        </div>
                        <div className={`flex items-center justify-between text-[10.5px] font-mono mt-1 ${isSel ? 'text-[#aceba7]' : 'text-slate-500 dark:text-slate-400'}`}>
                          <span>Mean Area: {z.avgArea} cm²</span>
                          <span>High-Risk ≥4: {z.highPct}%</span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* ROW 3: Area x SINBAD Correlation Scatter Plot + Etiology Cross-Tab & Tissue/Glycemic Profile */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-7 spotlight-card glass-panel-luxury p-6 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] shadow-xs flex flex-col gap-3">
              <div className="flex flex-col gap-2 border-b border-[#12464e]/8 dark:border-white/5 pb-3">
                <div>
                  <h3 className="text-base font-serif-luxury font-bold text-[#12464e] dark:text-white">
                    Wound Area (cm²) × SINBAD Severity Scatter
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Bubble size reflects infection risk signal; click any patient node to inspect Command Center
                  </p>
                </div>
                <div className="h-7 flex items-center">
                  {hoveredDot ? (
                    <span className="inline-flex items-center h-7 px-3 rounded-full text-[11px] font-mono font-bold bg-[#12464e] text-[#aceba7] fluid-metric truncate max-w-full">
                      {hoveredDot.name} · {hoveredDot.area.toFixed(2)} cm² · SINBAD {hoveredDot.sinbad}/6
                    </span>
                  ) : (
                    <span className="inline-flex items-center h-7 px-3 rounded-full text-[11px] font-medium bg-[#12464e]/[0.06] text-slate-500 truncate max-w-full">
                      Hover a patient node to inspect metrics · click to open chart
                    </span>
                  )}
                </div>
              </div>

              <svg viewBox={`0 0 ${scatterGeometry.W} ${scatterGeometry.H}`} className="w-full h-56 overflow-visible">
                {/* Shaded Urgent Salvage Quadrant (Area >= 1.0 && SINBAD >= 4) */}
                <rect
                  x={scatterGeometry.dangerX}
                  y={scatterGeometry.PAD_T}
                  width={Math.max(0, scatterGeometry.W - scatterGeometry.PAD_R - scatterGeometry.dangerX)}
                  height={Math.max(0, scatterGeometry.dangerY - scatterGeometry.PAD_T)}
                  fill="#f43f5e"
                  opacity="0.07"
                  rx="6"
                />
                <text
                  x={scatterGeometry.W - scatterGeometry.PAD_R - 6}
                  y={scatterGeometry.PAD_T + 12}
                  textAnchor="end"
                  className="fill-rose-500 text-[8.5px] font-mono font-bold"
                >
                  HIGH-ACUITY SALVAGE ZONE (Area ≥1cm², SINBAD ≥4)
                </text>

                {/* Horizontal Y Gridlines (0..6) */}
                {[0, 2, 4, 6].map((val) => {
                  const y = scatterGeometry.PAD_T + scatterGeometry.plotH - (val / 6) * scatterGeometry.plotH
                  return (
                    <g key={val}>
                      <line
                        x1={scatterGeometry.PAD_L}
                        y1={y}
                        x2={scatterGeometry.W - scatterGeometry.PAD_R}
                        y2={y}
                        stroke="currentColor"
                        className="text-slate-200/80 dark:text-slate-800/80"
                        strokeDasharray="3 3"
                      />
                      <text x={scatterGeometry.PAD_L - 6} y={y + 3} textAnchor="end" className="fill-slate-500 text-[11px] font-mono">
                        {val}
                      </text>
                    </g>
                  )
                })}

                {/* Log1p X-Axis Vertical Guide Ticks */}
                {scatterGeometry.xTicks.map((tk) => (
                  <g key={tk.val}>
                    {tk.val > 0 && (
                      <line
                        x1={tk.x}
                        y1={scatterGeometry.PAD_T}
                        x2={tk.x}
                        y2={scatterGeometry.PAD_T + scatterGeometry.plotH}
                        stroke="currentColor"
                        className="text-slate-200/70"
                        strokeDasharray="2 3"
                      />
                    )}
                    <text
                      x={tk.x}
                      y={scatterGeometry.H - 6}
                      textAnchor={tk.val === 0 ? 'start' : 'middle'}
                      className="fill-slate-500 text-[10px] font-mono"
                    >
                      {tk.label}
                    </text>
                  </g>
                ))}
                <text x={scatterGeometry.W - scatterGeometry.PAD_R} y={scatterGeometry.H - 6} textAnchor="end" className="fill-slate-500 text-[10px] font-mono fluid-metric">
                  {scatterGeometry.maxArea.toFixed(1)} cm²
                </text>

                {/* Patient Bubbles (collision-separated, initials inside, hovered drawn on top) */}
                {[...scatterGeometry.points]
                  .sort((a, b) => (a.id === hoveredDot?.id ? 1 : b.id === hoveredDot?.id ? -1 : 0))
                  .map((pt) => {
                    const fill = pt.sinbad >= 4 ? '#f43f5e' : pt.sinbad >= 2 ? '#f59e0b' : '#12464e'
                    const isHovered = hoveredDot?.id === pt.id
                    const isDimmed = Boolean(hoveredDot && !isHovered)
                    return (
                      <g
                        key={pt.id}
                        className="cursor-pointer"
                        opacity={isDimmed ? 0.35 : 1}
                        onMouseEnter={() => setHoveredDot(pt)}
                        onMouseLeave={() => setHoveredDot(null)}
                        onClick={() => onSelectPatient && onSelectPatient(pt.id, pt.raw)}
                      >
                        <title>{`${pt.name} (${pt.id}) — Area: ${pt.area.toFixed(2)} cm², SINBAD: ${pt.sinbad}/6, Signal: ${pt.inf.toFixed(0)}%`}</title>
                        {isHovered && (
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={pt.r + 5}
                            fill={fill}
                            fillOpacity="0.22"
                            pointerEvents="none"
                          />
                        )}
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={isHovered ? pt.r + 1.5 : pt.r}
                          fill={fill}
                          fillOpacity={isHovered ? '0.98' : '0.88'}
                          stroke={pt.verified ? '#ffffff' : '#aceba7'}
                          strokeWidth={isHovered ? '2.5' : '2'}
                          pointerEvents="none"
                        />
                        <text
                          x={pt.x}
                          y={pt.y + 2.4}
                          textAnchor="middle"
                          className="fill-white text-[7px] font-extrabold pointer-events-none select-none"
                        >
                          {pt.initials}
                        </text>
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={pt.r + 2}
                          fill="transparent"
                        />
                      </g>
                    )
                  })}
              </svg>

              {/* Subtle Axis & Ring Legend */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                <span>White ring = Verified · Mint ring = Pending</span>
                <span>Logarithmic wound area scale →</span>
              </div>

              {/* Synchronized Interactive Patient Node Strip (sorted by clinical priority) */}
              {(() => {
                const sortedPills = [...scatterGeometry.points].sort(
                  (a, b) => b.sinbad - a.sinbad || b.area - a.area
                )
                const visiblePills = showAllScatterPills ? sortedPills : sortedPills.slice(0, 6)
                return (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-[#12464e]/10">
                    {visiblePills.map((pt) => {
                      const dotColor = pt.sinbad >= 4 ? 'bg-rose-500' : pt.sinbad >= 2 ? 'bg-amber-500' : 'bg-[#12464e]'
                      const isHovered = hoveredDot?.id === pt.id
                      return (
                        <button
                          key={`pill-${pt.id}`}
                          type="button"
                          onMouseEnter={() => setHoveredDot(pt)}
                          onMouseLeave={() => setHoveredDot(null)}
                          onClick={() => onSelectPatient && onSelectPatient(pt.id, pt.raw)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all cursor-pointer fluid-pressable ${isHovered
                            ? 'bg-[#12464e] text-white border-[#12464e] shadow-[0_6px_14px_-6px_rgba(18,70,78,0.5)]'
                            : 'bg-white/75 hover:bg-white text-slate-700 border-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.92)]'
                            }`}
                        >
                          <span className={`w-2 h-2 rounded-full shrink-0 ${isHovered ? 'bg-[#aceba7]' : dotColor}`} />
                          <span className="truncate max-w-[110px]">{pt.name}</span>
                          <span className={`font-mono text-[10px] fluid-metric ${isHovered ? 'text-[#aceba7]' : 'text-slate-500'}`}>
                            {pt.area.toFixed(1)}cm² · {pt.sinbad}/6
                          </span>
                        </button>
                      )
                    })}
                    {sortedPills.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setShowAllScatterPills((prev) => !prev)}
                        className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#12464e]/[0.07] hover:bg-[#12464e]/[0.13] text-[#12464e] transition-colors cursor-pointer"
                      >
                        {showAllScatterPills ? 'Show top 6' : `Show all ${sortedPills.length}`}
                      </button>
                    )}
                  </div>
                )
              })()}
            </div>

            <div className="lg:col-span-5 spotlight-card glass-panel-luxury p-6 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] shadow-xs flex flex-col gap-5">
              {/* Etiology Cross-Matrix */}
              <div className="space-y-3">
                <div className="border-b border-[#12464e]/8 dark:border-white/5 pb-3">
                  <h3 className="text-base font-serif-luxury font-bold text-[#12464e] dark:text-white">
                    Etiology × Severity Matrix
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Neuropathic vs. ischemic pathways &amp; tissue composition
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  {analytics.etioGroups.map((g) => (
                    <div key={g.id} className="p-3 rounded-2xl bg-white/80 border border-white/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]">
                      <div className="flex items-center justify-between text-[10.5px] font-sans font-bold tracking-wide text-slate-500">
                        <span className="truncate">{g.label}</span>
                        <span className={`w-2 h-2 rounded-full shrink-0 ${g.dot}`} />
                      </div>
                      <div className={`text-lg font-black mt-0.5 fluid-metric ${g.text}`}>
                        {g.count} <span className="text-xs font-mono font-semibold text-slate-400">({g.pct}%)</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                        {g.count === 0 ? 'No cases in cohort' : `SINBAD ${g.meanSinbad} · ${g.meanArea} cm²`}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Active Ulcer Tissue Morphometry + Glycemic HbA1c */}
              <div className="space-y-3.5 pt-3.5 border-t border-[#12464e]/10">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-700">
                      Active Ulcer Tissue ({analytics.ulcerCount} cases)
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 fluid-metric">
                      {analytics.avgGran}% G · {analytics.avgSlough}% S · {analytics.avgNecr}% N
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-slate-100 flex overflow-hidden">
                    <div style={{ width: `${analytics.avgGran}%` }} className="bg-emerald-500 h-full" />
                    <div style={{ width: `${analytics.avgSlough}%` }} className="bg-amber-400 h-full" />
                    <div style={{ width: `${analytics.avgNecr}%` }} className="bg-rose-500 h-full" />
                  </div>
                  <div className="flex items-center gap-3 text-[10px] font-medium text-slate-500 pt-0.5">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" /> Granulation
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-amber-400" /> Slough
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-rose-500" /> Necrotic
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-700 block">
                    Glycemic Burden (HbA1c Distribution)
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                    {analytics.glycemic.map((hb) => (
                      <div key={hb.label} className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white/80 border border-white/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]">
                        <span className="flex items-center gap-1.5 text-slate-600 truncate">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${hb.color}`} />
                          <span className="truncate">{hb.label}</span>
                        </span>
                        <span className="font-mono font-bold text-slate-800 ml-1 fluid-metric">{hb.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ROW 4: Diagnostic Quality & Care-Gap Watch + Live Clinic Appointment Funnel */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-6 spotlight-card glass-panel-luxury p-6 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] shadow-xs flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#12464e]/8 dark:border-white/5 pb-3">
                <h3 className="text-base font-serif-luxury font-bold text-[#12464e] dark:text-white flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
                  <span>Diagnostic Quality &amp; Care-Gap Watch</span>
                </h3>
                {analytics.unreviewedCriticalCount > 0 && onNavigateToQueue && (
                  <button
                    type="button"
                    onClick={onNavigateToQueue}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-full bg-[#12464e] hover:bg-[#175761] text-white shadow-[0_6px_16px_-6px_rgba(18,70,78,0.45)] fluid-pressable cursor-pointer shrink-0"
                  >
                    <span>Jump to Triage Desk</span>
                    <ArrowRight className="w-3 h-3 text-[#aceba7]" />
                  </button>
                )}
              </div>

              <div className="flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-3.5">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-bold text-slate-700">Physician Sign-Off Coverage</span>
                      <span className="font-mono font-bold text-[#12464e] fluid-metric">{analytics.verifiedPct}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div style={{ width: `${analytics.verifiedPct}%` }} className="h-full bg-[#12464e] rounded-full" />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-bold text-slate-700">ArUco Optical Calibration Rate</span>
                      <span className="font-mono font-bold text-emerald-600 fluid-metric">{analytics.calibratedPct}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div style={{ width: `${analytics.calibratedPct}%` }} className="h-full bg-emerald-500 rounded-full" />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className={`p-3.5 rounded-2xl border backdrop-blur-md ${analytics.unreviewedCriticalCount > 0 ? 'bg-rose-500/[0.06] border-rose-500/20' : 'bg-emerald-500/[0.07] border-emerald-500/20'}`}>
                    <span className="text-[10.5px] font-sans uppercase font-bold tracking-wide text-slate-500 block">
                      Unreviewed Critical (≥4)
                    </span>
                    <div className={`text-xl font-black mt-0.5 flex items-center gap-1.5 fluid-metric ${analytics.unreviewedCriticalCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                      {analytics.unreviewedCriticalCount > 0 && <AlertTriangle className="w-4 h-4" />}
                      <span>{analytics.unreviewedCriticalCount}</span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-amber-500/[0.08] border border-amber-500/20 backdrop-blur-md">
                    <span className="text-[10.5px] font-sans uppercase font-bold tracking-wide text-slate-500 block">
                      Re-Verify Requests
                    </span>
                    <div className="text-xl font-black text-amber-700 mt-0.5 fluid-metric">
                      {analytics.reverifyCount}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 spotlight-card glass-panel-luxury p-6 rounded-3xl border border-[#12464e]/12 dark:border-[#223229] shadow-xs flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between border-b border-[#12464e]/8 dark:border-white/5 pb-3">
                <h3 className="text-base font-serif-luxury font-bold text-[#12464e] dark:text-white flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#12464e] dark:text-[#aceba7]" />
                  <span>Clinic Appointment Pipeline Funnel</span>
                </h3>
                <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-[#15221b] text-slate-600 dark:text-slate-300">
                  {analytics.apptsTotal} Total Visits
                </span>
              </div>

              {analytics.apptsTotal === 0 ? (
                <div className="my-auto p-6 rounded-2xl bg-slate-50/80 dark:bg-[#0e1612]/70 border border-dashed border-slate-200 dark:border-[#223229] text-center text-xs text-slate-500 dark:text-slate-400">
                  No clinic appointments scheduled yet. Visit pipeline metrics appear live once consultations or follow-ups are booked.
                </div>
              ) : (
                <div className="space-y-3 my-auto">
                  {analytics.apptStages.map((st) => {
                    const widthPct = Math.round((st.count / Math.max(1, analytics.apptsTotal)) * 100)
                    return (
                      <div key={st.label} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-700 dark:text-slate-200">{st.label}</span>
                          <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                            {st.count} ({widthPct}%)
                          </span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div style={{ width: `${st.count > 0 ? Math.max(widthPct, 4) : 0}%` }} className={`h-full rounded-full ${st.color}`} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
