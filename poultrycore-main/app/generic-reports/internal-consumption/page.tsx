"use client"

// Internal use: stock the business consumed itself (staff welfare, cleaning,
// samples…), not sold, and what it cost.

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { TopBars, useReportRange } from "@/components/generic/reports/report-parts"
import { getInternalConsumption, getConsumptionSummary, type GenericConsumptionRow, type GenericConsumptionSummary } from "@/lib/api/generic"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { useFmt } from "@/lib/currency"

export default function InternalConsumptionPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [rows, setRows] = useState<GenericConsumptionRow[]>([])
  const [summary, setSummary] = useState<GenericConsumptionSummary | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let cancelled = false
    setBusy(true); setError(null)
    Promise.all([getInternalConsumption(range.from, range.to), getConsumptionSummary(range.from, range.to)])
      .then(([data, sum]) => { if (!cancelled) { setRows(data ?? []); setSummary(sum) } })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [range.from, range.to])

  const filtered = useMemo(() => {
    if (!search.trim()) return rows
    const s = search.toLowerCase()
    return rows.filter((r) => r.productName.toLowerCase().includes(s) || (r.expenseCategory ?? "").toLowerCase().includes(s) || (r.reason ?? "").toLowerCase().includes(s))
  }, [rows, search])

  const columns = useMemo<GridColumn<GenericConsumptionRow>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.usageDate, render: (r) => fmtBusinessDate(r.usageDate), cellClassName: "whitespace-nowrap" },
    { key: "item", header: "Item", value: (r) => r.productName, primary: true },
    { key: "qty", header: "Qty used", value: (r) => r.quantityUsed, format: "num" },
    { key: "unit", header: "Unit", value: (r) => r.unitOfMeasure ?? null },
    { key: "unitCost", header: "Unit cost", value: (r) => Number(r.unitCost || 0), format: "money" },
    { key: "total", header: "Total cost", value: (r) => Number(r.totalCost || 0), format: "money", total: "sum", cellClassName: "font-medium" },
    { key: "category", header: "Expense category", value: (r) => r.expenseCategory ?? null,
      render: (r) => <Badge variant="outline" className="text-xs">{r.expenseCategory ?? "—"}</Badge> },
    { key: "reason", header: "Reason", value: (r) => r.reason ?? null, cellClassName: "text-slate-600" },
    { key: "ref", header: "Ref", value: (r) => r.referenceNumber ?? null, cellClassName: "text-xs font-mono" },
    { key: "by", header: "Recorded by", value: (r) => r.recordedBy ?? null },
  ], [])
  const grid = useReportGrid(columns, filtered, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total · ${filtered.length} records` })

  const byItem = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of filtered) m.set(r.productName, (m.get(r.productName) ?? 0) + Number(r.totalCost || 0))
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
  }, [filtered])

  return (
    <GenericReportShell
      title="Internal use"
      description="Stock the business used itself (staff welfare, cleaning, samples and so on), not sold."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setSearch("")}
      filters={
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item, category or reason" aria-label="Search item, category or reason"
          className="h-9 w-60 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      }
      filterSummary={{ Search: search }}
      summary={summary ? <>
        <KpiTile label="Total cost" value={fmt(summary.totalConsumptionCost)} />
        <KpiTile label="Items used" value={Number(summary.totalItemsConsumed ?? 0).toLocaleString()} />
        <KpiTile label="Records" value={Number(summary.totalRecords ?? 0).toLocaleString()} />
        {summary.topItemName && <KpiTile label="Most used" value={summary.topItemName} hint={fmt(summary.topItemCost)} />}
      </> : undefined}
      pdf={() => grid.pdf({
        title: "Internal use",
        recordLabel: "records",
        summaryCards: summary ? [
          { label: "Total cost", value: fmt(summary.totalConsumptionCost) },
          { label: "Items used", value: String(summary.totalItemsConsumed ?? 0) },
          { label: "Records", value: String(summary.totalRecords ?? 0) },
        ] : undefined,
      })}
      mobileCards={false}
    >
      {byItem.length > 1 && (
        <div className="mb-4 print:hidden">
          <TopBars title="What internal use cost, by item" data={byItem.map(([label, v]) => ({ label, value: v, display: fmt(v) }))} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r, i) => `${r.genericInternalUsageId}-${i}`} empty="No internal use recorded in this period." />
    </GenericReportShell>
  )
}
