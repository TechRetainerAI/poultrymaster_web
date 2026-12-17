"use client"

// Cash flow (cash summary): money in and out of every cash account over the
// period, each account's balance now, and the same period before for
// comparison. One call to getCashSummaryReport per period.

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, Findings, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getCashSummaryReport, type GenericCashSummaryReport } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

type Row = GenericCashSummaryReport["accounts"][number]

export default function CashSummaryPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [report, setReport] = useState<GenericCashSummaryReport | null>(null)
  const [before, setBefore] = useState<GenericCashSummaryReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getCashSummaryReport(range.from, range.to),
      prev ? getCashSummaryReport(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([now, then]) => { if (alive) { setReport(now); setBefore(then) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const accounts = report?.accounts ?? []
  const cashIn = accounts.reduce((s, a) => s + a.periodCashIn, 0)
  const cashOut = accounts.reduce((s, a) => s + a.periodCashOut, 0)
  const bIn = before ? before.accounts.reduce((s, a) => s + a.periodCashIn, 0) : null
  const bOut = before ? before.accounts.reduce((s, a) => s + a.periodCashOut, 0) : null

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "account", header: "Account", value: (a) => a.accountName, primary: true },
    { key: "type", header: "Type", value: (a) => a.accountType, cellClassName: "text-xs text-slate-500" },
    { key: "in", header: "Money in", value: (a) => a.periodCashIn, format: "money", total: "sum", cellClassName: "text-emerald-700" },
    { key: "out", header: "Money out", value: (a) => a.periodCashOut, format: "money", total: "sum", cellClassName: "text-rose-700" },
    { key: "net", header: "Net", value: (a) => a.periodCashIn - a.periodCashOut, format: "money", total: "sum",
      cellClassName: (a) => (a.periodCashIn - a.periodCashOut < 0 ? "text-rose-700 font-semibold" : "font-semibold") },
    // Each account's balance now; the total of these is the cash at hand.
    { key: "balance", header: "Balance now", value: (a) => a.currentBalance, format: "money", total: "sum",
      cellClassName: (a) => (a.currentBalance < 0 ? "text-rose-700 font-semibold" : "font-semibold") },
    { key: "status", header: "Status", value: (a) => (a.isActive ? "Active" : "Inactive"),
      render: (a) => a.isActive
        ? <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Active</Badge>
        : <Badge variant="secondary">Inactive</Badge> },
  ], [])

  const grid = useReportGrid(columns, accounts, { sort: { key: "balance", dir: "desc" }, totalsLabel: `Total · ${accounts.length} accounts` })

  const findings: Finding[] = []
  const negative = accounts.filter((a) => a.currentBalance < 0)
  if (negative.length) findings.push({ tone: "warn", text: <>{negative.map((a) => a.accountName).join(", ")} {negative.length === 1 ? "is" : "are"} below zero.</> })
  if (cashOut > cashIn && cashIn + cashOut > 0) findings.push({ tone: "warn", text: <>More money went out than came in this period ({fmt(cashOut - cashIn)} more).</> })
  const idle = accounts.filter((a) => a.isActive && a.periodCashIn === 0 && a.periodCashOut === 0)
  if (idle.length && accounts.length > 1) findings.push({ tone: "info", text: <>{idle.length} active account{idle.length === 1 ? "" : "s"} had no movement this period.</> })

  return (
    <GenericReportShell
      title="Cash flow"
      description="Money in, money out and the balance now of every cash account."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setCompare("previous")}
      filters={<CompareSelect value={compare} onChange={setCompare} />}
      filterSummary={{ "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Cash at hand now" value={fmt(report?.totalCashAtHand ?? 0)} hint="All accounts, today" />
        <KpiTile label="Money in" value={fmt(cashIn)} change={prev ? pctChange(cashIn, bIn) : undefined} />
        <KpiTile label="Money out" value={fmt(cashOut)} change={prev ? pctChange(cashOut, bOut) : undefined} upIsGood={false} />
        <KpiTile label="Net for the period" value={fmt(cashIn - cashOut)} tone={cashIn - cashOut < 0 ? "bad" : "good"} />
      </>}
      pdf={() => grid.pdf({
        title: "Cash flow",
        filename: "cash-flow",
        recordLabel: "accounts",
        summaryCards: [
          { label: "Cash at hand now", value: fmt(report?.totalCashAtHand ?? 0) },
          { label: "Money in", value: fmt(cashIn), accent: "green" },
          { label: "Money out", value: fmt(cashOut), accent: "rose" },
          { label: "Net for the period", value: fmt(cashIn - cashOut) },
        ],
      })}
    >
      {findings.length > 0 && <div className="mb-4 print:hidden"><Findings items={findings} /></div>}
      <ReportGrid grid={grid} rowKey={(a) => a.genericCashAccountId} empty="No cash accounts yet." />
    </GenericReportShell>
  )
}
