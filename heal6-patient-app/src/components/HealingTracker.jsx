import React, { useMemo } from 'react'
import { Line } from 'react-chartjs-2'
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler } from 'chart.js'
import annotationPlugin from 'chartjs-plugin-annotation'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler, annotationPlugin)

export default function HealingTracker({ currentArea = 0, healingEstimateText = "3 - 4 Weeks", status = "Pending" }) {
  const safeArea = Number(currentArea) || 0

  // Extract estimated upper week count from text (e.g. "8 - 12 Weeks" -> 12)
  const maxWeeks = useMemo(() => {
    const matches = String(healingEstimateText).match(/\d+/g)
    if (matches && matches.length > 0) {
      return Math.max(...matches.map(Number))
    }
    return 5
  }, [healingEstimateText])

  // X-axis week markers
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

  // Pure derived illustrative healing curve (no setState inside useEffect)
  const healingData = useMemo(() => {
    const goodCurve = [safeArea]
    const decayRate = Math.pow(0.2 / Math.max(safeArea, 0.2), 1 / maxWeeks)
    for (let i = 1; i < dynamicLabels.length; i++) {
      const weekNum = parseFloat(dynamicLabels[i])
      goodCurve.push(parseFloat((safeArea * Math.pow(decayRate, weekNum)).toFixed(1)))
    }
    return goodCurve
  }, [safeArea, maxWeeks, dynamicLabels])

  const activeColor = '#14b8a6'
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
        const gradient = ctx.createLinearGradient(0, 0, 0, 300)
        gradient.addColorStop(0, 'rgba(20, 184, 166, 0.35)')
        gradient.addColorStop(1, 'rgba(20, 184, 166, 0.0)')
        return gradient
      },
      fill: true,
      tension: 0.25,
      pointBackgroundColor: activeColor,
      pointBorderColor: '#111315',
      pointBorderWidth: 2,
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
        backgroundColor: '#161b22',
        titleColor: '#9ca3af',
        bodyColor: '#ffffff',
        bodyFont: { size: 14, family: 'Inter' },
        titleFont: { size: 12, family: 'Inter' },
        padding: 12,
        displayColors: false,
        borderColor: '#2a2d32',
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
            borderColor: '#fca5a5',
            borderWidth: 1.5,
            borderDash: [5, 5],
            label: {
              display: true,
              content: `Escalation Threshold (${clinicalConcernLimit} cm²)`,
              position: 'end',
              backgroundColor: 'transparent',
              color: '#fca5a5',
              font: { size: 12, family: 'Inter' },
              yAdjust: -15
            }
          }
        }
      }
    },
    scales: {
      x: {
        grid: { display: false, drawBorder: false },
        ticks: { color: '#64748b', font: { family: 'Inter', size: 11 } },
        title: { display: true, text: 'Time (Weeks) ➔', color: '#64748b', align: 'end', font: { size: 11 } }
      },
      y: {
        min: 0,
        suggestedMax: yAxisMax,
        grid: { display: false, drawBorder: false },
        ticks: { color: '#64748b', stepSize: Math.max(5, Math.floor(safeArea / 2)), font: { family: 'Inter', size: 11 } },
        title: { display: true, text: 'Surface Area (cm²) ↑', color: '#64748b', align: 'end', font: { size: 11 } }
      }
    }
  }

  if (safeArea <= 0) {
    return (
      <div className="bg-[#111315] rounded-2xl p-6 text-white border border-[#2a2d32] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 rounded-full mb-2">
            No Open Ulcer Area Measured
          </span>
          <h2 className="text-lg font-semibold text-white">Longitudinal Healing Curve Not Applicable</h2>
          <p className="text-xs text-slate-300 mt-1">
            No active ulcerative surface area (0.0 cm²) was segmented on this scan. Continue preventive foot checks and physician follow-ups.
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[11px] text-slate-300 font-semibold uppercase tracking-widest">Measured Area</p>
          <p className="text-xl font-bold text-emerald-400">0.0 cm²</p>
        </div>
      </div>
    )
  }

  return (
    <div className="bg-[#111315] rounded-2xl p-8 text-white shadow-[0_10px_30px_rgba(0,0,0,0.2)] border border-[#2a2d32]">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-8">
        <div>
          <h2 className="text-[22px] font-normal tracking-wide text-white">Illustrative Guided Recovery Reference</h2>
          <p className="text-xs text-slate-300 mt-1">
            Educational benchmark curve with consistent clinical care and offloading — <strong className="text-amber-300">not measured longitudinal scan history</strong>.
          </p>
        </div>
        <span className="text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
          Educational Model Only
        </span>
      </div>

      <div className="relative w-full h-[320px]">
        <Line data={data} options={options} />
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between mt-10 pt-6 border-t border-[#2a2d32] gap-6">
        <p className="text-xs text-slate-300 max-w-md leading-relaxed">
          Actual wound recovery depends on blood sugar control, vascular circulation, pressure offloading, and clinician-supervised follow-ups.
        </p>

        <div className="flex items-center gap-10">
          <div className="text-center">
            <p className="text-[11px] text-slate-300 font-semibold uppercase tracking-widest mb-1.5">Current Status</p>
            <p className="text-[17px] font-bold text-white">{status}</p>
          </div>
          <div className="w-px h-10 bg-[#2a2d32]"></div>
          <div className="text-center">
            <p className="text-[11px] text-slate-300 font-semibold uppercase tracking-widest mb-1.5">Current Area</p>
            <p className="text-[17px] font-bold text-teal-400">{currentAreaText}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
