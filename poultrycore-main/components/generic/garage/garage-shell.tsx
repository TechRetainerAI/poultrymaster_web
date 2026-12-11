"use client"

// The frame every Auto repair garage page shares (migration 616): sidebar, header, the page
// title, one tab row (Job board -> Check in -> Vehicles -> Reports -> Settings), the everyday
// Generic shortcuts, and a "set up your garage first" banner until the settings are saved.
// Same shape as CarShell / PharmacyShell.

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { ArrowLeft, BarChart3, Car, ClipboardPlus, KanbanSquare, Settings } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { cn } from "@/lib/utils"
import { ModuleShortcuts } from "@/components/generic/module-shortcuts"
import { getGarageSettings, type GarageSettings, type JobStatus } from "@/lib/api/generic-garage"
import { stageOf } from "@/lib/generic/garage"

export const GARAGE_PAGES = [
  { href: "/generic-garage",          label: "Job board",        icon: KanbanSquare },
  { href: "/generic-garage/new",      label: "Check in a vehicle", icon: ClipboardPlus },
  { href: "/generic-garage/vehicles", label: "Vehicles",         icon: Car },
  { href: "/generic-garage/reports",  label: "Garage reports",   icon: BarChart3 },
  { href: "/generic-garage/settings", label: "Garage settings",  icon: Settings },
] as const

export const DEFAULT_GARAGE_SETTINGS: GarageSettings = {
  saved: false, jobPrefix: "JC", vehicleTypes: ["Car", "Motorbike"], labourRate: 0, requireApproval: true,
  depositPct: 0, allowCredit: false, taxPct: 0, taxOnLabour: true, taxOnParts: true, warrantyDays: 30,
  warrantyKm: null, serviceDays: null, serviceKm: null, invoiceNote: null,
}

/** The garage settings, loaded once per page (defaults until they arrive or if they fail). */
export function useGarageSettings(): GarageSettings | null {
  const [s, setS] = useState<GarageSettings | null>(null)
  useEffect(() => {
    let live = true
    getGarageSettings().then((x) => live && setS(x ?? DEFAULT_GARAGE_SETTINGS)).catch(() => live && setS(DEFAULT_GARAGE_SETTINGS))
    return () => { live = false }
  }, [])
  return s
}

export function GarageShell({ title, subtitle, actions, children, settings }: {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  /** Pass the page's own settings to avoid a second load; otherwise the shell loads them. */
  settings?: GarageSettings | null
}) {
  const router = useRouter()
  const pathname = usePathname()
  const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const { industry } = useGenericModules()
  const own = useGarageSettings()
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

            <nav className="flex gap-1 overflow-x-auto rounded-lg border bg-white p-1" aria-label="Garage pages">
              {GARAGE_PAGES.map((p) => {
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

            <ModuleShortcuts set="garage" />

            {industry && industry !== "AutoRepair" && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                These pages are made for auto repair garages. This business is set up as
                “{industry}”, so they are not in its menu. You can still use them.
              </div>
            )}

            {s && !s.saved && pathname !== "/generic-garage/settings" && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3">
                <Settings className="h-5 w-5 text-teal-600" />
                <div className="flex-1 min-w-[220px] text-sm text-teal-900">
                  <b>Set up your garage first.</b> Cars, motorbikes or both, your labour rate, whether the customer must
                  approve the estimate, deposits, tax, warranty and service reminders. It takes a minute.
                </div>
                <Link href="/generic-garage/settings" className="rounded-md bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-700">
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

export function StageBadge({ status }: { status: JobStatus }) {
  const s = stageOf(status)
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", s.tone)}>{s.label}</span>
}

/** A small labelled field. */
export function F({ label, children, hint, className }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-medium text-slate-600">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-slate-400">{hint}</span>}
    </label>
  )
}

/** A white card with a title. */
export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border bg-white p-4 space-y-3", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center gap-2">
          {title && <h2 className="flex-1 text-sm font-semibold text-slate-800">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}

/** Plain native select styled like the inputs (dependable on phones and in tests). */
export function NativeSelect({ value, onChange, children, className, id, disabled }: {
  value: string; onChange: (v: string) => void; children: ReactNode; className?: string; id?: string; disabled?: boolean
}) {
  return (
    <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
      className={cn("h-9 w-full rounded-md border border-input bg-white px-2 text-sm disabled:opacity-60", className)}>
      {children}
    </select>
  )
}
