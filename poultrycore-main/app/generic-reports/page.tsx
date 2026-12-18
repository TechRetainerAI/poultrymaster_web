"use client"

// The Generic Reports home.
//
// Every report the company can use, found three ways: search, a category
// filter, and the reports you pinned or opened recently. The list itself is
// lib/generic/report-catalog.ts, gated on the modules this company has switched
// on and on the pages this person may open -- a report that can only say "no
// data" (or "access restricted") is noise on the page meant to help you find
// things.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { BarChart3, Clock, Pin, PinOff, Search, X } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { usePermissions } from "@/hooks/use-permissions"
import { REPORT_CATEGORIES, searchReports, visibleReports, type ReportCategory, type ReportEntry } from "@/lib/generic/report-catalog"
import { useReportPins } from "@/lib/generic/report-pins"
import { cn } from "@/lib/utils"

function ago(at: number): string {
  const mins = Math.round((Date.now() - at) / 60_000)
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs} h ago`
  const days = Math.round(hrs / 24)
  return days === 1 ? "yesterday" : `${days} days ago`
}

export default function GenericReportsHubPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const modules = useGenericModules()
  const permissions = usePermissions()
  const { pins, recent, isPinned, togglePin } = useReportPins()
  const [q, setQ] = useState("")
  const [cat, setCat] = useState<ReportCategory | "all">("all")

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard")
  }, [activeFarmType, router])

  const all = useMemo(
    () => visibleReports(modules.labels, {
      showNew: (k) => modules.showNew(k as any),
      showExisting: (k) => modules.showExisting(k as any),
      isSubscriptionBusiness: modules.isSubscriptionBusiness,
      industry: modules.industry,
    }, permissions.accessLoaded ? permissions.canOpen : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [modules.settings, modules.industry, modules.isSubscriptionBusiness, modules.labels, permissions.accessLoaded, permissions.canOpen],
  )
  const byId = useMemo(() => new Map(all.map((e) => [e.id, e])), [all])
  const counts = useMemo(() => {
    const m = new Map<ReportCategory, number>()
    for (const e of all) m.set(e.category, (m.get(e.category) ?? 0) + 1)
    return m
  }, [all])

  const searching = q.trim().length > 0
  const shown = useMemo(() => {
    const list = searchReports(all, q)
    return cat === "all" ? list : list.filter((e) => e.category === cat)
  }, [all, q, cat])

  const pinned = pins.map((id) => byId.get(id)).filter((e): e is ReportEntry => !!e)
  const recentList = recent.map((r) => ({ e: byId.get(r.id), at: r.at })).filter((x): x is { e: ReportEntry; at: number } => !!x.e && !isPinned(x.e.id)).slice(0, 4)
  const groups = REPORT_CATEGORIES
    .map((c) => ({ ...c, items: shown.filter((e) => e.category === c.key) }))
    .filter((g) => g.items.length > 0)

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-8">
          <div className="mx-auto max-w-7xl space-y-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
                  <BarChart3 className="h-7 w-7 text-emerald-600" aria-hidden /> Reports
                </h1>
                <p className="mt-1 text-sm md:text-base text-slate-600">
                  Every figure in your business, ready to read, download or email.
                  {all.length > 0 && <> {all.length} reports for the modules you have switched on.</>}
                </p>
              </div>
              <label className="relative block w-full lg:w-96">
                <span className="sr-only">Search reports</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search reports, e.g. supplier, VAT, contract"
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-9 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
                {searching && (
                  <button type="button" onClick={() => setQ("")} aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </label>
            </div>

            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Report categories">
              <CategoryChip active={cat === "all"} onClick={() => setCat("all")} label="All" count={all.length} />
              {REPORT_CATEGORIES.filter((c) => counts.get(c.key)).map((c) => (
                <CategoryChip key={c.key} active={cat === c.key} onClick={() => setCat(c.key)} label={c.label} count={counts.get(c.key)!} />
              ))}
            </div>

            {!searching && cat === "all" && (pinned.length > 0 || recentList.length > 0) && (
              <div className="grid gap-6 lg:grid-cols-2">
                {pinned.length > 0 && (
                  <QuickList title="Pinned" icon={<Pin className="h-3.5 w-3.5" aria-hidden />}
                    items={pinned.map((e) => ({ e, meta: REPORT_CATEGORIES.find((c) => c.key === e.category)?.label ?? "" }))}
                    onUnpin={togglePin} />
                )}
                {recentList.length > 0 && (
                  <QuickList title="Recently opened" icon={<Clock className="h-3.5 w-3.5" aria-hidden />}
                    items={recentList.map(({ e, at }) => ({ e, meta: ago(at) }))} />
                )}
              </div>
            )}

            {groups.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">
                {modules.isLoading ? "Loading reports…" : <>No report matches &ldquo;{q}&rdquo;. Try another word, or clear the search.</>}
              </div>
            ) : (
              <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3 items-start">
                {groups.map((g) => (
                  <section key={g.key} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="mb-2 flex items-baseline justify-between gap-2">
                      <h2 className="text-base font-semibold text-slate-900">{g.label}</h2>
                      <span className="text-xs text-slate-500">{g.items.length}</span>
                    </div>
                    <p className="mb-2 text-xs text-slate-500">{g.blurb}</p>
                    <ul className="divide-y divide-slate-100">
                      {g.items.map((e) => (
                        <li key={e.id} className="group flex items-start gap-2">
                          <Link href={e.href} className="flex-1 min-w-0 py-2.5 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
                            <span className="block text-sm font-semibold text-slate-900 group-hover:text-emerald-700">{e.title}</span>
                            <span className="block text-[13px] leading-snug text-slate-600">{e.description}</span>
                          </Link>
                          <button type="button" onClick={() => togglePin(e.id)}
                            aria-label={isPinned(e.id) ? `Unpin ${e.title}` : `Pin ${e.title}`}
                            title={isPinned(e.id) ? "Unpin" : "Pin to the top"}
                            className={cn("mt-2 rounded-md p-1.5 transition",
                              isPinned(e.id) ? "text-emerald-600" : "text-slate-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-slate-600")}>
                            <Pin className="h-4 w-4" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}

function CategoryChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick}
      className={cn("h-9 rounded-full px-3.5 text-sm transition",
        active ? "bg-slate-900 text-white font-semibold" : "border border-slate-200 bg-white text-slate-700 hover:border-slate-300")}>
      {label} <span className={cn("ml-1 text-xs", active ? "text-slate-300" : "text-slate-400")}>{count}</span>
    </button>
  )
}

function QuickList({ title, icon, items, onUnpin }: {
  title: string
  icon: React.ReactNode
  items: { e: ReportEntry; meta: string }[]
  onUnpin?: (id: string) => void
}) {
  return (
    <section>
      <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">{icon}{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map(({ e, meta }) => (
          <div key={e.id} className="group relative rounded-xl border border-slate-200 bg-white p-4 hover:border-emerald-300 hover:shadow-sm transition">
            <Link href={e.href} className="block pr-6">
              <span className="block text-[15px] font-semibold text-slate-900">{e.title}</span>
              <span className="mt-1 block text-xs text-slate-500">{meta}</span>
            </Link>
            {onUnpin && (
              <button type="button" onClick={() => onUnpin(e.id)} aria-label={`Unpin ${e.title}`} title="Unpin"
                className="absolute right-2 top-2 rounded p-1 text-slate-300 hover:text-slate-600">
                <PinOff className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
