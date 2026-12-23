import React, { useState } from 'react'
import { Activity, AlertTriangle } from 'lucide-react'

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

function buildSmoothCraterPath(pts, minY, maxY) {
  if (!pts.length) return ''
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`
  let d = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[Math.min(pts.length - 1, i + 2)]
    if (Math.abs(p1.y - minY) < 0.15 && Math.abs(p2.y - minY) < 0.15) {
      d += ` L ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`
    } else {
      const cp1x = p1.x + (p2.x - p0.x) / 6
      const cp1y = clamp(p1.y + (p2.y - p0.y) / 6, minY, maxY)
      const cp2x = p2.x - (p3.x - p1.x) / 6
      const cp2y = clamp(p2.y - (p3.y - p1.y) / 6, minY, maxY)
      d += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`
    }
  }
  return d
}

export default function CraterCrossSectionProfile({
  profile = [],
  maxDepthMm = 0,
  isDeep = false,
  className = ''
}) {
  const [hoverPoint, setHoverPoint] = useState(null)

  const numericMaxDepth = Number(maxDepthMm || 0)
  const hasMeasuredProfile = Boolean(profile && profile.length > 0)
  const isHeuristicEstimate = !hasMeasuredProfile && numericMaxDepth > 0

  // Generate fallback estimate profile if measured array is empty
  const safeProfile = hasMeasuredProfile
    ? profile
    : numericMaxDepth === 0
      ? Array.from({ length: 40 }, (_, i) => ({ x_mm: Number((i * 0.7).toFixed(1)), depth_mm: 0.0 }))
      : Array.from({ length: 40 }, (_, i) => {
          const x = Number((i * 0.7).toFixed(1))
          const center = 14
          const dist = Math.abs(x - center)
          const depth = Math.max(0, numericMaxDepth * Math.exp(-(dist * dist) / 32))
          return { x_mm: x, depth_mm: Number(depth.toFixed(2)) }
        })

  const xValues = safeProfile.map((p) => p.x_mm)
  const depthValues = safeProfile.map((p) => p.depth_mm)

  const minX = Math.min(...xValues)
  const maxX = Math.max(...xValues, 25)
  const maxD =
    numericMaxDepth === 0
      ? 4.5
      : Math.max(5.0, Math.ceil((Math.max(...depthValues, numericMaxDepth) * 1.18) / 2) * 2)
  const depthStep = maxD <= 10 ? 2 : 4
  const depthTicks = []
  for (let d = 0; d <= maxD; d += depthStep) {
    depthTicks.push(d)
  }

  // Tight ~1:1 SVG viewBox for crisp text & minimal empty space
  const svgWidth = 400
  const svgHeight = 250
  const padding = { top: 32, right: 16, bottom: 30, left: 44 }

  const plotW = svgWidth - padding.left - padding.right
  const plotH = svgHeight - padding.top - padding.bottom

  const scaleX = (x) => padding.left + ((x - minX) / (maxX - minX || 1)) * plotW
  const scaleY = (depth) => padding.top + (depth / maxD) * plotH

  const plotPts = safeProfile.map((p) => ({ x: scaleX(p.x_mm), y: scaleY(p.depth_mm), raw: p }))
  const surfaceY = scaleY(0)
  const plotBottomY = svgHeight - padding.bottom
  const linePath = buildSmoothCraterPath(plotPts, surfaceY, plotBottomY)

  const startX = plotPts[0].x
  const endX = plotPts[plotPts.length - 1].x
  const areaPath = `${linePath} L ${endX.toFixed(1)},${surfaceY.toFixed(1)} L ${startX.toFixed(1)},${surfaceY.toFixed(1)} Z`

  const threshold4mmY = scaleY(4.0)
  const deepest =
    safeProfile.length > 0
      ? safeProfile.reduce((prev, curr) => (curr.depth_mm > prev.depth_mm ? curr : prev), safeProfile[0])
      : null
  const craterOnRight = deepest ? deepest.x_mm > (minX + maxX) / 2 : false

  const surfacePillW = 122
  const surfacePillX = craterOnRight ? padding.left + 6 : svgWidth - padding.right - surfacePillW - 4
  const barrierPillW = 152
  const barrierPillX = craterOnRight ? padding.left + 6 : svgWidth - padding.right - barrierPillW - 4

  return (
    <div
      className={`p-4 rounded-[22px] bg-white/85 border border-white/90 shadow-[0_14px_34px_-16px_rgba(12,46,58,0.14),inset_0_1px_0_rgba(255,255,255,0.95)] flex flex-col gap-3 h-full ${className}`}
    >
      {/* Header */}
      <div className="shrink-0 flex flex-wrap items-start justify-between gap-2 border-b border-[#12464e]/10 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-xl bg-teal-500/12 text-teal-700 flex items-center justify-center shrink-0">
            <Activity className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-[#12464e] tracking-tight leading-tight whitespace-nowrap">
              Ulcer Crater Profile
            </h4>
            <p className="text-[11px] text-slate-500 leading-tight mt-0.5">
              2D optical depth cross-section
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {isHeuristicEstimate && (
            <span className="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10.5px] font-mono font-bold leading-tight">
              Estimated (2D)
            </span>
          )}
          {isDeep ? (
            <span className="px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10.5px] font-semibold inline-flex items-center gap-1 leading-tight">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>Deep ≥4mm · Clinically Flagged</span>
            </span>
          ) : numericMaxDepth >= 4.0 ? (
            <span className="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10.5px] font-semibold inline-flex items-center gap-1 leading-tight">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>2D Alert ≥4mm (Confirm)</span>
            </span>
          ) : numericMaxDepth === 0 ? (
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10.5px] font-semibold leading-tight">
              Intact Skin (0.0mm)
            </span>
          ) : (
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10.5px] font-semibold leading-tight">
              Superficial (&lt;4mm)
            </span>
          )}
        </div>
      </div>

      {/* Full-Height SVG Elevation Chart */}
      <div className="relative w-full flex-1 min-h-[225px] flex items-center select-none bg-gradient-to-b from-white/95 via-slate-50/90 to-slate-100/70 rounded-2xl overflow-hidden border border-[#12464e]/12 shadow-[inset_0_1px_3px_rgba(12,46,58,0.06)]">
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="w-full h-full"
          preserveAspectRatio="xMidYMid meet"
          onMouseLeave={() => setHoverPoint(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const mouseX = ((e.clientX - rect.left) / rect.width) * svgWidth
            let closest = null
            let minDist = Infinity
            safeProfile.forEach((p) => {
              const px = scaleX(p.x_mm)
              const d = Math.abs(px - mouseX)
              if (d < minDist) {
                minDist = d
                closest = p
              }
            })
            if (minDist < 36) setHoverPoint(closest)
            else setHoverPoint(null)
          }}
        >
          <defs>
            <linearGradient id="craterFillGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0d9488" stopOpacity="0.28" />
              <stop offset="50%" stopColor="#f59e0b" stopOpacity="0.44" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id="craterStrokeGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0d9488" />
              <stop offset="50%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#e11d48" />
            </linearGradient>
          </defs>

          {/* 1. Horizontal depth grid lines + Y-axis labels */}
          {depthTicks.map((d) => {
            const y = scaleY(d)
            return (
              <g key={`grid-${d}`}>
                <line
                  x1={padding.left}
                  y1={y}
                  x2={svgWidth - padding.right}
                  y2={y}
                  className="stroke-slate-300/90"
                  strokeWidth="1"
                  strokeDasharray={d === 0 ? 'none' : '3 3'}
                />
                <text
                  x={padding.left - 7}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="10.5"
                  fontWeight="700"
                  className="fill-slate-600 font-sans fluid-metric"
                >
                  {d === 0 ? '0mm' : `-${d}mm`}
                </text>
              </g>
            )
          })}

          {/* 2. Sub-Fascial Risk Zone (>= 4.0mm) */}
          {threshold4mmY <= plotBottomY && (
            <rect
              x={padding.left}
              y={threshold4mmY}
              width={plotW}
              height={Math.max(0, plotBottomY - threshold4mmY)}
              fill="#f43f5e"
              fillOpacity="0.06"
            />
          )}

          {/* 3. Healthy skin surface & 4.0mm threshold dashed lines */}
          <line
            x1={padding.left}
            y1={surfaceY}
            x2={svgWidth - padding.right}
            y2={surfaceY}
            stroke="#059669"
            strokeWidth="1.5"
            strokeDasharray="4 3"
          />
          {threshold4mmY <= plotBottomY && (
            <line
              x1={padding.left}
              y1={threshold4mmY}
              x2={svgWidth - padding.right}
              y2={threshold4mmY}
              stroke="#e11d48"
              strokeWidth="1.5"
              strokeDasharray="4 3"
              opacity="0.88"
            />
          )}

          {/* 4. Crater cavity fill & smooth cubic Bezier curve */}
          <path d={areaPath} fill="url(#craterFillGrad)" />
          <path
            d={linePath}
            fill="none"
            stroke="url(#craterStrokeGrad)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* 5. Reference pills painted AFTER curve on the open side away from crater */}
          <g pointerEvents="none">
            <rect
              x={surfacePillX}
              y={surfaceY - 22}
              width={surfacePillW}
              height="16"
              rx="8"
              fill="#ecfdf5"
              fillOpacity="0.96"
              stroke="#a7f3d0"
              strokeWidth="1"
            />
            <text
              x={surfacePillX + surfacePillW / 2}
              y={surfaceY - 10.5}
              textAnchor="middle"
              fontSize="9"
              fontWeight="700"
              className="fill-emerald-800 font-sans"
            >
              Skin Surface (0 mm)
            </text>
          </g>

          {threshold4mmY <= plotBottomY && (
            <g pointerEvents="none">
              <rect
                x={barrierPillX}
                y={threshold4mmY - 20}
                width={barrierPillW}
                height="16"
                rx="8"
                fill="#fff1f2"
                fillOpacity="0.96"
                stroke="#fecdd3"
                strokeWidth="1"
              />
              <text
                x={barrierPillX + barrierPillW / 2}
                y={threshold4mmY - 8.5}
                textAnchor="middle"
                fontSize="9"
                fontWeight="700"
                className="fill-rose-700 font-sans"
              >
                4.0 mm Fascial / Bone Barrier
              </text>
            </g>
          )}

          {/* 6. Peak Depression Marker + Inline Nadir Pill */}
          {deepest && (() => {
            const px = scaleX(deepest.x_mm)
            const py = scaleY(deepest.depth_mm)
            const showNadirPill = deepest.depth_mm > 0 && !hoverPoint
            const pillW = 66
            const pillH = 18
            const pillX = clamp(px - pillW / 2, padding.left + 4, svgWidth - padding.right - pillW - 4)
            const pillY = py + 11 + pillH > plotBottomY - 2 ? clamp(py - 26, surfaceY + 4, plotBottomY - pillH - 2) : py + 10
            const nadirVal = numericMaxDepth > 0 ? numericMaxDepth : deepest.depth_mm
            return (
              <g pointerEvents="none">
                <circle cx={px} cy={py} r="5" fill="#e11d48" stroke="#ffffff" strokeWidth="2" />
                <circle cx={px} cy={py} r="9" fill="none" stroke="#e11d48" strokeWidth="1.2" opacity="0.7">
                  <animate attributeName="r" values="5;11;5" dur="2s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.8;0.1;0.8" dur="2s" repeatCount="indefinite" />
                </circle>
                {showNadirPill && (
                  <>
                    <rect x={pillX} y={pillY} width={pillW} height={pillH} rx="9" fill="#12464e" />
                    <text
                      x={pillX + pillW / 2}
                      y={pillY + 12}
                      textAnchor="middle"
                      fontSize="9.5"
                      fontWeight="700"
                      fill="#aceba7"
                      className="font-sans fluid-metric"
                    >
                      -{nadirVal.toFixed(2)} mm
                    </text>
                  </>
                )}
              </g>
            )
          })()}

          {/* 7. Hover Crosshair Marker */}
          {hoverPoint && (() => {
            const hx = scaleX(hoverPoint.x_mm)
            const hy = scaleY(hoverPoint.depth_mm)
            const tipY = hy < 56 ? hy + 12 : hy - 32
            const tipX = clamp(hx - 58, padding.left, svgWidth - padding.right - 116)
            return (
              <g pointerEvents="none">
                <line
                  x1={hx}
                  y1={padding.top}
                  x2={hx}
                  y2={plotBottomY}
                  stroke="#0284c7"
                  strokeWidth="1.2"
                  strokeDasharray="2 2"
                />
                <circle cx={hx} cy={hy} r="5.5" fill="#0284c7" stroke="#ffffff" strokeWidth="2" />
                <rect
                  x={tipX}
                  y={tipY}
                  width="116"
                  height="24"
                  rx="8"
                  fill="#0f172a"
                  stroke="#38bdf8"
                  strokeWidth="1.2"
                  opacity="0.96"
                />
                <text
                  x={tipX + 58}
                  y={tipY + 15.5}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="700"
                  fill="#ffffff"
                  className="font-sans fluid-metric"
                >
                  {hoverPoint.x_mm}mm : -{hoverPoint.depth_mm}mm
                </text>
              </g>
            )
          })()}

          {/* 8. Bottom axis rule & X-axis distance ticks */}
          <line
            x1={padding.left}
            y1={plotBottomY}
            x2={svgWidth - padding.right}
            y2={plotBottomY}
            stroke="#cbd5e1"
            strokeWidth="1"
          />
          {[minX, (minX + maxX) / 2, maxX].map((val, idx) => (
            <g key={`x-label-${idx}`}>
              <line
                x1={scaleX(val)}
                y1={plotBottomY}
                x2={scaleX(val)}
                y2={plotBottomY + 4}
                stroke="#94a3b8"
                strokeWidth="1"
              />
              <text
                x={scaleX(val)}
                y={svgHeight - 9}
                textAnchor={idx === 0 ? 'start' : idx === 2 ? 'end' : 'middle'}
                fontSize="10.5"
                fontWeight="700"
                className="fill-slate-600 font-sans fluid-metric"
              >
                {val.toFixed(0)}mm
              </text>
            </g>
          ))}
        </svg>
      </div>

      {/* Compact Depth-Strata Legend */}
      <div className="shrink-0 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] font-medium text-slate-500">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-teal-500" /> &lt;2mm Superficial
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-amber-400" /> 2–4mm Subcutaneous
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-rose-500" /> ≥4mm Fascia / Bone
        </span>
      </div>

      {/* Baseline-Aligned Footer Metrics Summary */}
      <div className="shrink-0 grid grid-cols-3 gap-2">
        <div className="p-2.5 rounded-2xl bg-slate-50/90 border border-[#12464e]/10 flex flex-col items-center justify-between gap-1 text-center">
          <span className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide whitespace-nowrap">
            Max Depth
          </span>
          <span className="text-[15px] font-extrabold tracking-tight font-sans text-[#f43f5e] fluid-metric whitespace-nowrap">
            {numericMaxDepth.toFixed(2)} mm
          </span>
        </div>
        <div className="p-2.5 rounded-2xl bg-slate-50/90 border border-[#12464e]/10 flex flex-col items-center justify-between gap-1 text-center">
          <span className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide whitespace-nowrap">
            Transect
          </span>
          <span className="text-[15px] font-extrabold tracking-tight font-sans text-teal-700 fluid-metric whitespace-nowrap">
            {numericMaxDepth === 0 ? '0.0' : maxX.toFixed(1)} mm
          </span>
        </div>
        <div className="p-2.5 rounded-2xl bg-slate-50/90 border border-[#12464e]/10 flex flex-col items-center justify-between gap-1 text-center">
          <span className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide whitespace-nowrap">
            Excavation
          </span>
          <span className="text-[15px] font-extrabold tracking-tight font-sans text-amber-600 fluid-metric whitespace-nowrap">
            {numericMaxDepth === 0 ? '0.0%' : `${((numericMaxDepth / (maxX || 1)) * 100).toFixed(1)}%`}
          </span>
        </div>
      </div>
    </div>
  )
}
