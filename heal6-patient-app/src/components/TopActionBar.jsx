import React from 'react'
import { Printer, ArrowClockwise, Camera, ShieldCheck, Lightning, CloudCheck, CloudArrowUp } from '@phosphor-icons/react'
import { GlassNav, MetricBadge } from './fluid'

export default function TopActionBar({
  onOpenReverify,
  onNewScan,
  onRefreshStatus,
  isRefreshing = false,
  isOfflineEdge,
  pendingSyncCount = 0,
  onSyncNow,
  onExportFhir,
  pdfUrl,
  onDownloadPdf,
  webAccountUser = null,
  onOpenMyReports,
  onOpenRecover,
  onSignOut,
}) {
  const handlePdfClick = () => {
    if (onDownloadPdf) {
      onDownloadPdf()
      return
    }
    if (isOfflineEdge) {
      window.print()
      return
    }
    // Only open a signed PDF URL containing ?token= (never an unsigned URL that returns HTTP 401)
    if (pdfUrl && pdfUrl.includes('token=')) {
      window.open(pdfUrl, '_blank', 'noopener,noreferrer')
    } else {
      window.print()
    }
  }

  return (
    <GlassNav
      as="header"
      position="header"
      className="sticky top-3 z-50 mx-3 md:mx-6 mt-3 max-w-[1160px] xl:mx-auto rounded-[24px] px-4 md:px-5 py-2.5 flex flex-wrap justify-between items-center gap-3 no-print transition-all duration-300"
    >
      {/* Brand & Sync Telemetry */}
      <div className="flex items-center gap-2.5 md:gap-3 flex-wrap min-w-0">
        <button
          type="button"
          onClick={onNewScan}
          className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/90 hover:bg-white border border-slate-200/90 hover:border-[#12464e]/35 text-[#0f3d44] font-bold text-xs tracking-wide shadow-2xs fluid-pressable hover:-translate-y-[1px] cursor-pointer group"
          title="Return to Camera Intake"
        >
          <Camera weight="bold" className="text-sm text-[#12464e] group-hover:scale-110 transition-transform" />
          <span>Intake Portal</span>
        </button>

        <span className="hidden sm:inline text-slate-300">/</span>

        <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-slate-600">
          <ShieldCheck weight="fill" className="text-[#12464e] text-sm" />
          <span>IWGDF 2023 SINBAD</span>
        </span>

        {/* Dynamic Edge vs Cloud Sync Status Badge */}
        {isOfflineEdge ? (
          <div className="flex items-center gap-2">
            <MetricBadge tone="moderate" dot pulse>
              <Lightning weight="fill" className="text-xs" />
              <span>Edge (Offline)</span>
            </MetricBadge>
            {pendingSyncCount > 0 && (
              <button
                type="button"
                onClick={onSyncNow}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#12464e] hover:bg-[#0e373e] text-white text-[11px] font-mono font-bold fluid-pressable cursor-pointer"
                title="Click to sync offline reports to cloud database"
              >
                <CloudArrowUp weight="bold" className="text-xs text-[#aceba7]" />
                <span>Sync {pendingSyncCount}</span>
              </button>
            )}
          </div>
        ) : (
          <MetricBadge tone="low" dot pulse className="hidden lg:inline-flex">
            <CloudCheck weight="fill" className="text-xs" />
            <span>Cloud Connected</span>
          </MetricBadge>
        )}
      </div>

      {/* Action Controls */}
      <div className="flex items-center gap-2 flex-wrap justify-end">
        {webAccountUser && onOpenMyReports && (
          <button
            type="button"
            onClick={onOpenMyReports}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-white text-slate-700 hover:text-[#12464e] text-xs font-bold shadow-2xs fluid-pressable hover:-translate-y-[1px] cursor-pointer border border-slate-200/90 hover:border-[#12464e]/35"
          >
            <span>My Reports</span>
          </button>
        )}
        {!webAccountUser && onOpenRecover && !isOfflineEdge && (
          <button
            type="button"
            onClick={onOpenRecover}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-white text-slate-700 hover:text-[#12464e] text-xs font-bold shadow-2xs fluid-pressable hover:-translate-y-[1px] cursor-pointer border border-slate-200/90 hover:border-[#12464e]/35"
          >
            <span>Sign In / Recover</span>
          </button>
        )}
        {webAccountUser && onSignOut && (
          <button
            type="button"
            onClick={onSignOut}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-rose-50/90 hover:bg-rose-100 text-rose-700 text-xs font-bold fluid-pressable cursor-pointer border border-rose-200/90"
          >
            <span>Sign Out</span>
          </button>
        )}
        {onRefreshStatus && !isOfflineEdge && (
          <button
            type="button"
            disabled={isRefreshing}
            onClick={onRefreshStatus}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-white text-slate-700 hover:text-[#12464e] text-xs font-bold shadow-2xs fluid-pressable hover:-translate-y-[1px] cursor-pointer border border-slate-200/90 hover:border-[#12464e]/35 disabled:opacity-50"
            title="Check for latest physician review, prescriptions, and appointments"
          >
            <ArrowClockwise weight="bold" className={`text-sm text-[#12464e] ${isRefreshing ? 'animate-spin' : ''}`} />
            <span className="hidden lg:inline">{isRefreshing ? 'Checking...' : 'Refresh'}</span>
          </button>
        )}

        {onExportFhir && (
          <button
            type="button"
            onClick={onExportFhir}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#edf7f6] hover:bg-[#dcefed] text-[#12464e] text-xs font-bold fluid-pressable hover:-translate-y-[1px] cursor-pointer border border-[#12464e]/18"
            title="Download Standards-Compliant HL7 FHIR R4 Bundle"
          >
            <span className="hidden md:inline">HL7 / FHIR R4</span>
            <span className="md:hidden">FHIR</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenReverify}
          disabled={Boolean(isOfflineEdge)}
          title={isOfflineEdge ? 'Re-verification requests require internet connection after cloud sync.' : 'Request clinician re-verification'}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-white text-slate-700 hover:text-[#12464e] text-xs font-bold shadow-2xs fluid-pressable hover:-translate-y-[1px] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer border border-slate-200/90 hover:border-[#12464e]/35"
        >
          <ArrowClockwise weight="bold" className="text-sm text-amber-600" />
          <span className="hidden md:inline">Re-Verification</span>
          <span className="md:hidden">Update</span>
        </button>

        <button
          type="button"
          onClick={handlePdfClick}
          className="flex items-center gap-2 bg-[#12464e] hover:bg-[#0e373e] text-white px-4 py-1.5 md:py-2 rounded-full text-xs font-bold shadow-[0_8px_20px_-6px_rgba(18,70,78,0.5),inset_0_1px_0_rgba(255,255,255,0.2)] fluid-pressable hover:-translate-y-[1px] cursor-pointer"
        >
          <Printer weight="bold" className="text-sm text-[#aceba7]" />
          <span className="hidden sm:inline">Download Official PDF</span>
          <span className="sm:hidden">PDF</span>
        </button>
      </div>
    </GlassNav>
  )
}
