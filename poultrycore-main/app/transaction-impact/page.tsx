"use client"

// =============================================================================
// Transaction Impact Explorer -- full page (656-662).
//
// Left: search every record type this user may open in the current company
// (reference / party / description, type, date range, status). Right: the
// selected record's impact, rendered by the SAME <ImpactView> over the SAME
// API call as the "View impact" drawer, so the two always agree.
//
// One route for every company type: the API resolves the company's type and
// its adapter. Deep link: /transaction-impact?type=sale&id=12
// =============================================================================

import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { Activity, MousePointerClick, Search, X } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useLogout } from "@/hooks/use-logout"
import { useAuthStore } from "@/lib/store/auth-store"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { getTransactionImpactTypes, searchTransactions } from "@/lib/api/transaction-impact"
import { ImpactView } from "@/components/transaction-impact/impact-view"
import { useImpactQuery } from "@/components/transaction-impact/impact-drawer"

const PAGE_SIZE = 25

// Status words the adapters use. The search matches the START of the record's
// own status (ILIKE 'x%'), so "Partially" finds both "PartiallyPaid" and
// "Partially paid".
const STATUSES: { value: string; label: string }[] = [
  { value: "Posted", label: "Posted" }, { value: "Approved", label: "Approved" }, { value: "Paid", label: "Paid" },
  { value: "Partially", label: "Partially paid" }, { value: "Unpaid", label: "Unpaid" }, { value: "Draft", label: "Draft" },
  { value: "Pending", label: "Pending" }, { value: "Reversed", label: "Reversed" }, { value: "Cancelled", label: "Cancelled" },
]

function fmtDay(s: string | null | undefined) {
  if (!s) return ""
  const [y, m, d] = s.slice(0, 10).split("-")
  return y && m && d ? `${d}/${m}/${y}` : s
}

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v)
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms])
  return d
}

