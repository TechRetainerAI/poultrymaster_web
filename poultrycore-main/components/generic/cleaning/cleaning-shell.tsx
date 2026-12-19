"use client"

// The frame every Cleaning service page shares (migration 678): sidebar, header, the page
// title, one tab row (Schedule -> New booking -> Clients' places -> Reports -> Settings),
// the everyday Generic shortcuts, and a "set up first" banner until the settings are saved.
// Same shape as GarageShell; the small UI pieces (Card, F, NativeSelect) are the garage's.

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { ArrowLeft, BarChart3, CalendarDays, CalendarPlus, MapPin, Settings } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { cn } from "@/lib/utils"
import { ModuleShortcuts } from "@/components/generic/module-shortcuts"
import { getCleanSettings, type CleanSettings, type CleanStatus } from "@/lib/api/generic-cleaning"
import { statusOf } from "@/lib/generic/cleaning"

export { Card, F, NativeSelect } from "@/components/generic/garage/garage-shell"

export const CLEANING_PAGES = [
  { href: "/generic-cleaning",          label: "Schedule",        icon: CalendarDays },
  { href: "/generic-cleaning/new",      label: "New booking",     icon: CalendarPlus },
  { href: "/generic-cleaning/sites",    label: "Clients' places", icon: MapPin },
  { href: "/generic-cleaning/reports",  label: "Cleaning reports", icon: BarChart3 },
  { href: "/generic-cleaning/settings", label: "Cleaning settings", icon: Settings },
] as const

export const DEFAULT_CLEAN_SETTINGS: CleanSettings = {
  saved: false, jobPrefix: "CL", depositPct: 0, taxPct: 0, startTime: "08:00", invoiceNote: null,
}

/** The cleaning settings, loaded once per page (defaults until they arrive or if they fail). */
export function useCleanSettings(): CleanSettings | null {
  const [s, setS] = useState<CleanSettings | null>(null)
  useEffect(() => {
    let live = true
    getCleanSettings().then((x) => live && setS(x ?? DEFAULT_CLEAN_SETTINGS)).catch(() => live && setS(DEFAULT_CLEAN_SETTINGS))
    return () => { live = false }
  }, [])
  return s
}

export function CleaningShell({ title, subtitle, actions, children, settings }: {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  settings?: CleanSettings | null
}) {
  const router = useRouter()
  const pathname = usePathname()
  const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const { industry } = useGenericModules()
  const own = useCleanSettings()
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

            <nav className="flex gap-1 overflow-x-auto rounded-lg border bg-white p-1" aria-label="Cleaning pages">
              {CLEANING_PAGES.map((p) => {
                const Icon = p.icon
                const active = pathname === p.href
                return (
                  <Link key={p.href} href={p.href}
                    className={cn(
                      "flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition",
                      active ? "bg-teal-600 text-white" : "text-slate-600 hover:bg-slate-100",
                    )}>
                    <Icon className="h-4 w-4" /> {p.label}
                  </Link>
                )
              })}
            </nav>

            <ModuleShortcuts set="cleaning" />

            {industry && industry !== "CleaningService" && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                These pages are made for cleaning companies. This business is set up as
                “{industry}”, so they are not in its menu. You can still use them.
              </div>
            )}

            {s && !s.saved && pathname !== "/generic-cleaning/settings" && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3">
                <Settings className="h-5 w-5 text-teal-600" />
                <div className="flex-1 min-w-[220px] text-sm text-teal-900">
                  <b>Set up your cleaning service first.</b> Your usual start time, deposit and tax, and the checklist
                  for each service on your menu (Standard clean, Deep clean, Office clean…). It takes a minute.
                </div>
                <Link href="/generic-cleaning/settings" className="rounded-md bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-700">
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

export function StatusBadge({ status }: { status: CleanStatus }) {
  const s = statusOf(status)
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", s.tone)}>{s.label}</span>
}
