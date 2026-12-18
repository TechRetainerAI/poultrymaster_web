"use client"

// Project cash flow: money in and out for each project and General, month by
// month. Rows come from spgenericproject_cashflow (scope "all"): each cash
// movement already carries the project's share, so the months add up to the
// company's own cash movement and nothing is counted twice.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, TopBars, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { projectLabel } from "@/components/generic/reports/project-filters"
import { fmtMonth } from "@/components/generic/report-shell"
import { getProjectOptions, getScopedCashFlow, type ProjectCashFlow, type ProjectOption } from "@/lib/api/generic-projects"
import { useFmt } from "@/lib/currency"

type Show = "net" | "in" | "out"
const SHOW_LABEL: Record<Show, string> = { net: "Net (in minus out)", in: "Money in", out: "Money out" }

type Row = { key: string; projectId: number | null; label: string; months: Record<string, { in: number; out: number }>; in: number; out: number }

/** First day of the month six months back, to today: a cash flow needs more than one month to show a trend. */
function sixMonths() {
  const now = new Date()
  const from = new Date(now.getFullYear(), now.getMonth() - 5, 1)
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  return { from: iso(from), to: iso(now) }
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7))
  const ey = Number(to.slice(0, 4)), em = Number(to.slice(5, 7))
  while ((y < ey || (y === ey && m <= em)) && out.length < 36) {
    out.push(`${y}-${String(m).padStart(2, "0")}`)
    m++; if (m > 12) { m = 1; y++ }
  }
  return out
}

