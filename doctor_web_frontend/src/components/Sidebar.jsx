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

export default function Sidebar({
  activeTab = 'queue',
  setActiveTab,
  cases = [],
  loggedInDoctor = null,
  onExitToLanding,
  mobileOpen = false,
  onCloseMobile
}) {
  const criticalCount = cases.filter((c) => (c.calculatedSinbad || 0) >= 4).length
  const moderateCount = cases.filter((c) => {
    const score = Number(c.calculatedSinbad || 0)
    return score >= 2 && score <= 3
  }).length

  const navItems = [
    {
      id: 'queue',
      label: 'Master Triage Queue',
      subtitle: 'Live priority roster',
      icon: Users,
      badge: cases.length > 0 ? `${cases.length}` : '0'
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
      subtitle: 'Longitudinal archive',
      icon: Layers,
      badge: null
    },
    {
      id: 'analytics',
      label: 'SINBAD Analytics',
      subtitle: 'Cohort risk outcomes',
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
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-40 md:hidden"
        />
      )}
      <aside
        className={`fixed md:sticky top-0 left-0 z-50 md:z-30 w-[280px] lg:w-[296px] max-w-[85vw] bg-gradient-to-b from-white via-[#fbfdfc] to-[#f4f8f6] dark:from-[#0d1310] dark:via-[#0e1511] dark:to-[#0a100d] backdrop-blur-2xl border-r border-[#12464e]/10 dark:border-[#223229] flex flex-col h-screen shrink-0 select-none transition-transform duration-300 shadow-[4px_0_24px_-12px_rgba(18,70,78,0.08)] ${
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
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id)
                  if (onCloseMobile) onCloseMobile()
                }}
                className={`relative w-full flex items-center justify-between px-3 py-2.5 rounded-2xl transition-all duration-200 cursor-pointer group ${isActive
                    ? 'bg-gradient-to-r from-[#0f3d44] via-[#15525c] to-[#12464e] dark:from-[#152e25] dark:via-[#1a3c30] dark:to-[#152e25] text-white dark:text-[#aceba7] shadow-[0_10px_24px_-8px_rgba(18,70,78,0.45)] ring-1 ring-[#aceba7]/35'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#15221b] hover:shadow-[0_4px_14px_-6px_rgba(18,70,78,0.12)] hover:ring-1 hover:ring-[#12464e]/10 dark:hover:ring-[#223229]'
                  }`}
              >
                {/* Luminous left rail indicator */}
                {isActive && (
                  <span className="absolute left-1 top-1/2 -translate-y-1/2 w-1 h-7 rounded-full bg-[#aceba7] shadow-[0_0_10px_#aceba7]" />
                )}

                <div className="flex items-center gap-3 min-w-0 pl-1">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-200 shrink-0 ${isActive
                        ? 'bg-[#aceba7] text-[#0f3d44] shadow-[0_2px_10px_rgba(172,235,167,0.35)]'
                        : 'bg-[#12464e]/[0.05] dark:bg-[#15221b] text-[#12464e]/75 dark:text-slate-400 group-hover:bg-[#aceba7]/25 group-hover:text-[#12464e] dark:group-hover:text-[#aceba7]'
                      }`}
                  >
                    <Icon className="w-[18px] h-[18px]" strokeWidth={isActive ? 2.25 : 2} />
                  </div>
                  <div className="flex flex-col text-left min-w-0">
                    <span
                      className={`text-[13.5px] font-bold tracking-tight truncate leading-snug ${isActive
                          ? 'text-white dark:text-[#aceba7]'
                          : 'text-slate-800 dark:text-slate-200 group-hover:text-[#12464e] dark:group-hover:text-white'
                        }`}
                    >
                      {item.label}
                    </span>
                    <span
                      className={`text-[11px] font-medium truncate leading-tight mt-0.5 ${isActive
                          ? 'text-[#aceba7]/80 dark:text-[#aceba7]/65'
                          : 'text-slate-400 dark:text-slate-500'
                        }`}
                    >
                      {item.subtitle}
                    </span>
                  </div>
                </div>

                {item.badge && (
                  <span
                    className={`text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full shrink-0 ml-2 ${isActive
                        ? 'bg-[#aceba7]/20 text-[#aceba7] border border-[#aceba7]/40'
                        : 'bg-[#12464e]/8 dark:bg-[#223229] text-[#12464e] dark:text-[#aceba7] border border-[#12464e]/10 dark:border-[#aceba7]/20'
                      }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        {/* 3. Live Clinical Ward Pulse Card (fills dead space with high-value situational awareness) */}
        <div className="mt-auto pt-5">
          <div className="rounded-2xl p-3.5 bg-white/90 dark:bg-[#131d17]/90 border border-[#12464e]/10 dark:border-[#223229] shadow-[0_6px_20px_-10px_rgba(18,70,78,0.14)] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-[#12464e] dark:text-[#aceba7]">
                <Radio className="w-3 h-3 text-emerald-500 animate-pulse" />
                Live Triage Pulse
              </span>
              <span className="text-[10px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-full border border-emerald-200/80 dark:border-emerald-800/60">
                PyTorch AI
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl px-2.5 py-2 bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/60 dark:border-rose-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">Critical</span>
                  <ShieldAlert className="w-3 h-3 text-rose-500" />
                </div>
                <div className="text-lg font-black tabular-nums text-rose-700 dark:text-rose-300 leading-tight mt-0.5">
                  {criticalCount}
                </div>
              </div>

              <div className="rounded-xl px-2.5 py-2 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">Moderate</span>
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                </div>
                <div className="text-lg font-black tabular-nums text-amber-700 dark:text-amber-300 leading-tight mt-0.5">
                  {moderateCount}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Attending Physician Profile Footer */}
      <div className="p-4 border-t border-[#12464e]/8 dark:border-[#223229] bg-white/60 dark:bg-[#0c120e]">
        <div className="flex items-center justify-between p-2.5 rounded-2xl bg-white dark:bg-[#15221b] border border-[#12464e]/12 dark:border-[#223229] shadow-[0_4px_14px_-6px_rgba(18,70,78,0.12)]">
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
    </aside>
    </>
  )
}
