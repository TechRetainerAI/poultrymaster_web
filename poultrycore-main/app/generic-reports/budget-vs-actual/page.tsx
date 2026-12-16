"use client"

// Budget vs actual: for every project with a budget, what was planned against
// what has happened, from the same figures as each project's Budget tab
// (getProjectBudget: the approved version, or the open one until one is approved).
// "All projects" gives one line per project; picking a project gives its lines.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { StatusFilter, projectLabel, statusMatches } from "@/components/generic/reports/project-filters"
import {
  budgetCategoryLabel, getProjectBudget, getProjectOptions,
  type BudgetBasis, type ProjectBudgetOverview, type ProjectOption,
} from "@/lib/api/generic-projects"
import { useFmt } from "@/lib/currency"

type Loaded = { project: ProjectOption; budget: ProjectBudgetOverview | null }

const BASIS_LABEL: Record<BudgetBasis, string> = {
  committed: "Committed (bought or billed)",
  cash: "Paid out",
  recognised: "Recognised in profit",
}
const actualOf = (l: ProjectBudgetOverview["lines"][number], b: BudgetBasis) =>
  b === "cash" ? l.cash : b === "recognised" ? l.recognised : l.committed

type ProjectRow = {
  projectId: number; label: string; status: string; approved: boolean; version: number | null
  planned: number; actual: number; left: number; usedPct: number | null
  plannedRevenue: number; actualRevenue: number; overLines: number
}
type LineRow = { category: string; label: string; isRevenue: boolean; planned: number; actual: number; left: number; usedPct: number | null; notes?: string | null }

/** At most `n` requests at a time, so a company with many projects does not flood the API. */
async function mapLimited<T, R>(items: T[], n: number, f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await f(items[k]) }
  }))
  return out
}

