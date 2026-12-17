"use client"

// Tax summary: approved sales in a period, what they came to with and without
// tax, and the tax charged on them. All sales load once; the period (and the
// comparison period) filter them on screen.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, comparisonRange, useReportRange, type CompareMode } from "@/components/generic/reports/report-parts"
import { getSales, type GenericSale } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

const inRange = (date: string, from: string, to: string) => {
  if (from && new Date(date) < new Date(from)) return false
  if (to && new Date(date) > new Date(to + "T23:59:59")) return false
  return true
}
const total = (rows: any[], k: string) => rows.reduce((s: number, x: any) => s + (x[k] ?? 0), 0)

export default function TaxSummaryReportPage() {
  const gh = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [sales, setSales] = useState<GenericSale[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getSales()
      .then((s) => { if (!cancelled) setSales((s ?? []).filter((x: any) => x.status === "Approved")) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  const filtered = useMemo(() => sales.filter((s: any) => inRange(s.saleDate, range.from, range.to)), [sales, range.from, range.to])
  const prev = comparisonRange(compare, range.from, range.to)
  const before = useMemo(() => (prev ? sales.filter((s: any) => inRange(s.saleDate, prev.from, prev.to)) : null), [sales, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const totalRevenue = total(filtered, "totalAmount")
  const totalTax = total(filtered, "taxAmount")
  const totalNet = totalRevenue - totalTax
  const cmp = (now: number, k: string) => (before ? pctChange(now, total(before, k)) : undefined)

  const columns = useMemo<GridColumn<any>[]>(() => [
    { key: "date", header: "Date", value: (s) => s.saleDate, render: (s) => new Date(s.saleDate).toLocaleDateString(), cellClassName: "text-xs whitespace-nowrap" },
    { key: "customer", header: "Customer", value: (s) => s.customerName ?? "Walk-in", primary: true },
    { key: "type", header: "Type", value: (s) => s.salesType ?? null, cellClassName: "text-xs" },
    // The footer shows total less tax, as the summary does.
    { key: "subtotal", header: "Subtotal", value: (s) => s.subtotalAmount ?? 0, format: "money", total: (rows) => total(rows, "totalAmount") - total(rows, "taxAmount") },
    { key: "tax", header: "Tax", value: (s) => s.taxAmount ?? 0, format: "money", total: "sum", cellClassName: "text-red-600" },
    { key: "total", header: "Total", value: (s) => s.totalAmount ?? 0, format: "money", total: "sum", cellClassName: "font-medium" },
  ], [])
  const grid = useReportGrid(columns, filtered, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total (${filtered.length} sales)` })

  return (
    <GenericReportShell
      title="Tax summary"
      description="Approved sales in the period, with and without tax, and the tax charged on them."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setCompare("previous")}
      filters={<CompareSelect value={compare} onChange={setCompare} />}
      filterSummary={{ "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Revenue incl. tax" value={gh(totalRevenue)} change={cmp(totalRevenue, "totalAmount")} />
        <KpiTile label="Tax collected" value={gh(totalTax)} change={cmp(totalTax, "taxAmount")} upIsGood={false} tone="bad" />
        <KpiTile label="Revenue excl. tax" value={gh(totalNet)} tone="good" />
        <KpiTile label="Transactions" value={filtered.length.toLocaleString()} />
      </>}
      pdf={() => grid.pdf({
        title: "Tax summary",
        recordLabel: "sales",
        summaryCards: [
          { label: "Revenue incl. tax", value: gh(totalRevenue) },
          { label: "Tax collected", value: gh(totalTax), accent: "rose" },
          { label: "Revenue excl. tax", value: gh(totalNet), accent: "green" },
          { label: "Transactions", value: String(filtered.length) },
        ],
      })}
      mobileCards={false}
    >
      <ReportGrid grid={grid} rowKey={(s) => s.genericSaleId} empty="No approved sales in this period." />
      <p className="mt-3 text-xs text-slate-500">This is a summary. For a tax return, check the figures with your accountant.</p>
    </GenericReportShell>
  )
}
