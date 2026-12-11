"use client"

// Projects & Contracts register. One company, unlimited projects: searchable,
// filterable and paged so fifty government contracts stay easy to find.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Briefcase, Columns3, FileSignature, Link2, Loader2, Plus, Search, TrendingUp, Trophy, Wallet, type LucideIcon } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MultiSelectFilter } from "@/components/ui/multi-select-filter"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { SortableHeader, toggleSort, sortData, type SortDirection } from "@/components/ui/sortable-header"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { ProjectPage } from "@/components/generic/projects/project-page"
import { ProjectStatusBadge } from "@/components/generic/projects/project-status-badge"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { usePermissions } from "@/hooks/use-permissions"
import { listProjects, PROJECT_STATUSES, type GenericProject } from "@/lib/api/generic-projects"


const PAGE_SIZE = 25
/** The list endpoint pages at most 200 at a time; the register reads them all. */
const FETCH_SIZE = 200

const SCORE_TONES = {
  emerald: { card: "border-emerald-200 bg-emerald-50", icon: "bg-emerald-600 text-white", label: "text-emerald-800", value: "text-emerald-900", hint: "text-emerald-700/80" },
  indigo:  { card: "border-indigo-200 bg-indigo-50",   icon: "bg-indigo-600 text-white",  label: "text-indigo-800",  value: "text-indigo-900",  hint: "text-indigo-700/80" },
  amber:   { card: "border-amber-200 bg-amber-50",     icon: "bg-amber-500 text-white",   label: "text-amber-800",   value: "text-amber-900",   hint: "text-amber-700/80" },
  sky:     { card: "border-sky-200 bg-sky-50",         icon: "bg-sky-600 text-white",     label: "text-sky-800",     value: "text-sky-900",     hint: "text-sky-700/80" },
} as const