export default function BudgetVsActualPage() {
  const fmt = useFmt()
  const [status, setStatus] = useState("open")
  const [basis, setBasis] = useState<BudgetBasis>("committed")
  const [pick, setPick] = useState("all")
  const [loaded, setLoaded] = useState<Loaded[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    getProjectOptions(true)
      .then((opts) => mapLimited(opts, 4, (p) => getProjectBudget(p.projectId).then((b) => ({ project: p, budget: b }), () => ({ project: p, budget: null }))))
      .then((r) => { if (alive) setLoaded(r) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const inScope = useMemo(() => loaded.filter((l) => statusMatches(status, l.project.status)), [loaded, status])
  const withBudget = inScope.filter((l) => l.budget?.version != null && l.budget.lines.length > 0)
  const noBudget = inScope.filter((l) => !(l.budget?.version != null && l.budget.lines.length > 0))

  const projectRows = useMemo<ProjectRow[]>(() => withBudget.map(({ project, budget }) => {
    const costs = budget!.lines.filter((l) => l.category !== "Revenue")
    const rev = budget!.lines.find((l) => l.category === "Revenue")
    const planned = costs.reduce((a, l) => a + (l.planned ?? 0), 0)
    const actual = costs.reduce((a, l) => a + actualOf(l, basis), 0)
    return {
      projectId: project.projectId, label: projectLabel(project), status: project.status,
      approved: !!budget!.isApproved, version: budget!.version,
      planned, actual, left: planned - actual, usedPct: planned ? (actual / planned) * 100 : null,
      plannedRevenue: rev?.planned ?? 0, actualRevenue: rev ? actualOf(rev, basis) : 0,
      overLines: costs.filter((l) => l.planned != null && actualOf(l, basis) > l.planned).length,
    }
  }), [withBudget, basis])

  const picked = pick === "all" ? null : withBudget.find((l) => String(l.project.projectId) === pick) ?? null
  const lineRows = useMemo<LineRow[]>(() => (picked?.budget?.lines ?? []).map((l) => {
    const planned = l.planned ?? 0
    const actual = actualOf(l, basis)
    const isRevenue = l.category === "Revenue"
    return { category: l.category, label: budgetCategoryLabel(l.category), isRevenue, planned, actual,
      left: isRevenue ? actual - planned : planned - actual, usedPct: planned ? (actual / planned) * 100 : null, notes: l.notes }
  }), [picked, basis])

  const projectCols = useMemo<GridColumn<ProjectRow>[]>(() => [
    { key: "project", header: "Project / contract", value: (r) => r.label, primary: true,
      render: (r) => <Link href={`/generic-projects/${r.projectId}?tab=budget`} className="font-medium text-slate-900 hover:text-emerald-700 hover:underline">
        {r.label}<span className="block text-xs font-normal text-slate-500">Budget v{r.version}{r.approved ? " · approved" : " · not yet approved"}</span></Link> },
    { key: "planned", header: "Planned cost", value: (r) => r.planned, format: "money", total: "sum" },
    { key: "actual", header: "Actual cost", value: (r) => r.actual, format: "money", total: "sum" },
    { key: "left", header: "Left / (over)", value: (r) => r.left, format: "money", total: "sum",
      cellClassName: (r) => (r.left < 0 ? "text-rose-700 font-semibold" : undefined) },
    { key: "used", header: "Used", value: (r) => r.usedPct, format: "pct",
      total: (all) => { const p = all.reduce((a, r) => a + r.planned, 0); return p ? (all.reduce((a, r) => a + r.actual, 0) / p) * 100 : null } },
    { key: "over", header: "Lines over", value: (r) => r.overLines, format: "int", total: "sum",
      cellClassName: (r) => (r.overLines ? "text-rose-700" : undefined) },
    { key: "prev", header: "Planned revenue", value: (r) => r.plannedRevenue, format: "money", total: "sum" },
    { key: "arev", header: "Actual revenue", value: (r) => r.actualRevenue, format: "money", total: "sum" },
  ], [])
  const lineCols = useMemo<GridColumn<LineRow>[]>(() => [
    { key: "line", header: "Budget line", value: (r) => r.label, primary: true,
      render: (r) => <span>{r.label}{r.notes ? <span className="block text-xs text-slate-500">{r.notes}</span> : null}</span> },
    { key: "planned", header: "Planned", value: (r) => r.planned, format: "money", total: (all) => all.filter((r) => !r.isRevenue).reduce((a, r) => a + r.planned, 0) },
    { key: "actual", header: "Actual", value: (r) => r.actual, format: "money", total: (all) => all.filter((r) => !r.isRevenue).reduce((a, r) => a + r.actual, 0) },
    { key: "left", header: "Left / (over)", value: (r) => r.left, format: "money", total: (all) => all.filter((r) => !r.isRevenue).reduce((a, r) => a + r.left, 0),
      cellClassName: (r) => (r.left < 0 ? "text-rose-700 font-semibold" : undefined) },
    { key: "used", header: "Used", value: (r) => r.usedPct, format: "pct", total: () => null },
  ], [])

  const pGrid = useReportGrid(projectCols, projectRows, { sort: { key: "left", dir: "asc" }, totalsLabel: `Total · ${projectRows.length} with a budget` })
  const lGrid = useReportGrid(lineCols, lineRows, { totalsLabel: "Total cost (revenue not included)" })

  const rowsForKpi = picked ? projectRows.filter((r) => r.projectId === picked.project.projectId) : projectRows
  const planned = rowsForKpi.reduce((a, r) => a + r.planned, 0)
  const actual = rowsForKpi.reduce((a, r) => a + r.actual, 0)
  const over = rowsForKpi.filter((r) => r.left < 0)

  const findings: Finding[] = []
  if (over.length) findings.push({ tone: "warn", text: <><b>{over.length === 1 ? over[0].label : `${over.length} projects`}</b> {over.length === 1 ? "is" : "are"} over budget by {fmt(-over.reduce((a, r) => a + r.left, 0))}.</> })
  const near = rowsForKpi.filter((r) => r.left >= 0 && (r.usedPct ?? 0) >= 90)
  if (near.length) findings.push({ tone: "info", text: <>{near.length} {near.length === 1 ? "project has" : "projects have"} used 90% or more of the budget.</> })
  const unapproved = rowsForKpi.filter((r) => !r.approved)
  if (unapproved.length) findings.push({ tone: "info", text: <>{unapproved.length} {unapproved.length === 1 ? "budget is" : "budgets are"} not approved yet, so {unapproved.length === 1 ? "it is" : "they are"} compared with the draft.</> })
  if (!picked && noBudget.length) findings.push({ tone: "info", text: <>{noBudget.length} {noBudget.length === 1 ? "project has" : "projects have"} no budget: {noBudget.slice(0, 3).map((l) => projectLabel(l.project)).join(", ")}{noBudget.length > 3 ? "…" : ""}.</> })

  const title = picked ? `Budget vs actual · ${projectLabel(picked.project)}` : "Budget vs actual"
  return (
    <GenericReportShell
      title="Budget vs actual"
      description="What each project planned to spend against what it has actually spent, line by line."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => { setStatus("open"); setBasis("committed"); setPick("all") }}
      filters={<>
        <FilterSelect id="bva-project" label="Project" value={pick} onChange={setPick}>
          <option value="all">All projects</option>
          {withBudget.map((l) => <option key={l.project.projectId} value={String(l.project.projectId)}>{projectLabel(l.project)}</option>)}
        </FilterSelect>
        <StatusFilter value={status} onChange={setStatus} />
        <FilterSelect id="bva-basis" label="Actual means" value={basis} onChange={(v) => setBasis(v as BudgetBasis)}>
          {(Object.keys(BASIS_LABEL) as BudgetBasis[]).map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}
        </FilterSelect>
      </>}
      filterSummary={{ Project: picked ? projectLabel(picked.project) : "", Status: status === "open" ? "Open" : status, "Actual means": BASIS_LABEL[basis] }}
      summary={<>
        <KpiTile label="Planned cost" value={fmt(planned)} hint={picked ? undefined : `${projectRows.length} with a budget`} />
        <KpiTile label="Actual cost" value={fmt(actual)} hint={BASIS_LABEL[basis]} />
        <KpiTile label="Left / (over)" value={fmt(planned - actual)} tone={planned - actual < 0 ? "bad" : "good"} hint={planned ? `${((actual / planned) * 100).toFixed(0)}% used` : undefined} />
        <KpiTile label="Over budget" value={String(over.length)} tone={over.length ? "bad" : undefined} hint={picked ? `${projectRows.find((r) => r.projectId === picked.project.projectId)?.overLines ?? 0} lines over` : "projects"} />
      </>}
      pdf={() => (picked ? lGrid : pGrid).pdf({
        title, recordLabel: picked ? "budget lines" : "projects", orientation: "landscape",
        summaryCards: [{ label: "Planned cost", value: fmt(planned) }, { label: "Actual cost", value: fmt(actual) }, { label: "Left / (over)", value: fmt(planned - actual), accent: planned - actual < 0 ? "rose" : "green" }],
      })}
      mobileCards={false}
    >
      {(rowsForKpi.length > 0 || findings.length > 0) && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            {picked
              ? <TopBars title="Spent against plan, by line" note="Red part = over"
                  data={lineRows.filter((r) => !r.isRevenue && (r.planned || r.actual)).map((r) => ({ label: r.label, value: Math.max(r.planned, r.actual), inner: r.actual > r.planned ? r.planned - r.actual : undefined, display: `${fmt(r.actual)} of ${fmt(r.planned)}` }))} />
              : <TopBars title="Left in each budget" note="Red = over budget"
                  data={[...projectRows].sort((a, b) => a.left - b.left).slice(0, 8).map((r) => ({ label: r.label, value: r.left, inner: r.left < 0 ? r.left : undefined, display: fmt(r.left) }))} />}
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every budget shown is within plan." }]} />
        </div>
      )}
      {picked
        ? <ReportGrid grid={lGrid} rowKey={(r) => r.category} rowClassName={(r) => (r.isRevenue ? "bg-slate-50 italic" : undefined)} empty="This budget has no lines." />
        : <ReportGrid grid={pGrid} rowKey={(r) => r.projectId} onRowClick={(r) => setPick(String(r.projectId))}
            empty={inScope.length ? "None of these projects has a budget yet. Add one on the project's Budget tab." : "No projects match these filters."} />}
    </GenericReportShell>
  )
}
