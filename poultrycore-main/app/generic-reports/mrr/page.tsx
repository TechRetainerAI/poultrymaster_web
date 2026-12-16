"use client"

// Report 2: monthly recurring revenue.
//
// The one thing this page has to make obvious is that the columns reconcile:
//
//   last month's active - what it lost + what this month gained = this month's active
//
// A subscription counts in the month it was cancelled -- the money was earned
// -- and drops out of the next, which is the month its loss is reported in.
//
// Expansion and contraction are shown as "not tracked" rather than as 0.00.
// There is no history of what a subscription used to cost, so the honest answer
// is that the system cannot tell, not that the number happens to be zero.

import { useEffect, useMemo, useState } from "react"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { getMrrReport, type GenericMrrRow } from "@/lib/api/generic-reports"
import { fmtMonth, trailingMonthsRange } from "@/components/generic/report-shell"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { TopBars, useReportRange } from "@/components/generic/reports/report-parts"
import { useFmt } from "@/lib/currency"

const initialRange = () => { const r = trailingMonthsRange(12); return { from: r.fromDate, to: r.toDate } }

export default function MrrReportPage() {
  const fmt = useFmt()
  const { labels } = useGenericModules()
  const range = useReportRange(initialRange())
  const [rows, setRows] = useState<GenericMrrRow[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    getMrrReport(range.from, range.to)
      .then((d) => { if (alive) setRows(d ?? []) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to])

  const latest = rows.length ? rows[rows.length - 1] : null
  const first = rows.length ? rows[0] : null
  const growth = latest && first && first.activeMrr > 0
    ? ((latest.activeMrr - first.activeMrr) / first.activeMrr) * 100
    : null

  const columns = useMemo<GridColumn<GenericMrrRow>[]>(() => [
    { key: "m", header: "Month", value: (r) => r.monthStart?.slice(0, 7), render: (r) => fmtMonth(r.monthStart), primary: true },
    // Active MRR and active count are month-end levels: never added up.
    { key: "a", header: "Active MRR", value: (r) => r.activeMrr, format: "money" },
    { key: "ac", header: "Active", value: (r) => r.activeCount, format: "int" },
    { key: "n", header: "New MRR", value: (r) => r.newMrr, format: "money", total: "sum", cellClassName: "text-emerald-700",
      render: (r) => (r.newMrr ? `+${fmt(r.newMrr)}` : "—") },
    { key: "l", header: "Lost MRR", value: (r) => r.lostMrr, format: "money", total: "sum", cellClassName: "text-rose-600",
      render: (r) => (r.lostMrr ? `-${fmt(r.lostMrr)}` : "—") },
    { key: "net", header: "Net change", value: (r) => r.netMrrChange, format: "money", total: "sum",
      cellClassName: (r) => (r.netMrrChange > 0 ? "text-emerald-700" : r.netMrrChange < 0 ? "text-rose-600" : undefined),
      render: (r) => `${r.netMrrChange > 0 ? "+" : ""}${fmt(r.netMrrChange)}` },
    { key: "e", header: "Expansion", value: () => "not tracked", noSort: true, cellClassName: "text-slate-400" },
    { key: "c", header: "Contraction", value: () => "not tracked", noSort: true, cellClassName: "text-slate-400" },
  ], [fmt])

  const grid = useReportGrid(columns, rows, { sort: { key: "m", dir: "asc" }, totalsLabel: `Total · ${rows.length} months` })

  return (
    <GenericReportShell
      title="Monthly recurring revenue"
      description="Active, new and lost MRR month by month. Every figure is the same month grid the dashboard's MRR card uses."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      summary={<>
        <KpiTile label="MRR now" value={fmt(latest?.activeMrr ?? 0)} hint={latest ? fmtMonth(latest.monthStart) : undefined} tone="good"
          change={growth} />
        <KpiTile label={`Active ${labels.subscriptionPlural.toLowerCase()}`} value={(latest?.activeCount ?? 0).toLocaleString()} />
        <KpiTile label="New this month" value={fmt(latest?.newMrr ?? 0)} hint={`${latest?.newCount ?? 0} added`} />
        <KpiTile label="Lost this month" value={fmt(latest?.lostMrr ?? 0)} hint={`${latest?.lostCount ?? 0} ended`}
          tone={(latest?.lostMrr ?? 0) > 0 ? "bad" : undefined} />
      </>}
      pdf={() => grid.pdf({
        title: "Monthly recurring revenue",
        recordLabel: "months",
        summaryCards: [
          { label: "MRR now", value: fmt(latest?.activeMrr ?? 0), accent: "green" },
          { label: `Active ${labels.subscriptionPlural.toLowerCase()}`, value: String(latest?.activeCount ?? 0) },
          { label: "New this month", value: fmt(latest?.newMrr ?? 0) },
          { label: "Lost this month", value: fmt(latest?.lostMrr ?? 0), accent: (latest?.lostMrr ?? 0) > 0 ? "rose" : undefined },
        ],
      })}
      mobileCards={false}
    >
      {growth !== null && (
        <p className="text-sm text-slate-600 mb-4">
          MRR moved from {fmt(first!.activeMrr)} in {fmtMonth(first!.monthStart)} to{" "}
          {fmt(latest!.activeMrr)} in {fmtMonth(latest!.monthStart)}:{" "}
          <span className={growth >= 0 ? "text-emerald-700 font-medium" : "text-rose-600 font-medium"}>
            {growth >= 0 ? "+" : ""}{growth.toFixed(1)}%
          </span>. (The change shown under &ldquo;MRR now&rdquo; is against the first month in the range.)
        </p>
      )}

      {rows.length > 0 && (
        <div className="mb-4 print:hidden">
          <TopBars title="Active MRR by month" note="Bar = active MRR at the end of the month"
            data={rows.map((r) => ({ label: fmtMonth(r.monthStart), value: r.activeMrr, display: fmt(r.activeMrr) }))} />
        </div>
      )}

      <ReportGrid grid={grid} rowKey={(r) => r.monthStart} empty="No months in this range." />

      <p className="text-xs text-slate-500 mt-3 max-w-3xl">
        Expansion and contraction MRR need a history of what each {labels.subscription.toLowerCase()} used to
        cost. This system keeps one current amount per {labels.subscription.toLowerCase()} and overwrites it, so a plan
        that went from 50 to 80 in March cannot be told apart from one that was always 80. The columns are
        left blank rather than filled with a guess.
      </p>
    </GenericReportShell>
  )
}
