"use client"

// Shortcuts strip for the Pharmacy, Clothing & shoes, Car dealership, Garage, Cleaning and Fashion page frames: a slim row under each
// frame's own tab row with links to the everyday Generic pages (Sales, Purchases, Expenses, Reports ...),
// so a user does not have to go back through the main menu.
//
// PERMISSIONS: every shortcut is looked up in the Generic menu built for THIS user
// (buildGenericNavConfig with their permissions and the company's switched-on features, the same source as the
// Quick Links bar). A page the user may not open, or a feature the company turned off, is not in that menu, so
// its shortcut is simply not shown. Never add a link here that bypasses that lookup.

import { useMemo } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { usePermissions } from "@/hooks/use-permissions"
import { buildGenericNavConfig } from "@/lib/nav/generic-nav-config"
import { cn } from "@/lib/utils"

export type ShortcutSet = "pharmacy" | "clothing" | "cars" | "garage" | "cleaning" | "fashion" | "software"

/** href, plus a label when the menu's own title would read oddly here. */
const SHORTCUTS: Record<ShortcutSet, { href: string; label?: string }[]> = {
  pharmacy: [
    { href: "/generic-sales" },
    { href: "/generic-customer-payments" },
    { href: "/generic-inventory?tab=purchases", label: "Purchases" },
    { href: "/generic-suppliers" },
    { href: "/generic-expenses" },
    { href: "/generic-daily-closings" },
    { href: "/generic-reports", label: "Reports" },
  ],
  clothing: [
    { href: "/generic-sales" },
    { href: "/generic-customer-payments" },
    { href: "/generic-inventory?tab=purchases", label: "Purchases" },
    { href: "/generic-suppliers" },
    { href: "/generic-expenses" },
    { href: "/generic-daily-closings" },
    { href: "/generic-reports", label: "Reports" },
  ],
  // Phase 4 (Part 21): "Sales & Financial Shortcuts" to the authoritative Generic pages.
  cars: [
    { href: "/generic-sales" },
    { href: "/generic-customer-payments" },
    { href: "/generic-customer-balances", label: "Buyer balances" },
    { href: "/generic-inventory?tab=purchases", label: "Purchases" },
    { href: "/generic-supplier-payments" },
    { href: "/generic-expenses" },
    { href: "/generic-deferred-costs", label: "Deferred inventory costing" },
    { href: "/generic-profit-loss" },
  ],
  // 616: the walk-in parts counter is the normal Generic till.
  garage: [
    { href: "/generic-pos", label: "Walk-in counter" },
    { href: "/generic-products", label: "Parts & services" },
    { href: "/generic-inventory?tab=purchases", label: "Purchases" },
    { href: "/generic-customer-balances" },
    { href: "/generic-expenses" },
    { href: "/generic-daily-closings" },
    { href: "/generic-reports", label: "Reports" },
  ],
  // 678: a cleaning company's everyday pages: contracts, its menu, staff, money.
  cleaning: [
    { href: "/generic-subscriptions" },
    { href: "/generic-products", label: "Service menu" },
    { href: "/generic-staff", label: "Cleaners" },
    { href: "/generic-customer-balances" },
    { href: "/generic-inventory?tab=purchases", label: "Buy supplies" },
    { href: "/generic-expenses" },
    { href: "/generic-daily-closings" },
    { href: "/generic-reports", label: "Reports" },
  ],  // 693: a fashion studio's everyday pages: its price lists, staff, stock, money.
  fashion: [
    { href: "/generic-products", label: "Sewing rates & trims" },
    { href: "/generic-staff", label: "Tailors" },
    { href: "/generic-inventory?tab=purchases", label: "Buy fabric" },
    { href: "/generic-customer-balances" },
    { href: "/generic-expenses" },
    { href: "/generic-daily-closings" },
    { href: "/generic-reports", label: "Reports" },
  ],
  // 735: a software company's everyday pages: plans, billing, staff, money.
  software: [
    { href: "/generic-products", label: "Plans" },
    { href: "/generic-subscriptions" },
    { href: "/generic-invoices" },
    { href: "/generic-customer-balances" },
    { href: "/generic-projects" },
    { href: "/generic-staff", label: "Team" },
    { href: "/generic-expenses" },
    { href: "/generic-reports", label: "Reports" },
  ],
}

export function ModuleShortcuts({ set }: { set: ShortcutSet }) {
  const pathname = usePathname()
  const modules = useGenericModules()
  const permissions = usePermissions()

  const links = useMemo(() => {
    const config = buildGenericNavConfig(modules, permissions)
    const items = Object.values(config).flat().flatMap((g) => g.items).filter((i) => i.visible !== false && i.href)
    return SHORTCUTS[set].flatMap((s) => {
      const found = items.find((i) => i.href === s.href)
      return found ? [{ href: s.href, label: s.label ?? found.title, icon: found.icon }] : []
    })
  }, [modules, permissions, set])

  if (links.length === 0) return null
  return (
    <nav aria-label="Shortcuts" className="flex items-center gap-1 overflow-x-auto text-sm">
      <span className="shrink-0 pr-1 text-xs font-medium uppercase tracking-wide text-slate-400">Shortcuts</span>
      {links.map((l) => {
        const Icon = l.icon
        const active = pathname === l.href.split("?")[0]
        return (
          <Link key={l.href} href={l.href}
            className={cn(
              "flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 transition",
              active ? "border-slate-400 bg-slate-100 text-slate-900" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
            )}>
            {Icon && <Icon className="h-3.5 w-3.5" />} {l.label}
          </Link>
        )
      })}
    </nav>
  )
}