function ExplorerInner() {
  const logout = useLogout()
  const fmt = useFmt()
  const router = useRouter()
  const params = useSearchParams()
  const selType = params.get("type")
  const selId = params.get("id")

  const [q, setQ] = useState("")
  const [type, setType] = useState<string>("all")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [status, setStatus] = useState("all")
  const [page, setPage] = useState(1)
  const [asOf, setAsOf] = useState<string>("")
  const dq = useDebounced(q)
  const dStatus = status === "all" ? "" : status
  useEffect(() => setPage(1), [dq, type, from, to, dStatus])
  const filtered = !!(q || type !== "all" || from || to || dStatus)
  const clearFilters = () => { setQ(""); setType("all"); setFrom(""); setTo(""); setStatus("all") }

  // Everything on this page belongs to the active company: it is in every
  // cache key, and switching company drops the open record and the filters.
  const farmId = useAuthStore((s) => s.activeFarmId)
  const [shownFarm, setShownFarm] = useState(farmId)
  useEffect(() => {
    if (farmId === shownFarm) return
    setShownFarm(farmId)
    clearFilters(); setAsOf("")
    router.replace("/transaction-impact")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId])

  const types = useQuery({ queryKey: ["transaction-impact-types", farmId], queryFn: () => getTransactionImpactTypes(), staleTime: 300_000 })
  const search = useQuery({
    queryKey: ["transaction-impact-search", farmId, dq, type, from, to, dStatus, page],
    queryFn: () => searchTransactions({
      q: dq || undefined, type: type === "all" ? undefined : type, from: from || undefined, to: to || undefined,
      status: dStatus || undefined, page, pageSize: PAGE_SIZE,
    }),
    // Keep the previous page on screen while paging -- but never another company's list.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === farmId ? prev : undefined),
  })
  const impact = useImpactQuery(selType, selId, asOf || null)

  const pages = useMemo(() => Math.max(1, Math.ceil((search.data?.total ?? 0) / PAGE_SIZE)), [search.data])
  const select = (t: string, id: string) => router.replace(`/transaction-impact?type=${encodeURIComponent(t)}&id=${encodeURIComponent(id)}`)

  // Never leave the impact panel empty on a wide screen: open the most recent
  // record until the user picks one. (On a phone the panel sits below the
  // list, so nothing is opened for them.)
  const firstRow = search.data?.rows[0]
  useEffect(() => {
    if (selType || selId || !firstRow) return
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) select(firstRow.type, firstRow.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstRow?.type, firstRow?.id, selType, selId])

  const groups = useMemo(() => {
    const m = new Map<string, { type: string; label: string }[]>()
    for (const t of types.data ?? []) {
      const g = t.section || "Other"
      if (!m.has(g)) m.set(g, [])
      m.get(g)!.push({ type: t.type, label: t.label })
    }
    return [...m.entries()]
  }, [types.data])

  return (
    <div className="flex h-screen bg-slate-50 dark:bg-background">
      <DashboardSidebar onLogout={logout} />
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardHeader />
        <main className="min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-100">
              <Activity className="h-5 w-5 text-indigo-700" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-bold sm:text-2xl">Transaction Impact Explorer</h1>
              <p className="text-sm text-muted-foreground">
                Pick any record to see what it changed — money, profit, stock and operations — what happened after it, and where it stands now.
              </p>
            </div>
          </div>

          {/* ---- filter toolbar ------------------------------------------------ */}
          <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3">
            <div className="min-w-[220px] flex-1 space-y-1">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="ti-q">Search</label>
              <div className="relative">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input id="ti-q" className="h-9 pl-8" placeholder="e.g. PAY-0027, a customer or supplier name" value={q}
                  onChange={(e) => setQ(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Type</label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger className="h-9 w-[190px]" aria-label="Transaction type"><SelectValue placeholder="All types" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  {groups.map(([g, items]) => (
                    <SelectGroup key={g}>
                      <SelectLabel>{g}</SelectLabel>
                      {items.map((t) => <SelectItem key={t.type} value={t.type}>{t.label}</SelectItem>)}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="ti-from">From</label>
              <Input id="ti-from" type="date" className="h-9 w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="ti-to">To</label>
              <Input id="ti-to" type="date" className="h-9 w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Status</label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="h-9 w-[150px]" aria-label="Status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any status</SelectItem>
                  {STATUSES.map((st) => <SelectItem key={st.value} value={st.value}>{st.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {filtered && (
              <Button variant="ghost" size="sm" className="h-9" onClick={clearFilters}><X className="mr-1 h-4 w-4" />Clear</Button>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(320px,420px)_1fr]">
            {/* ---- results ------------------------------------------------------ */}
            <div className="flex flex-col rounded-lg border bg-card">
              <div className="border-b px-3 py-2 text-xs text-muted-foreground">
                {search.isLoading ? "Searching…"
                  : filtered ? `${(search.data?.total ?? 0).toLocaleString()} matching records`
                  : `${(search.data?.total ?? 0).toLocaleString()} records · most recent first`}
              </div>
              {search.isError && <div className="p-3 text-sm text-rose-700">{(search.error as Error).message}</div>}
              <ul className="divide-y">
                {search.isLoading && Array.from({ length: 6 }).map((_, i) => <li key={i} className="p-3"><Skeleton className="h-10" /></li>)}
                {(search.data?.rows ?? []).map((r) => {
                  const active = r.type === selType && r.id === selId
                  return (
                    <li key={`${r.type}:${r.id}`}>
                      <button type="button" onClick={() => select(r.type, r.id)} aria-current={active ? "true" : undefined}
                        className={cn("w-full border-l-4 px-3 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400",
                          // The selected row keeps its colour on hover and focus;
                          // only the other rows get the grey hover.
                          active
                            ? "border-indigo-600 bg-indigo-50 hover:bg-indigo-50 dark:bg-indigo-950/40 dark:hover:bg-indigo-950/40"
                            : "border-transparent hover:bg-muted/50")}>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-medium">{r.reference ?? `#${r.id}`}</span>
                          {r.amount !== null && <span className="shrink-0 text-sm tabular-nums">{fmt(r.amount)}</span>}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          <span>{r.typeLabel}</span>
                          {r.businessDate && <span>· {fmtDay(r.businessDate)}</span>}
                          {r.party && <span className="truncate">· {r.party}</span>}
                          {r.status && <Badge variant="outline" className="h-4 px-1 text-[10px]">{r.status}</Badge>}
                        </div>
                      </button>
                    </li>
                  )
                })}
                {!search.isLoading && (search.data?.rows.length ?? 0) === 0 && (
                  <li className="p-6 text-center text-sm text-muted-foreground">
                    {filtered ? <>No records match these filters. <button type="button" className="text-indigo-700 underline" onClick={clearFilters}>Clear filters</button></>
                      : "This company has no transactions yet. Once you record a sale, expense or payment it appears here."}
                  </li>
                )}
              </ul>
              {pages > 1 && (
                <div className="flex items-center justify-between border-t px-3 py-2 text-xs">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                  <span>Page {page} of {pages}</span>
                  <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
                </div>
              )}
            </div>

            {/* ---- impact ---------------------------------------------------------- */}
            <div className={cn("min-w-0 rounded-lg border bg-card p-4", (!selType || !selId) && "hidden lg:block")}>
              {!selType || !selId ? (
                <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                  <MousePointerClick className="h-6 w-6" />
                  {search.isLoading ? "Loading the most recent record…" : "Choose a record on the left to see what it changed."}
                </div>
              ) : (
                <>
                  <div className="mb-3 flex items-center justify-end gap-2">
                    <label className="text-xs text-muted-foreground" htmlFor="page-asof">As of</label>
                    <Input id="page-asof" type="date" className="h-8 w-40 text-xs" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
                    {asOf && <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setAsOf("")}>Today</Button>}
                  </div>
                  {impact.isLoading && <div className="space-y-3"><Skeleton className="h-12 w-1/2" /><Skeleton className="h-40" /></div>}
                  {impact.isError && <div role="alert" className="text-sm text-rose-700">{(impact.error as Error).message}</div>}
                  {impact.data && <ImpactView result={impact.data} onOpenImpact={select} />}
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}

export default function TransactionImpactPage() {
  return (
    <Suspense fallback={null}>
      <ExplorerInner />
    </Suspense>
  )
}
