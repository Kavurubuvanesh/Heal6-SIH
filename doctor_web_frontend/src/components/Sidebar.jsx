import { motion } from 'framer-motion'
import {
  Stethoscope,
  Users,
  BarChart3,
  Layers,
  Activity,
  LogOut,
  ShieldAlert,
  Radio,
  X
} from 'lucide-react'
import Heal6Logo from './Heal6Logo'
import { GlassCard, GlassNav } from './fluid'
import { FLUID_SPRING, FLUID_TAP } from '../theme/fluidTokens'

export default function Sidebar({
  activeTab = 'queue',
  setActiveTab,
  cases = [],
  loggedInDoctor = null,
  onExitToLanding,
  onOpenStaffModal,
  mobileOpen = false,
  onCloseMobile
}) {
  const criticalCount = cases.filter((c) => (c.calculatedSinbad || 0) >= 4).length
  const moderateCount = cases.filter((c) => {
    const score = Number(c.calculatedSinbad || 0)
    return score >= 2 && score <= 3
  }).length

  const actionNeededCount = cases.filter((c) => !c.verifiedByDoctor || Boolean(c.reverificationRequested)).length

  const navItems = [
    {
      id: 'queue',
      label: 'Live Triage Desk',
      subtitle: 'Shift actions & visits',
      icon: Users,
      badge: actionNeededCount > 0 ? `${actionNeededCount}` : `${cases.length}`
    },
    {
      id: 'command_center',
      label: 'Patient Command Center',
      subtitle: '3D metrology & directives',
      icon: Activity,
      badge: null
    },
    {
      id: 'assessment',
      label: 'Intake Assessment',
      subtitle: 'New AI wound scan',
      icon: Stethoscope,
      badge: 'AI'
    },
    {
      id: 'registry',
      label: 'Wound Registry',
      subtitle: 'Multi-visit case archive',
      icon: Layers,
      badge: null
    },
    {
      id: 'analytics',
      label: 'Population Analytics',
      subtitle: 'Epidemiology & quality',
      icon: BarChart3,
      badge: null
    }
  ]

  const initials =
    loggedInDoctor?.name
      ?.replace(/^Dr\.?\s*/i, '')
      .split(/\s+/)
      .filter(Boolean)
      .map((n) => n[0])
      .join('')
      .substring(0, 2)
      .toUpperCase() || 'MD'

  const specialtyLabel = loggedInDoctor?.department || 'Clinical Wound Care'

  return (
    <>
      {mobileOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed -inset-3 bg-slate-950/50 backdrop-blur-xs z-40 md:hidden"
        />
      )}
      <GlassNav
        as="aside"
        position="sidebar"
        className={`fixed md:sticky top-0 md:top-3 left-0 md:ml-3 md:my-3 z-50 md:z-30 w-[280px] lg:w-[296px] max-w-[85vw] flex flex-col h-[100dvh] md:h-[calc(100dvh-24px)] md:rounded-[28px] overflow-hidden shrink-0 select-none transition-transform duration-300 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
      {/* 1. Top Brand Header with Official Heal6 Logo */}
      <div className="relative py-5 px-5 flex flex-col items-center justify-center border-b border-[#12464e]/8 dark:border-[#223229] overflow-hidden group">
        {onCloseMobile && (
          <button
            onClick={onCloseMobile}
            className="md:hidden absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer z-10"
            aria-label="Close Navigation"
          >
            <X className="w-4 h-4" />
          </button>
        )}
        <div className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 w-48 h-24 rounded-full bg-[#aceba7]/20 dark:bg-[#aceba7]/10 blur-2xl" />
        <button
          onClick={() => {
            setActiveTab('queue')
            if (onCloseMobile) onCloseMobile()
          }}
          className="relative cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#aceba7] rounded-xl w-full flex items-center justify-center"
          title="Return to Master Triage Queue"
        >
          <Heal6Logo
            size="sidebar"
            className="w-full max-w-[248px] transform transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </button>
      </div>

      {/* 2. Clinical Navigation */}
      <div className="flex-1 flex flex-col px-4 pt-3.5 pb-3 overflow-y-auto">
        <div className="flex items-center justify-center gap-2.5 pb-3">
          <div className="h-[1px] flex-1 bg-gradient-to-r from-transparent to-[#12464e]/15 dark:to-[#aceba7]/20" />
          <span className="font-serif-luxury text-[10px] font-semibold uppercase tracking-[0.22em] text-[#12464e]/60 dark:text-[#aceba7]/70 text-center">
            Clinical Navigation
          </span>
          <div className="h-[1px] flex-1 bg-gradient-to-l from-transparent to-[#12464e]/15 dark:to-[#aceba7]/20" />
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon
            const isActive = activeTab === item.id

            return (
              <motion.button
                key={item.id}
                type="button"
                whileTap={FLUID_TAP}
                onClick={() => {
                  setActiveTab(item.id)
                  if (onCloseMobile) onCloseMobile()
                }}
                className={`relative w-full flex items-center justify-between px-3 py-2.5 rounded-2xl border transition-colors cursor-pointer group ${isActive
                    ? 'text-white border-transparent'
                    : 'text-slate-700 border-transparent hover:bg-white/65 hover:border-white/75 hover:shadow-[0_6px_16px_-8px_rgba(12,46,58,0.14)]'
                  }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="sidebar-active-pill"
                    transition={FLUID_SPRING}
                    className="absolute inset-0 rounded-2xl bg-gradient-to-r from-[#0f3d44] via-[#15525c] to-[#12464e] shadow-[0_12px_28px_-10px_rgba(18,70,78,0.50),inset_0_1px_0_rgba(255,255,255,0.20)] ring-1 ring-[#aceba7]/35"
                    aria-hidden="true"
                  />
                )}
                {/* Luminous left rail indicator */}
                {isActive && (
                  <motion.span
                    layoutId="sidebar-active-rail"
                    transition={FLUID_SPRING}
                    className="absolute left-1.5 top-1/2 -translate-y-1/2 w-1 h-7 rounded-full bg-[#aceba7] shadow-[0_0_10px_#aceba7] z-10"
                    aria-hidden="true"
                  />
                )}

                <div className="relative z-10 flex items-center gap-3 min-w-0 pl-1">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 ${isActive
                        ? 'bg-[#aceba7] text-[#0f3d44] shadow-[0_2px_10px_rgba(172,235,167,0.35)]'
                        : 'bg-[#12464e]/[0.06] text-[#12464e]/80 group-hover:bg-[#aceba7]/25 group-hover:text-[#12464e]'
                      }`}
                  >
                    <Icon className="w-[18px] h-[18px]" strokeWidth={isActive ? 2.25 : 2} />
                  </div>
                  <div className="flex flex-col text-left min-w-0">
                    <span
                      className={`text-[13.5px] font-bold tracking-tight truncate leading-snug ${isActive
                          ? 'text-white'
                          : 'text-slate-800 group-hover:text-[#12464e]'
                        }`}
                    >
                      {item.label}
                    </span>
                    <span
                      className={`text-[11px] font-medium truncate leading-tight mt-0.5 ${isActive
                          ? 'text-[#aceba7]/85'
                          : 'text-slate-500'
                        }`}
                    >
                      {item.subtitle}
                    </span>
                  </div>
                </div>

                {item.badge && (
                  <span
                    className={`relative z-10 fluid-metric text-[10.5px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full shrink-0 ml-2 ${isActive
                        ? 'bg-[#aceba7]/20 text-[#aceba7] border border-[#aceba7]/40'
                        : 'bg-[#12464e]/8 text-[#12464e] border border-[#12464e]/12'
                      }`}
                  >
                    {item.badge}
                  </span>
                )}
              </motion.button>
            )
          })}
        </nav>

        {/* 3. Live Clinical Ward Pulse Card */}
        <div className="mt-auto pt-5">
          <GlassCard variant="glass" className="p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-[#12464e]">
                <Radio className="w-3 h-3 text-emerald-500 animate-pulse" />
                Live Triage Pulse
              </span>
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-[#12464e] bg-[#aceba7]/30 border border-[#12464e]/10 px-2.5 py-0.5 rounded-full shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                PyTorch AI
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-2xl px-3 py-2.5 bg-white/80 border border-white/95 shadow-[0_4px_12px_-6px_rgba(12,46,58,0.12),inset_0_1px_0_rgba(255,255,255,0.95)]">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10.5px] font-bold text-slate-600">Critical</span>
                  <span className="w-5 h-5 rounded-lg bg-rose-500/12 text-rose-600 flex items-center justify-center shrink-0">
                    <ShieldAlert className="w-3 h-3" />
                  </span>
                </div>
                <div className="fluid-metric text-xl font-black text-rose-700 leading-tight mt-1">
                  {criticalCount}
                </div>
              </div>

              <div className="rounded-2xl px-3 py-2.5 bg-white/80 border border-white/95 shadow-[0_4px_12px_-6px_rgba(12,46,58,0.12),inset_0_1px_0_rgba(255,255,255,0.95)]">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10.5px] font-bold text-slate-600">Moderate</span>
                  <span className="w-5 h-5 rounded-lg bg-amber-500/15 text-amber-600 flex items-center justify-center shrink-0">
                    <Activity className="w-3 h-3" />
                  </span>
                </div>
                <div className="fluid-metric text-xl font-black text-amber-700 leading-tight mt-1">
                  {moderateCount}
                </div>
              </div>
            </div>
          </GlassCard>
        </div>
      </div>

      {/* 4. Attending Physician Profile Footer */}
      <div className="p-4 border-t border-white/60 bg-white/30 backdrop-blur-md space-y-2">
        {(loggedInDoctor?.clinic_role || loggedInDoctor?.clinicRole) === 'clinic_admin' && onOpenStaffModal && (
          <button
            type="button"
            onClick={() => {
              onOpenStaffModal()
              if (onCloseMobile) onCloseMobile()
            }}
            className="w-full flex items-center justify-between px-3 py-2 rounded-full bg-white/60 hover:bg-white/85 text-[#12464e] text-xs font-bold border border-white/80 backdrop-blur-md transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Users className="w-3.5 h-3.5" />
              <span>Clinic Staff &amp; RBAC</span>
            </span>
            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-full bg-[#12464e] text-[#aceba7]">Admin</span>
          </button>
        )}
        <div className="flex items-center justify-between p-2.5 rounded-2xl bg-white/75 backdrop-blur-md border border-white/85 shadow-[0_8px_22px_-10px_rgba(12,46,58,0.14),inset_0_1px_0_rgba(255,255,255,0.95)]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#0f3d44] via-[#17555f] to-[#346448] text-[#aceba7] flex items-center justify-center font-bold text-sm shadow-sm ring-1 ring-[#aceba7]/35">
                {initials}
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-emerald-400 border-2 border-white dark:border-[#15221b] rounded-full shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-[13.5px] font-bold text-slate-900 dark:text-slate-100 font-serif-luxury truncate">
                {loggedInDoctor?.name || 'Attending Physician'}
              </span>
              <span
                className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate"
                title={specialtyLabel}
              >
                {specialtyLabel}
              </span>
            </div>
          </div>

          <button
            onClick={onExitToLanding}
            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-xl transition-all cursor-pointer shrink-0"
            title="Exit to Public Homepage / Sign Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </GlassNav>
    </>
  )
}
