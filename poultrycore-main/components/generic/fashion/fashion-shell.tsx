"use client"

// The frame every Fashion studio page shares (migration 693): sidebar, header, the page title,
// one tab row (Workshop -> New order -> Fabrics -> Clients & measurements -> Reports -> Settings),
// the everyday Generic shortcuts, and a "set up first" banner until the settings are saved.
// Same shape as CleaningShell; the small UI pieces (Card, F, NativeSelect) are the garage's.

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { ArrowLeft, BarChart3, LayoutGrid, PlusCircle, Ruler, Scissors, Settings } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { cn } from "@/lib/utils"
import { ModuleShortcuts } from "@/components/generic/module-shortcuts"
import { getFashionSettings, type FashionSettings, type FashionStage } from "@/lib/api/generic-fashion"
import { stageOf } from "@/lib/generic/fashion"

export { Card, F, NativeSelect } from "@/components/generic/garage/garage-shell"

export const FASHION_PAGES = [
  { href: "/generic-fashion",          label: "Workshop",               icon: LayoutGrid },
  { href: "/generic-fashion/new",      label: "New order",              icon: PlusCircle },
  { href: "/generic-fashion/fabrics",  label: "Fabrics",                icon: Scissors },
  { href: "/generic-fashion/clients",  label: "Clients & measurements", icon: Ruler },
  { href: "/generic-fashion/reports",  label: "Fashion reports",        icon: BarChart3 },
  { href: "/generic-fashion/settings", label: "Fashion settings",       icon: Settings },
] as const

export const DEFAULT_FASHION_SETTINGS: FashionSettings = {
  saved: false, orderPrefix: "FS", depositPct: 50, fittingDays: 7, pickupDays: 14, measureUnit: "in",
  measureFields: ["Bust / chest", "Waist", "Hips", "Shoulder", "Sleeve length", "Round sleeve", "Top length",
    "Dress / skirt length", "Trouser length", "Thigh", "Knee", "Bottom (ankle)", "Neck"],
  orderNote: null,
}

/** The fashion settings, loaded once per page (defaults until they arrive or if they fail). */
export function useFashionSettings(): FashionSettings | null {
  const [s, setS] = useState<FashionSettings | null>(null)
  useEffect(() => {
    let live = true
    getFashionSettings().then((x) => live && setS(x ?? DEFAULT_FASHION_SETTINGS)).catch(() => live && setS(DEFAULT_FASHION_SETTINGS))
    return () => { live = false }
  }, [])
  return s
}

export function FashionShell({ title, subtitle, actions, children, settings }: {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  settings?: FashionSettings | null
}) {
  const router = useRouter()
  const pathname = usePathname()
  const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const { industry } = useGenericModules()
  const own = useFashionSettings()
  const s = settings ?? own

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mx-auto max-w-7xl space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back">
                <ArrowLeft className="w-5 h-5 text-slate-600" />
              </button>
              <div className="flex-1 min-w-0">
                <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
                {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
              </div>
              {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
            </div>

            <nav className="flex gap-1 overflow-x-auto rounded-lg border bg-white p-1" aria-label="Fashion pages">
              {FASHION_PAGES.map((p) => {
                const Icon = p.icon
                const active = pathname === p.href
                return (
                  <Link key={p.href} href={p.href}
                    className={cn(
                      "flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition",
                      active ? "bg-violet-600 text-white" : "text-slate-600 hover:bg-slate-100",
                    )}>
                    <Icon className="h-4 w-4" /> {p.label}
                  </Link>
                )
              })}
            </nav>

            <ModuleShortcuts set="fashion" />

            {industry && industry !== "Tailor" && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                These pages are made for tailors and fashion designers. This business is set up as
                “{industry}”, so they are not in its menu. You can still use them.
              </div>
            )}

            {s && !s.saved && pathname !== "/generic-fashion/settings" && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-violet-200 bg-violet-50 px-4 py-3">
                <Settings className="h-5 w-5 text-violet-600" />
                <div className="flex-1 min-w-[220px] text-sm text-violet-900">
                  <b>Set up your studio first.</b> The usual deposit, days to the fitting and pickup, and the measurements
                  you take. Then add your fabrics and your sewing rates (Kaba &amp; Slit, Kaftan, Suit…). It takes a minute.
                </div>
                <Link href="/generic-fashion/settings" className="rounded-md bg-violet-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-700">
                  Set up now
                </Link>
              </div>
            )}

            {children}
          </div>
        </main>
      </div>
    </div>
  )
}

export function StageBadge({ stage }: { stage: FashionStage }) {
  const s = stageOf(stage)
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", s.tone)}>{s.label}</span>
}
