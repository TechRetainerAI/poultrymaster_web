"use client"

// Project profitability: every project and contract side by side, with General
// (work not tied to a project), from income down to net profit. Same figures as
// each project's own P&L tab (spgenericproject_compare); the reconciliation line
// proves projects + General = the company's own books, so nothing is counted twice.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { CheckCircle2, AlertTriangle } from "lucide-react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { KindFilter, StatusFilter, WholeLifeToggle, projectLabel, statusMatches } from "@/components/generic/reports/project-filters"
import { compareProjects, reconcileProjects, statusLabel, type ProjectSummary, type ReconcileResult } from "@/lib/api/generic-projects"
import { useFmt } from "@/lib/currency"

type Row = ProjectSummary & { isGeneral?: boolean }

export default function ProjectProfitabilityPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [wholeLife, setWholeLife] = useState(true)
  const [status, setStatus] = useState("open")
  const [kind, setKind] = useState("all")
  const [withGeneral, setWithGeneral] = useState(true)
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [general, setGeneral] = useState<ProjectSummary | null>(null)
  const [rec, setRec] = useState<ReconcileResult | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const from = wholeLife ? undefined : range.from
  const to = wholeLife ? undefined : range.to
  useEffect(() => {
    if (from && to && from > to) return
    let alive = true
    setBusy(true); setError(null)
    const r = { fromDate: from, toDate: to }
    Promise.all([compareProjects(null, r), reconcileProjects(r).catch(() => null)])
      .then(([c, x]) => { if (alive) { setProjects(c.projects ?? []); setGeneral(c.general); setRec(x) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [from, to])

  const shown = useMemo(
    () => projects.filter((p) => statusMatches(status, p.status) && (kind === "all" || p.kind === kind)),
    [projects, status, kind],
  )
  const rows = useMemo<Row[]>(
    () => (withGeneral && general && kind === "all" && status === "open" ? [...shown, { ...general, name: "General company activity", isGeneral: true }] : shown),
    [shown, general, withGeneral, kind, status],
  )

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "project", header: "Project / contract", value: (r) => (r.isGeneral ? "General company activity" : projectLabel(r)), primary: true,
      render: (r) => r.isGeneral
        ? <span className="italic text-slate-600">General company activity</span>
        : <Link href={`/generic-projects/${r.projectId}`} className="font-medium text-slate-900 hover:text-emerald-700 hover:underline">
            {projectLabel(r)}
            <span className="block text-xs font-normal text-slate-500">{r.kind ?? ""}{r.status ? ` · ${statusLabel(r.status)}` : ""}{r.customerName ? ` · ${r.customerName}` : ""}</span>
          </Link> },
    { key: "revenue", header: "Revenue", value: (r) => r.revenue, format: "money", total: "sum" },
    { key: "cogs", header: "Cost of goods", value: (r) => r.costOfGoodsSold, format: "money", total: "sum" },
    { key: "direct", header: "Direct costs", value: (r) => r.directCosts, format: "money", total: "sum" },
    { key: "gross", header: "Gross profit", value: (r) => r.grossProfit, format: "money", total: "sum" },
    { key: "opex", header: "Running costs", value: (r) => r.operatingExpenses + r.allocatedOverhead, format: "money", total: "sum" },
    { key: "other", header: "Depreciation & finance", value: (r) => r.depreciation + r.financingCosts, format: "money", total: "sum" },
    { key: "net", header: "Net profit", value: (r) => r.netProfit, format: "money", total: "sum",
      cellClassName: (r) => (r.netProfit < 0 ? "text-rose-700 font-semibold" : "text-emerald-700 font-semibold") },
    { key: "margin", header: "Margin", value: (r) => r.profitMarginPercent, format: "pct",
      total: (all) => { const rev = all.reduce((a, r) => a + r.revenue, 0); return rev ? (all.reduce((a, r) => a + r.netProfit, 0) / rev) * 100 : null } },
  ], [])

  const grid = useReportGrid(columns, rows, { sort: { key: "net", dir: "desc" }, totalsLabel: `Total · ${shown.length} ${shown.length === 1 ? "project" : "projects"}${rows.length > shown.length ? " + General" : ""}` })

  const revenue = shown.reduce((a, r) => a + r.revenue, 0)
  const net = shown.reduce((a, r) => a + r.netProfit, 0)
  const losing = shown.filter((r) => r.netProfit < 0)
  const best = [...shown].sort((a, b) => b.netProfit - a.netProfit)[0]

  const findings: Finding[] = []
  if (losing.length) findings.push({ tone: "warn", text: <><b>{losing.length === 1 ? projectLabel(losing[0]) : `${losing.length} projects`}</b> {losing.length === 1 ? "is" : "are"} losing money ({fmt(losing.reduce((a, r) => a + r.netProfit, 0))} together).</> })
  const noIncome = shown.filter((r) => r.revenue === 0 && r.totalCosts > 0)
  if (noIncome.length) findings.push({ tone: "info", text: <>{noIncome.length} {noIncome.length === 1 ? "project has" : "projects have"} costs but no income yet.</> })
  const warned = shown.filter((r) => (r.warnings ?? []).length > 0)
  if (warned.length) findings.push({ tone: "info", text: <>{warned.length} {warned.length === 1 ? "project has" : "projects have"} a warning on its own page: {warned.slice(0, 3).map(projectLabel).join(", ")}{warned.length > 3 ? "…" : ""}.</> })
  if (general && general.netProfit < 0 && revenue > 0) findings.push({ tone: "info", text: <>General company activity (work not tied to a project) shows a loss of {fmt(general.netProfit)}: costs no project carries.</> })

  return (
    <GenericReportShell
      title="Project profitability"
      description="Every project and contract from income down to net profit, with General company activity alongside."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...(wholeLife ? {} : range.shellProps)}
      onClearFilters={() => { setWholeLife(true); setStatus("open"); setKind("all"); setWithGeneral(true) }}
      filters={<>
        <WholeLifeToggle value={wholeLife} onChange={setWholeLife} />
        <StatusFilter value={status} onChange={setStatus} />
        <KindFilter value={kind} onChange={setKind} />
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={withGeneral} onChange={(e) => setWithGeneral(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
          Show General
        </label>
      </>}
      filterSummary={{ Period: wholeLife ? "Whole life of each project" : "", Status: status === "open" ? "Open" : status, Kind: kind === "all" ? "" : kind }}
      summary={<>
        <KpiTile label="Project revenue" value={fmt(revenue)} hint={`${shown.length} ${shown.length === 1 ? "project" : "projects"}`} />
        <KpiTile label="Project net profit" value={fmt(net)} tone={net < 0 ? "bad" : "good"} hint={revenue ? `${((net / revenue) * 100).toFixed(1)}% of revenue` : undefined} />
        <KpiTile label="Most profitable" value={best ? fmt(best.netProfit) : "—"} hint={best ? projectLabel(best) : undefined} />
        <KpiTile label="Losing money" value={String(losing.length)} tone={losing.length ? "bad" : undefined} hint={losing.length ? fmt(losing.reduce((a, r) => a + r.netProfit, 0)) : "None"} />
      </>}
      pdf={() => grid.pdf({
        title: "Project profitability",
        recordLabel: "projects",
        orientation: "landscape",
        summaryCards: [
          { label: "Project revenue", value: fmt(revenue) },
          { label: "Project net profit", value: fmt(net), accent: net < 0 ? "rose" : "green" },
          { label: "Losing money", value: String(losing.length) },
        ],
      })}
      mobileCards={false}
    >
      {shown.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Net profit by project" note="Red = loss"
              data={[...shown].sort((a, b) => Math.abs(b.netProfit) - Math.abs(a.netProfit)).slice(0, 8)
                .map((r) => ({ label: projectLabel(r), value: r.netProfit, inner: r.netProfit < 0 ? r.netProfit : undefined, display: fmt(r.netProfit) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every project shown is making money." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r, i) => (r.isGeneral ? "general" : r.projectId ?? i)}
        rowClassName={(r) => (r.isGeneral ? "bg-slate-50" : undefined)}
        empty="No projects match these filters." />
      {rec && (
        <div className={`mt-4 flex items-start gap-2 rounded-lg border p-3 text-sm ${rec.balanced ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"}`}>
          {rec.balanced ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
          <div>
            {rec.balanced
              ? "Checked: all projects plus General add up exactly to the company's own figures, so nothing is counted twice."
              : "Projects plus General do not add up to the company's own figures. Open Compare projects for the line that differs."}
            {" "}Company cash movement: {fmt(rec.cash.company)} = projects {fmt(rec.cash.projects)} + General {fmt(rec.cash.general)}.
          </div>
        </div>
      )}
    </GenericReportShell>
  )
}