/** A coloured score card for the top of the register. */
function ScoreCard({ label, value, hint, icon: Icon, tone }: {
  label: string; value: string; hint?: string; icon: LucideIcon; tone: keyof typeof SCORE_TONES
}) {
  const t = SCORE_TONES[tone]
  return (
    <div className={`flex items-start gap-3 rounded-xl border p-4 shadow-sm ${t.card}`}>
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${t.icon}`}><Icon className="h-5 w-5" /></div>
      <div className="min-w-0">
        <div className={`text-xs font-semibold uppercase tracking-wide ${t.label}`}>{label}</div>
        <div className={`mt-1 truncate text-2xl font-bold tabular-nums ${t.value}`}>{value}</div>
        {hint && <div className={`mt-0.5 text-xs ${t.hint}`}>{hint}</div>}
      </div>
    </div>
  )
}

/** Expected profit: as saved, else award - direct cost - overhead (the form's formula). */
function expectedProfitOf(p: GenericProject): number | null {
  if (p.expectedProfit != null) return Number(p.expectedProfit)
  if (p.awardValue == null || Number(p.awardValue) === 0) return null
  return Number(p.awardValue) - Number(p.estimatedDirectCost ?? 0) - Number(p.estimatedOverhead ?? 0)
}
/** Expected margin %, of the award value. */
function expectedMarginOf(p: GenericProject): number | null {
  const profit = expectedProfitOf(p)
  const award = Number(p.awardValue ?? 0)
  return profit == null || award === 0 ? null : (profit / award) * 100
}

export default function GenericProjectsPage() {
  const router = useRouter()
  const fmt = useFmt()
  const { toast } = useToast()
  const { can } = usePermissions()
  const [search, setSearch] = useState("")
  const [query, setQuery] = useState("")
  // Several statuses / kinds can be ticked. Opens on Active + Completed, so the
  // totals cards count only live and finished work. None ticked: status = all
  // but archived, kind = both. Everything is loaded once and filtered here, so
  // the totals cards follow the ticks.
  const [statuses, setStatuses] = useState<string[]>(["Active", "Completed"])
  const [kinds, setKinds] = useState<string[]>([])
  const [items, setItems] = useState<GenericProject[] | null>(null)
  const [enabled, setEnabled] = useState(true)
  const [loading, setLoading] = useState(true)
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<SortDirection>(null)

  // Search as you type, without a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => { setQuery(search) }, 300)
    return () => clearTimeout(t)
  }, [search])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      // Every matching project, so the totals and the sorting cover all of them, not one page.
      const all: GenericProject[] = []
      let pageNo = 1
      for (;;) {
        const r = await listProjects({
          search: query || undefined, status: "All",
          page: pageNo, pageSize: FETCH_SIZE,
        })
        setEnabled(r.enabled !== false)
        all.push(...r.items)
        if (all.length >= r.total || r.items.length === 0) break
        pageNo += 1
      }
      setItems(all)
    } catch (e: any) {
      toast({ title: "Could not load projects", description: e?.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }, [query, toast])

  useEffect(() => { void load() }, [load])

  const canCreate = can("generic.projects.create")

  const shown = useMemo(() => (items ?? []).filter((p) =>
    (statuses.length === 0 ? p.status !== "Archived" : statuses.includes(p.status))
    && (kinds.length === 0 || kinds.includes(p.kind === "Contract" ? "Contract" : "Project"))), [items, statuses, kinds])

  // Score cards: over every project the filters match.
  const totals = useMemo(() => {
    const list = shown
    return {
      award: list.reduce((a, p) => a + Number(p.awardValue ?? 0), 0),
      budget: list.reduce((a, p) => a + Number(p.approvedBudget ?? 0), 0),
      expectedProfit: list.reduce((a, p) => a + (expectedProfitOf(p) ?? 0), 0),
      count: list.length,
      contracts: list.filter((p) => p.kind === "Contract").length,
      projects: list.filter((p) => p.kind !== "Contract").length,
    }
  }, [shown])

  const sortValue = (p: GenericProject, key: string): any => {
    switch (key) {
      case "customer": return (p.customerName ?? p.contractingOrganization ?? "").toLowerCase() || null
      case "name": return p.name?.toLowerCase()
      case "expectedProfit": return expectedProfitOf(p)
      case "expectedMargin": return expectedMarginOf(p)
      case "awardValue": case "approvedBudget": case "estimatedDirectCost": case "estimatedOverhead": {
        const v = (p as any)[key]; return v == null ? null : Number(v)
      }
      default: return (p as any)[key] ?? null
    }
  }
  const sorted = useMemo(() => sortData(shown, sortKey, sortDir, sortValue), [shown, sortKey, sortDir]) // eslint-disable-line react-hooks/exhaustive-deps
  const pg = usePagination(sorted, PAGE_SIZE)
  const onSort = (k: string) => { const n = toggleSort(k, sortKey, sortDir); setSortKey(n.key); setSortDir(n.direction) }
  const head = (label: string, key: string, right = false) => (
    <SortableHeader label={label} sortKey={key} currentSort={sortKey} currentDirection={sortDir} onSort={onSort}
      className={right ? "text-right whitespace-nowrap" : "whitespace-nowrap"} />
  )
  const money = (v: number | null | undefined) => (v == null ? "—" : fmt(Number(v)))

  return (
    <ProjectPage title="Projects & Contracts" icon={<Briefcase className="h-5 w-5" />}
      subtitle="Every job, project and contract in this company — each with its own profit, cash and balances."
      actions={<>
        <Button variant="outline" asChild><Link href="/generic-projects/compare"><Columns3 className="mr-1 h-4 w-4" />Compare</Link></Button>
        <Button variant="outline" asChild><Link href="/generic-projects/link"><Link2 className="mr-1 h-4 w-4" />Link older transactions</Link></Button>
        {canCreate && enabled && (
          <Button asChild><Link href="/generic-projects/new"><Plus className="mr-1 h-4 w-4" />New project</Link></Button>
        )}
      </>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ScoreCard tone="emerald" icon={Trophy} label="Total award value" value={fmt(totals.award)} hint="Sum of the award values of the projects listed" />
        <ScoreCard tone="indigo" icon={FileSignature} label="Total number of contracts" value={totals.count.toLocaleString()}
          hint={`${totals.projects} project${totals.projects === 1 ? "" : "s"} · ${totals.contracts} contract${totals.contracts === 1 ? "" : "s"}`} />
        <ScoreCard tone="amber" icon={Wallet} label="Total budget" value={fmt(totals.budget)} hint="Sum of the approved budgets of the projects listed" />
        <ScoreCard tone="sky" icon={TrendingUp} label="Total expected profit" value={fmt(totals.expectedProfit)} hint="Sum of the expected profit of the projects listed" />
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <div className="relative min-w-64 flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input className="pl-8" placeholder="Search name, PRJ / CNT number, client contract number, organisation…" value={search}
              onChange={(e) => setSearch(e.target.value)} />
          </div>
          <MultiSelectFilter className="w-44" align="end" value={statuses} onChange={setStatuses}
            emptyLabel="All but archived" pluralLabel="statuses"
            options={[...PROJECT_STATUSES, { value: "Archived", label: "Archived" }]} />
          <MultiSelectFilter className="w-44" align="end" value={kinds} onChange={setKinds}
            emptyLabel="Projects & contracts" pluralLabel="kinds"
            options={[{ value: "Project", label: "Projects" }, { value: "Contract", label: "Contracts" }]} />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {head("Number", "projectNumber")}
                {head("Name", "name")}
                {head("Customer / organisation", "customer")}
                {head("Status", "status")}
                {head("Award value", "awardValue", true)}
                {head("Budget", "approvedBudget", true)}
                {head("Est. direct cost", "estimatedDirectCost", true)}
                {head("Est. overhead", "estimatedOverhead", true)}
                {head("Expected profit", "expectedProfit", true)}
                {head("Expected margin", "expectedMargin", true)}
                {head("Expected completion", "expectedEndDate")}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !items ? (
                <TableRow><TableCell colSpan={11} className="py-10 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" /></TableCell></TableRow>
              ) : items && items.length === 0 ? (
                <TableRow><TableCell colSpan={11} className="py-10 text-center text-sm text-slate-500">
                  {query || statuses.length || kinds.length || (items?.length ?? 0) > 0 ? "No project matches these filters." : "No projects yet. Create one, then pick it on your purchases, expenses and sales."}
                </TableCell></TableRow>
              ) : pg.pageItems.map((p) => {
                const profit = expectedProfitOf(p)
                const margin = expectedMarginOf(p)
                return (
                <TableRow key={p.projectId} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/generic-projects/${p.projectId}`)}>
                  <TableCell className="font-medium">
                    {p.projectNumber}
                    {p.externalContractNumber && <div className="text-xs font-normal text-slate-500">{p.externalContractNumber}</div>}
                  </TableCell>
                  <TableCell>
                    <div className="font-medium text-slate-900">{p.name}</div>
                    <div className="text-xs text-slate-500">{p.kind}{p.category ? ` · ${p.category}` : ""}</div>
                  </TableCell>
                  <TableCell>{p.customerName ?? p.contractingOrganization ?? "—"}</TableCell>
                  <TableCell><ProjectStatusBadge status={p.status} /></TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.awardValue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.approvedBudget)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.estimatedDirectCost)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.estimatedOverhead)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${profit != null && profit < 0 ? "text-rose-700" : ""}`}>{money(profit)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${margin != null && margin < 0 ? "text-rose-700" : ""}`}>{margin == null ? "—" : `${margin.toFixed(1)}%`}</TableCell>
                  <TableCell className="whitespace-nowrap">{p.expectedEndDate ?? "—"}</TableCell>
                </TableRow>
                )
              })}
            </TableBody>
          </Table>
          </div>
          {items && items.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
        </CardContent>
      </Card>
    </ProjectPage>
  )
}