export default function ProjectCashFlowPage() {
  const fmt = useFmt()
  const range = useReportRange(sixMonths())
  const [show, setShow] = useState<Show>("net")
  const [withGeneral, setWithGeneral] = useState(true)
  const [cash, setCash] = useState<ProjectCashFlow | null>(null)
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([getScopedCashFlow("all", { fromDate: range.from, toDate: range.to }), getProjectOptions(true)])
      .then(([c, p]) => { if (alive) { setCash(c); setProjects(p) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to])

  const months = useMemo(() => monthsBetween(range.from, range.to), [range.from, range.to])
  const allRows = useMemo<Row[]>(() => {
    const names = new Map(projects.map((p) => [p.projectId, projectLabel(p)]))
    const by = new Map<string, Row>()
    for (const r of cash?.rows ?? []) {
      const key = r.projectId == null ? "general" : String(r.projectId)
      let row = by.get(key)
      if (!row) {
        row = { key, projectId: r.projectId, label: r.projectId == null ? "General company activity" : names.get(r.projectId) ?? `Project #${r.projectId}`, months: {}, in: 0, out: 0 }
        by.set(key, row)
      }
      const m = r.date.slice(0, 7)
      const cell = (row.months[m] ??= { in: 0, out: 0 })
      if (r.amount >= 0) { cell.in += r.amount; row.in += r.amount } else { cell.out -= r.amount; row.out -= r.amount }
    }
    return [...by.values()]
  }, [cash, projects])
  const rows = useMemo(() => (withGeneral ? allRows : allRows.filter((r) => r.projectId != null)), [allRows, withGeneral])

  const pick = (c: { in: number; out: number } | undefined) => (!c ? 0 : show === "in" ? c.in : show === "out" ? c.out : c.in - c.out)
  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "project", header: "Project / contract", value: (r) => r.label, primary: true,
      render: (r) => r.projectId == null
        ? <span className="italic text-slate-600">{r.label}</span>
        : <Link href={`/generic-projects/${r.projectId}?tab=cash`} className="font-medium text-slate-900 hover:text-emerald-700 hover:underline">{r.label}</Link> },
    ...months.map<GridColumn<Row>>((m) => ({
      key: m, header: fmtMonth(`${m}-01`), value: (r) => pick(r.months[m]), format: "money", total: "sum",
      cellClassName: (r) => (show === "net" && pick(r.months[m]) < 0 ? "text-rose-700" : undefined),
    })),
    { key: "total", header: show === "net" ? "Net" : "Total", value: (r) => pick(r), format: "money", total: "sum",
      cellClassName: (r) => (show === "net" ? (pick(r) < 0 ? "text-rose-700 font-semibold" : "text-emerald-700 font-semibold") : "font-semibold") },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [months, show])
  const grid = useReportGrid(columns, rows, { sort: { key: "total", dir: show === "out" ? "desc" : "asc" }, totalsLabel: "All shown" })

  const projectOnly = allRows.filter((r) => r.projectId != null)
  const inSum = rows.reduce((a, r) => a + r.in, 0)
  const outSum = rows.reduce((a, r) => a + r.out, 0)
  const tied = projectOnly.filter((r) => r.in - r.out < 0)

  const findings: Finding[] = []
  if (tied.length) {
    const worst = [...tied].sort((a, b) => (a.in - a.out) - (b.in - b.out))[0]
    findings.push({ tone: "warn", text: <>{tied.length} {tied.length === 1 ? "project has" : "projects have"} paid out more than came in, together {fmt(tied.reduce((a, r) => a + r.in - r.out, 0))}. Most: <b>{worst.label}</b> ({fmt(worst.in - worst.out)}).</> })
  }
  const quiet = projectOnly.filter((r) => months.length > 1 && !r.months[months[months.length - 1]] && !r.months[months[months.length - 2]])
  if (quiet.length) findings.push({ tone: "info", text: <>{quiet.length} {quiet.length === 1 ? "project has" : "projects have"} had no money in or out in the last two months.</> })
  const general = allRows.find((r) => r.projectId == null)
  if (general && inSum + outSum > 0) findings.push({ tone: "info", text: <>General company activity (not tied to a project) moved {fmt(general.in + general.out)} of the {fmt(allRows.reduce((a, r) => a + r.in + r.out, 0))} that went in and out.</> })

  return (
    <GenericReportShell
      title="Project cash flow"
      description="Money in and out for each project and contract, month by month."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { const r = sixMonths(); range.setFrom(r.from); range.setTo(r.to); setShow("net"); setWithGeneral(true) }}
      filters={<>
        <FilterSelect id="pcf-show" label="Show" value={show} onChange={(v) => setShow(v as Show)}>
          {(Object.keys(SHOW_LABEL) as Show[]).map((s) => <option key={s} value={s}>{SHOW_LABEL[s]}</option>)}
        </FilterSelect>
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={withGeneral} onChange={(e) => setWithGeneral(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
          Show General
        </label>
        {months.length >= 36 && <span className="text-xs text-amber-700">Showing the first 36 months; pick a shorter period.</span>}
      </>}
      filterSummary={{ Show: SHOW_LABEL[show] }}
      summary={<>
        <KpiTile label="Money in" value={fmt(inSum)} tone="good" />
        <KpiTile label="Money out" value={fmt(outSum)} />
        <KpiTile label="Net" value={fmt(inSum - outSum)} tone={inSum - outSum < 0 ? "bad" : "good"} />
        <KpiTile label="Projects paying out more" value={String(tied.length)} tone={tied.length ? "bad" : undefined} hint={tied.length ? fmt(tied.reduce((a, r) => a + r.in - r.out, 0)) : "None"} />
      </>}
      pdf={() => grid.pdf({
        title: `Project cash flow · ${SHOW_LABEL[show]}`, recordLabel: "projects", orientation: "landscape",
        summaryCards: [{ label: "Money in", value: fmt(inSum), accent: "green" }, { label: "Money out", value: fmt(outSum) }, { label: "Net", value: fmt(inSum - outSum), accent: inSum - outSum < 0 ? "rose" : "green" }],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Net cash by project" note="Red = paid out more than came in"
              data={[...projectOnly].sort((a, b) => Math.abs(b.in - b.out) - Math.abs(a.in - a.out)).slice(0, 8)
                .map((r) => ({ label: r.label, value: r.in - r.out, inner: r.in - r.out < 0 ? r.in - r.out : undefined, display: fmt(r.in - r.out) }))}
              empty="No project money moved in this period." />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every project took in more than it paid out." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.key} rowClassName={(r) => (r.projectId == null ? "bg-slate-50" : undefined)}
        empty="No money moved in or out in this period." />
    </GenericReportShell>
  )
}
