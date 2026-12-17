"use client"

// Closing Report: one row per daily closing, with its cash count and approval.
// Totals (tiles and the table's totals row) count APPROVED closings only, the
// same rule the headline figures always used, so the two cannot disagree.

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { getDailyClosings, type GenericDailyClosing } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

const approvedSum = (pick: (c: GenericDailyClosing) => number) =>
  (all: GenericDailyClosing[]) => all.filter((c) => c.status === "Approved").reduce((s, c) => s + (pick(c) ?? 0), 0)

function statusBadge(s: string) {
  const cls = s === "Approved" ? "bg-emerald-100 text-emerald-800" : s === "Submitted" ? "bg-blue-100 text-blue-800" : s === "Rejected" ? "bg-red-100 text-red-800" : "bg-slate-100 text-slate-700"
  return <Badge className={`${cls} hover:${cls}`}>{s}</Badge>
}

export default function GenericClosingReportPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [all, setAll] = useState<GenericDailyClosing[]>([])
  const [status, setStatus] = useState("ALL")
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    getDailyClosings()
      .then((rows) => { if (alive) setAll(rows) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to])

  const inPeriod = useMemo(() => all.filter((c) => {
    const d = c.closingDate.slice(0, 10)
    return (!range.from || d >= range.from) && (!range.to || d <= range.to)
  }), [all, range.from, range.to])
  const rows = useMemo(() => (status === "ALL" ? inPeriod : inPeriod.filter((c) => c.status === status)), [inPeriod, status])

  const totals = useMemo(() => {
    const approved = inPeriod.filter((c) => c.status === "Approved")
    const s = (f: (c: GenericDailyClosing) => number) => approved.reduce((t, c) => t + (f(c) ?? 0), 0)
    return {
      total: inPeriod.length, approved: approved.length,
      income: s((c) => c.totalSales), expenses: s((c) => c.totalExpenses),
      cashIn: s((c) => c.totalCashIn), cashOut: s((c) => c.totalCashOut),
      difference: s((c) => c.cashDifference),
      short: approved.filter((c) => (c.cashDifference ?? 0) !== 0).length,
      waiting: inPeriod.filter((c) => c.status === "Submitted").length,
    }
  }, [inPeriod])

  const columns = useMemo<GridColumn<GenericDailyClosing>[]>(() => [
    { key: "date", header: "Date", value: (c) => c.closingDate.slice(0, 10), primary: true, cellClassName: "whitespace-nowrap" },
    { key: "sales", header: "Sales", value: (c) => c.totalSales ?? 0, format: "money", total: approvedSum((c) => c.totalSales), cellClassName: "text-emerald-700" },
    { key: "expenses", header: "Expenses", value: (c) => c.totalExpenses ?? 0, format: "money", total: approvedSum((c) => c.totalExpenses), cellClassName: "text-red-600" },
    { key: "in", header: "Cash in", value: (c) => c.totalCashIn ?? 0, format: "money", total: approvedSum((c) => c.totalCashIn) },
    { key: "out", header: "Cash out", value: (c) => c.totalCashOut ?? 0, format: "money", total: approvedSum((c) => c.totalCashOut) },
    { key: "expected", header: "Expected", value: (c) => c.expectedCash ?? 0, format: "money" },
    { key: "counted", header: "Counted", value: (c) => c.actualCashCounted ?? 0, format: "money" },
    { key: "difference", header: "Difference", value: (c) => c.cashDifference ?? 0, format: "money", total: approvedSum((c) => c.cashDifference),
      cellClassName: (c) => (c.cashDifference !== 0 ? "text-red-600 font-medium" : "text-slate-500") },
    { key: "status", header: "Status", value: (c) => c.status, render: (c) => statusBadge(c.status) },
  ], [])

  const grid = useReportGrid(columns, rows, { sort: { key: "date", dir: "desc" }, totalsLabel: "Total · approved closings only" })
  const pg = usePagination(grid.rows)

  const findings: Finding[] = []
  if (totals.short > 0) findings.push({ tone: "warn", text: <>{totals.short} approved closing{totals.short === 1 ? "" : "s"} did not balance; the cash count was off by {fmt(totals.difference)} in total.</> })
  if (totals.waiting > 0) findings.push({ tone: "info", text: <>{totals.waiting} closing{totals.waiting === 1 ? " is" : "s are"} waiting for approval and {totals.waiting === 1 ? "is" : "are"} not in the totals yet.</> })

  return (
    <GenericReportShell
      title="Closing report"
      description="Every daily closing, with its cash count and approval status."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setStatus("ALL")}
      filters={
        <FilterSelect id="cr-status" label="Status" value={status} onChange={setStatus}>
          <option value="ALL">All statuses</option>
          <option value="Approved">Approved</option>
          <option value="Submitted">Waiting for approval</option>
          <option value="Draft">Draft</option>
          <option value="Rejected">Rejected</option>
        </FilterSelect>
      }
      filterSummary={{ Status: status === "ALL" ? "" : status }}
      summary={<>
        <KpiTile label="Closings approved" value={`${totals.approved} of ${totals.total}`} />
        <KpiTile label="Income" value={fmt(totals.income)} tone="good" />
        <KpiTile label="Expenses" value={fmt(totals.expenses)} tone="bad" />
        <KpiTile label="Cash in" value={fmt(totals.cashIn)} />
        <KpiTile label={totals.short > 0 ? `Cash difference (${totals.short} day${totals.short === 1 ? "" : "s"})` : "Cash difference"}
          value={fmt(totals.difference)} tone={totals.difference !== 0 ? "bad" : undefined} />
      </>}
      pdf={() => grid.pdf({
        title: "Closing report",
        filename: "generic-closing-report",
        recordLabel: "closings",
        summaryCards: [
          { label: "Closings approved", value: `${totals.approved} of ${totals.total}` },
          { label: "Income", value: fmt(totals.income), accent: "green" },
          { label: "Expenses", value: fmt(totals.expenses), accent: "rose" },
          { label: "Cash difference", value: fmt(totals.difference), note: totals.short > 0 ? `${totals.short} day(s) did not balance` : undefined, accent: totals.difference !== 0 ? "rose" : undefined },
        ],
      })}
      mobileCards={false}
    >
      {findings.length > 0 && <div className="mb-4 print:hidden"><Findings items={findings} /></div>}
      <ReportGrid grid={{ ...grid, rows: pg.pageItems }} rowKey={(c) => c.genericDailyClosingId} empty="No closings in this period." />
      {rows.length > 0 && <DataPagination {...pg.paginationProps} className="px-1 pt-3" />}
    </GenericReportShell>
  )
}
