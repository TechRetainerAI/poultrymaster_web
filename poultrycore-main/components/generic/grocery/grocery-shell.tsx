"use client"

import { useEffect, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { ArrowLeft, BarChart3, Clock, Tag, ClipboardCheck, AlertTriangle, Repeat, ShoppingBag } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { cn } from "@/lib/utils"

export const GROCERY_PAGES = [
  { href: "/generic-grocery-expiry",     label: "Expiry Tracker",  icon: Clock },
  { href: "/generic-grocery-promotions", label: "Promotions",      icon: Tag },
  { href: "/generic-grocery-stocktake",  label: "Stock Take",      icon: ClipboardCheck },
  { href: "/generic-grocery-shrinkage",  label: "Shrinkage",       icon: AlertTriangle },
  { href: "/generic-grocery-reorder",    label: "Quick Reorder",   icon: Repeat },
  { href: "/generic-grocery-reports",    label: "Reports",         icon: BarChart3 },
  { href: "/generic-products",           label: "Products",        icon: ShoppingBag },
] as const

export function GroceryShell({ title, subtitle, actions, children, wide }: {
  title: string; subtitle?: string; actions?: ReactNode; children: ReactNode; wide?: boolean
}) {
  const router = useRouter(); const pathname = usePathname(); const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const { industry } = useGenericModules()
  useEffect(() => { if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard") }, [activeFarmType, router])

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className={cn("mx-auto space-y-4", wide ? "max-w-7xl" : "max-w-6xl")}>
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
              <div className="flex-1 min-w-0"><h1 className="text-xl font-semibold text-slate-900">{title}</h1>{subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}</div>
              {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
            </div>
            <nav className="flex gap-1 overflow-x-auto rounded-lg border bg-white p-1" aria-label="Grocery pages">
              {GROCERY_PAGES.map((p) => { const Icon = p.icon; const active = pathname === p.href; return (
                <Link key={p.href} href={p.href} className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition", active ? "bg-green-600 text-white" : "text-slate-600 hover:bg-slate-100")}>
                  <Icon className="h-4 w-4" /> {p.label}
                </Link>
              ) })}
            </nav>
            {industry && industry !== "Grocery" && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                These pages are made for grocery shops. This business is set up as &ldquo;{industry}&rdquo;.
              </div>
            )}
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
