import React, { useMemo } from 'react'
import { Line } from 'react-chartjs-2'
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler } from 'chart.js'
import annotationPlugin from 'chartjs-plugin-annotation'
import { MetricBadge } from './fluid'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler, annotationPlugin)

export default function HealingTracker({ currentArea = 0, healingEstimateText = '3 - 4 Weeks', status = 'Pending', queuedWithoutEdgeAi = false }) {
  const safeArea = Number(currentArea) || 0

  const maxWeeks = useMemo(() => {
    const matches = String(healingEstimateText).match(/\d+/g)
    if (matches && matches.length > 0) {
      return Math.max(...matches.map(Number))
    }
    return 5
  }, [healingEstimateText])

  const dynamicLabels = useMemo(() => {
    const labels = []
    const step = maxWeeks > 10 ? 2 : 1
    for (let i = 0; i <= maxWeeks; i += step) {
      labels.push(i.toFixed(1))
    }
    if (labels[labels.length - 1] !== maxWeeks.toFixed(1)) {
      labels.push(maxWeeks.toFixed(1))
    }
    return labels
  }, [maxWeeks])

  const healingData = useMemo(() => {
    const goodCurve = [safeArea]
    const decayRate = Math.pow(0.2 / Math.max(safeArea, 0.2), 1 / maxWeeks)
    for (let i = 1; i < dynamicLabels.length; i++) {
      const weekNum = parseFloat(dynamicLabels[i])
      goodCurve.push(parseFloat((safeArea * Math.pow(decayRate, weekNum)).toFixed(1)))
    }
    return goodCurve
  }, [safeArea, maxWeeks, dynamicLabels])

  const activeColor = '#12464e'
  const currentAreaText = `${safeArea.toFixed(1)} cm²`
  const clinicalConcernLimit = Math.max(5, parseFloat((safeArea * 1.5).toFixed(1)))
  const yAxisMax = Math.max(20, safeArea * 2)

  const data = {
    labels: dynamicLabels,
    datasets: [{
      label: 'Illustrative Guided Recovery Area',
      data: healingData.length > 0 ? healingData : [0],
      borderColor: activeColor,
      borderWidth: 3,
      backgroundColor: (context) => {
        const chart = context.chart
        const { ctx, chartArea } = chart
        if (!chartArea) return null
        const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom)
        gradient.addColorStop(0, 'rgba(172, 235, 167, 0.48)')
        gradient.addColorStop(0.55, 'rgba(18, 70, 78, 0.14)')
        gradient.addColorStop(1, 'rgba(18, 70, 78, 0.0)')
        return gradient
      },
      fill: true,
      tension: 0.28,
      pointBackgroundColor: '#aceba7',
      pointBorderColor: '#12464e',
      pointBorderWidth: 2.5,
      pointRadius: 5,
      pointHoverRadius: 7,
    }]
  }

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0f3d44',
        titleColor: '#aceba7',
        bodyColor: '#ffffff',
        bodyFont: { size: 13, family: 'Plus Jakarta Sans', weight: '600' },
        titleFont: { size: 11, family: 'JetBrains Mono', weight: '700' },
        padding: 12,
        cornerRadius: 12,
        displayColors: false,
        borderColor: 'rgba(172, 235, 167, 0.3)',
        borderWidth: 1,
        callbacks: {
          title: (items) => `Week ${items[0].label} (Illustrative)`,
          label: (item) => `Expected Area: ${item.parsed.y} cm²`
        }
      },
      annotation: {
        annotations: {
          line1: {
            type: 'line',
            yMin: clinicalConcernLimit,
            yMax: clinicalConcernLimit,
            borderColor: '#be123c',
            borderWidth: 1.5,
            borderDash: [5, 5],
            label: {
              display: true,
              content: `Escalation Threshold (${clinicalConcernLimit} cm²)`,
              position: 'end',
              backgroundColor: '#fff1f2',
              color: '#be123c',
              borderRadius: 6,
              padding: 4,
              font: { size: 11, family: 'JetBrains Mono', weight: 'bold' },
              yAdjust: -14
            }
          }
        }
      }
    },
    scales: {
      x: {
        grid: { display: false, drawBorder: false },
        ticks: { color: '#64748b', font: { family: 'JetBrains Mono', size: 11 } },
        title: { display: true, text: 'Time (Weeks) →', color: '#475569', align: 'end', font: { family: 'Plus Jakarta Sans', size: 11, weight: 'bold' } }
      },
      y: {
        min: 0,
        suggestedMax: yAxisMax,
        grid: { color: 'rgba(18, 70, 78, 0.06)', drawBorder: false },
        ticks: { color: '#64748b', stepSize: Math.max(5, Math.floor(safeArea / 2)), font: { family: 'JetBrains Mono', size: 11 } },
        title: { display: true, text: 'Surface Area (cm²) ↑', color: '#475569', align: 'end', font: { family: 'Plus Jakarta Sans', size: 11, weight: 'bold' } }
      }
    }
  }

  if (queuedWithoutEdgeAi) {
    return (
      <div className="spotlight-card bg-gradient-to-br from-amber-50/90 via-white to-[#f4faf9] rounded-[24px] p-6 border border-amber-300/70 shadow-[0_12px_30px_-16px_rgba(12,46,58,0.12)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative z-10">
          <MetricBadge tone="moderate" dot pulse className="mb-2">
            Photo Queued Offline
          </MetricBadge>
          <h2 className="text-lg font-extrabold text-[#0f3d44]">Pending Cloud AI Analysis</h2>
          <p className="text-xs text-slate-600 mt-1">
            Wound area and recovery guidance will be computed automatically as soon as internet reconnects and your scan uploads.
          </p>
        </div>
        <div className="text-left sm:text-right shrink-0 relative z-10">
          <p className="text-[11px] text-slate-500 font-bold uppercase tracking-widest">Measured Area</p>
          <p className="text-xl font-extrabold text-amber-700 fluid-metric">Pending AI</p>
        </div>
      </div>
    )
  }

  if (safeArea <= 0) {
    return (
      <div className="spotlight-card bg-gradient-to-br from-[#edf7f6]/90 via-white to-emerald-50/60 rounded-[24px] p-6 border border-[#12464e]/12 shadow-[0_12px_30px_-16px_rgba(12,46,58,0.12)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative z-10">
          <MetricBadge tone="low" dot className="mb-2">
            No Open Ulcer Area Measured
          </MetricBadge>
          <h2 className="text-lg font-extrabold text-[#0f3d44]">Longitudinal Healing Curve Not Applicable</h2>
          <p className="text-xs text-slate-600 mt-1">
            No active ulcerative surface area (0.0 cm²) was segmented on this scan. Continue preventive foot checks and physician follow-ups.
          </p>
        </div>
        <div className="text-left sm:text-right shrink-0 relative z-10">
          <p className="text-[11px] text-slate-500 font-bold uppercase tracking-widest">Measured Area</p>
          <p className="text-xl font-extrabold text-emerald-700 fluid-metric">0.0 cm²</p>
        </div>
      </div>
    )
  }

  return (
    <div className="spotlight-card bg-gradient-to-br from-white via-[#f8fcfb] to-[#edf7f6]/80 rounded-[24px] p-6 sm:p-8 border border-[#12464e]/12 shadow-[0_18px_42px_-18px_rgba(12,46,58,0.16)]">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-7 relative z-10">
        <div>
          <h2 className="text-xl sm:text-[22px] font-extrabold tracking-tight text-[#0f3d44]">Illustrative Guided Recovery Reference</h2>
          <p className="text-xs text-slate-600 mt-1">
            Educational benchmark curve with consistent clinical care and offloading — <strong className="text-amber-700">not measured longitudinal scan history</strong>.
          </p>
        </div>
        <MetricBadge tone="moderate" dot>
          Educational Model Only
        </MetricBadge>
      </div>

      <div className="relative w-full h-[300px] sm:h-[320px] z-10">
        <Line data={data} options={options} />
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between mt-8 pt-5 border-t border-[#12464e]/10 gap-6 relative z-10">
        <p className="text-xs text-slate-600 max-w-md leading-relaxed">
          Actual wound recovery depends on blood sugar control, vascular circulation, pressure offloading, and clinician-supervised follow-ups.
        </p>

        <div className="flex items-center gap-8 sm:gap-10">
          <div className="text-center">
            <p className="text-[11px] text-slate-500 font-bold uppercase tracking-widest mb-1">Current Status</p>
            <p className="text-base font-extrabold text-[#0f3d44]">{status}</p>
          </div>
          <div className="w-px h-10 bg-[#12464e]/15" />
          <div className="text-center">
            <p className="text-[11px] text-slate-500 font-bold uppercase tracking-widest mb-1">Current Area</p>
            <p className="text-base font-extrabold text-[#12464e] fluid-metric">{currentAreaText}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
