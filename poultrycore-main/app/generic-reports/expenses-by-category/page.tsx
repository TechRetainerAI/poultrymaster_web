"use client"

// Report 5: the expense report.
//
// Three cuts of the same spending from one request -- by category, by
// supplier, and month by month -- plus the same period before it for
// comparison. The ROUTE is unchanged on purpose: it is linked from the
// dashboard, the reports home and anyone's bookmarks.
//
// The category cut still comes from spgenericreport_expensesbycategory (037).

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { fmtMonth } from "@/components/generic/report-shell"
import { getExpenseReport, type GenericExpenseReport } from "@/lib/api/generic-reports"
import { useFmt } from "@/lib/currency"

type Cat = GenericExpenseReport["byCategory"][number]
type Sup = GenericExpenseReport["bySupplier"][number]
type Month = GenericExpenseReport["trend"][number]

const pct = (part: number, whole: number) => (whole > 0 ? (part * 100) / whole : null)

export default function ExpenseReportPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [data, setData] = useState<GenericExpenseReport | null>(null)
  const [before, setBefore] = useState<GenericExpenseReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getExpenseReport(range.from, range.to),
      prev ? getExpenseReport(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([now, then]) => { if (alive) { setData(now); setBefore(then) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const byCategory = data?.byCategory ?? []
  const bySupplier = data?.bySupplier ?? []
  const trend = data?.trend ?? []
  const total = byCategory.reduce((s, r) => s + r.totalAmount, 0)
  const count = byCategory.reduce((s, r) => s + r.expenseCount, 0)
  const outstanding = bySupplier.reduce((s, r) => s + r.outstanding, 0)
  const recurring = trend.reduce((s, r) => s + r.recurringAmount, 0)
  const bTotal = before ? before.byCategory.reduce((s, r) => s + r.totalAmount, 0) : null

  const catCols = useMemo<GridColumn<Cat>[]>(() => [
    { key: "category", header: "Category", value: (r) => r.categoryName, primary: true },
    { key: "count", header: "Expenses", value: (r) => r.expenseCount, format: "int", total: "sum" },
    { key: "amount", header: "Amount", value: (r) => r.totalAmount, format: "money", total: "sum", cellClassName: "font-medium" },
    { key: "share", header: "Share of spend", value: (r) => pct(r.totalAmount, total), format: "pct",
      total: (all) => (all.length ? 100 : null),
      render: (r) => {
        const p = pct(r.totalAmount, total)
        return (
          <span className="inline-flex items-center gap-2 justify-end">
            <span className="hidden sm:block h-1.5 w-16 bg-slate-100 rounded">
              <span className="block h-1.5 bg-amber-500 rounded" style={{ width: `${Math.min(p ?? 0, 100)}%` }} />
            </span>
            {p === null ? "—" : `${p.toFixed(1)}%`}
          </span>
        )
      } },
  ], [total])

  const supCols = useMemo<GridColumn<Sup>[]>(() => [
    // Expenses with no supplier -- petrol, tips, one-off cash costs -- are a
    // real group and get their own row rather than vanishing.
    { key: "supplier", header: "Supplier", value: (r) => r.supplierName, primary: true,
      render: (r) => (r.genericSupplierId ? r.supplierName : <span className="text-slate-500">{r.supplierName}</span>) },
    { key: "count", header: "Expenses", value: (r) => r.expenseCount, format: "int", total: "sum" },
    { key: "billed", header: "Billed", value: (r) => r.totalAmount, format: "money", total: "sum" },
    { key: "paid", header: "Paid", value: (r) => r.amountPaid, format: "money", total: "sum" },
    { key: "outstanding", header: "Still unpaid", value: (r) => r.outstanding, format: "money", total: "sum",
      cellClassName: (r) => (r.outstanding > 0 ? "text-rose-600 font-medium" : "text-slate-400") },
  ], [])

  const monthCols = useMemo<GridColumn<Month>[]>(() => [
    { key: "month", header: "Month", value: (r) => r.monthStart, render: (r) => fmtMonth(r.monthStart), primary: true },
    { key: "count", header: "Expenses", value: (r) => r.expenseCount, format: "int", total: "sum" },
    { key: "total", header: "Total", value: (r) => r.totalAmount, format: "money", total: "sum", cellClassName: "font-medium" },
    { key: "recurring", header: "Of which recurring", value: (r) => r.recurringAmount || null, format: "money", total: "sum" },
    // Staff payments post their own expense, so this column is a breakdown of
    // the same money, not an addition to it.
    { key: "staff", header: "Paid to people", value: (r) => r.staffAmount || null, format: "money", total: "sum" },
  ], [])

  const catGrid = useReportGrid(catCols, byCategory, { sort: { key: "amount", dir: "desc" }, totalsLabel: `Total · ${byCategory.length} categories` })
  const supGrid = useReportGrid(supCols, bySupplier, { sort: { key: "billed", dir: "desc" }, totalsLabel: `Total · ${bySupplier.length} suppliers` })
  const monthGrid = useReportGrid(monthCols, trend, { sort: { key: "month", dir: "asc" }, totalsLabel: `Total · ${trend.length} months` })

  const top = [...byCategory].sort((a, b) => b.totalAmount - a.totalAmount).slice(0, 8)

  const findings: Finding[] = []
  if (top[0] && total > 0) {
    const share = (top[0].totalAmount * 100) / total
    if (share >= 40) findings.push({ tone: "info", text: <><b>{top[0].categoryName}</b> took {share.toFixed(0)}% of all spending this period.</> })
  }
  if (outstanding > 0) {
    const owed = bySupplier.filter((s) => s.outstanding > 0).length
    findings.push({ tone: "warn", text: <>{fmt(outstanding)} of these bills is still unpaid, across {owed} supplier{owed === 1 ? "" : "s"}.</> })
  }
  if (before && bTotal) {
    const grew = byCategory
      .map((c) => ({ c, was: before.byCategory.find((b) => b.categoryName === c.categoryName)?.totalAmount ?? 0 }))
      .filter((x) => x.was > 0 && x.c.totalAmount >= x.was * 1.5 && x.c.totalAmount - x.was >= total * 0.05)
      .sort((a, b) => (b.c.totalAmount - b.was) - (a.c.totalAmount - a.was))[0]
    if (grew) findings.push({ tone: "warn", text: <><b>{grew.c.categoryName}</b> rose from {fmt(grew.was)} to {fmt(grew.c.totalAmount)} compared with the period before.</> })
  }
  if (total > 0 && recurring / total >= 0.5) findings.push({ tone: "info", text: <>Recurring bills make up {((recurring * 100) / total).toFixed(0)}% of spending.</> })

  return (
    <GenericReportShell
      title="Expense report"
      description="Where the money went: by category, by supplier, and month by month."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setCompare("previous")}
      filters={<CompareSelect value={compare} onChange={setCompare} />}
      filterSummary={{ "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Total spent" value={fmt(total)} change={prev ? pctChange(total, bTotal) : undefined} upIsGood={false}
          hint={`${count} expense${count === 1 ? "" : "s"}`} />
        <KpiTile label="Still unpaid" value={fmt(outstanding)} tone={outstanding > 0 ? "bad" : undefined} hint="Bills with a balance" />
        <KpiTile label="From recurring bills" value={fmt(recurring)} hint={total > 0 ? `${((recurring * 100) / total).toFixed(1)}% of spending` : undefined} />
        <KpiTile label="Categories used" value={String(byCategory.length)} />
      </>}
      pdf={() => catGrid.pdf({
        title: "Expense report",
        filename: "expense-report",
        recordLabel: "categories",
        summaryCards: [
          { label: "Total spent", value: fmt(total) },
          { label: "Still unpaid", value: fmt(outstanding), accent: outstanding > 0 ? "rose" : undefined },
          { label: "From recurring bills", value: fmt(recurring) },
          { label: "Categories used", value: String(byCategory.length) },
        ],
      })}
      mobileCards={false}
    >
      <div className="space-y-4">
        {byCategory.length > 0 && (
          <div className="grid gap-4 lg:grid-cols-3 print:hidden">
            <div className="lg:col-span-2">
              <TopBars title="Biggest spending categories" data={top.map((r) => ({ label: r.categoryName, value: r.totalAmount, display: fmt(r.totalAmount) }))} />
            </div>
            <Findings items={findings.length ? findings : [{ tone: "good", text: "Nothing unusual in this period's spending." }]} />
          </div>
        )}
        <ReportGrid grid={catGrid} caption="By category" rowKey={(r, i) => `${r.categoryName}-${i}`} empty="No expenses in this period." />
        <ReportGrid grid={supGrid} caption="By supplier" rowKey={(r, i) => `${r.genericSupplierId ?? "none"}-${i}`} empty="No expenses in this period." />
        <ReportGrid grid={monthGrid} caption="Month by month" rowKey={(r) => r.monthStart} empty="No months in this range." />
      </div>
    </GenericReportShell>
  )
}
