"use client"

// The frame every Car dealership page shares (migration 553): sidebar, header, the page title,
// and one tab row linking the car pages (Stock -> Buy -> Sell -> Reports). Same shape as
// ClothingShell / PharmacyShell.

import { useEffect, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { ArrowLeft, BarChart3, Car, CalendarClock, Gauge, HandCoins, Handshake, PackagePlus, Settings, Ship } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { cn } from "@/lib/utils"
import { ModuleShortcuts } from "@/components/generic/module-shortcuts"
import { STATUSES } from "@/lib/generic/cars"
import type { CarSettings, CarStatus } from "@/lib/api/generic-cars"
import { useCarSettings } from "./use-car-settings"

// Phase 4: the "Car Dealership Management" group. `uses` says which Dealership settings switch hides
// a page: importing, reservations, consignment. Older routes keep working.
export type CarPageUse = "import" | "reservations" | "consignment"
export const CAR_PAGES: { href: string; label: string; icon: typeof Car; uses?: CarPageUse }[] = [
  { href: "/generic-cars/overview",     label: "Dealership overview",       icon: Gauge },
  { href: "/generic-cars/sell",         label: "Car sales counter",         icon: HandCoins },
  { href: "/generic-cars",              label: "Vehicle stock",             icon: Car },
  { href: "/generic-cars/buy",          label: "Buy / receive vehicles",    icon: PackagePlus },
  { href: "/generic-cars/importation",  label: "Importation & preparation", icon: Ship, uses: "import" },
  { href: "/generic-cars/reservations", label: "Reservations & deposits",   icon: CalendarClock, uses: "reservations" },
  { href: "/generic-cars/consignment",  label: "Consignment",               icon: Handshake, uses: "consignment" },
  { href: "/generic-cars/reports",      label: "Car reports",               icon: BarChart3 },
  { href: "/generic-cars/settings",     label: "Dealership settings",       icon: Settings },
]

/** The pages this dealership uses (settings still loading = show everything). */
export function carPagesFor(s: CarSettings | null) {
  return CAR_PAGES.filter((p) => {
    if (!s || !p.uses) return true
    if (p.uses === "import") return s.importTracking !== false
    if (p.uses === "reservations") return s.allowReservations !== false
    return s.acquisitions.includes("Consignment")
  })
}

export function CarShell({ title, subtitle, actions, children, wide }: {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  /** Use the whole screen width (reports with many columns). */
  wide?: boolean
}) {
  const { canOpen } = usePermissions()
  const router = useRouter()
  const pathname = usePathname()
  const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const { industry } = useGenericModules()
  const settings = useCarSettings()

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className={cn("mx-auto space-y-4", !wide && "max-w-7xl")}>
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

            <nav className="flex gap-1 overflow-x-auto rounded-lg border bg-white p-1" aria-label="Car dealership pages">
              {carPagesFor(settings).filter((p) => canOpen(p.href)).map((p) => {
                const Icon = p.icon
                const active = pathname === p.href
                return (
                  <Link key={p.href} href={p.href}
                    className={cn(
                      "flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition",
                      active ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100",
                    )}>
                    <Icon className="h-4 w-4" /> {p.label}
                  </Link>
                )
              })}
            </nav>

            {/* Shortcuts to the everyday Generic pages (Sales, Purchases, Reports ...), only those this user may open. */}
            <ModuleShortcuts set="cars" />

            {industry && industry !== "CarDealership" && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                These pages are made for car dealerships. This business is set up as
                “{industry}”, so they are not in its menu. You can still use them.
              </div>
            )}

            {/* 554: until the owner fills the settings form once, every car page points there. */}
            {settings && !settings.saved && pathname !== "/generic-cars/settings" && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3">
                <Settings className="h-5 w-5 text-indigo-600" />
                <div className="flex-1 min-w-[220px] text-sm text-indigo-900">
                  <b>Set up your dealership first.</b> Tell the system which cars you sell (brand new, home used, Ghana used),
                  how they come in, your import currency, deposits and commission. It takes a minute.
                </div>
                <Link href="/generic-cars/settings" className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700">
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

/** A car's stage. One marked unavailable never reads "Available on lot": it says Unavailable (747);
 *  at any other stage the badge keeps the stage and Unavailable is written under it. */
export function StatusBadge({ status, availability }: { status: CarStatus; availability?: string | null }) {
  if (availability === "Unavailable") {
    const off = <span className="inline-flex whitespace-nowrap rounded-full bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-800">Unavailable</span>
    return status === "Available" ? off : <span className="inline-flex flex-wrap items-center gap-1"><StatusBadge status={status} />{off}</span>
  }
  const s = STATUSES.find((x) => x.value === status)
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", s?.tone ?? "bg-slate-100")}>{s?.label ?? status}</span>
}

/** A small labelled field, used across the car forms. */
export function F({ label, children, hint, className }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-medium text-slate-600">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-slate-400">{hint}</span>}
    </label>
  )
}

/** Yellow box listing warnings; renders nothing when there are none. */
export function Warnings({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <ul className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 space-y-1 list-disc list-inside">
      {items.map((w) => <li key={w}>{w}</li>)}
    </ul>
  )
}
