"use client"

// Tax collected: every approved sale that carried tax, and how much. All sales
// load once; the period (and the comparison period) filter them on screen.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, comparisonRange, useReportRange, type CompareMode } from "@/components/generic/reports/report-parts"
import { getSales, type GenericSale } from "@/lib/api/generic"
import { getSalesTaxRegister } from "@/lib/api/generic-tax"
import { getUserContext } from "@/lib/api/config"
import { useFmt } from "@/lib/currency"

const inRange = (date: string, from: string, to: string) => {
  if (from && new Date(date) < new Date(from)) return false
  if (to && new Date(date) > new Date(to + "T23:59:59")) return false
  return true
}
const taxOf = (rows: any[]) => rows.reduce((s: number, x: any) => s + (x.taxAmount ?? 0), 0)

export default function TaxCollectedReportPage() {
  const gh = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [sales, setSales] = useState<GenericSale[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    // 751: items returned come from the sales tax register, as minus lines on the day they came back
    Promise.all([getSales(), getSalesTaxRegister(getUserContext().farmId ?? "", "2000-01-01", "2999-12-31").catch(() => {
      if (!cancelled) setError("Items returned could not be loaded, so the tax shown may be too high.")
      return []
    })])
      .then(([s, reg]) => {
        if (cancelled) return
        const back = (reg ?? []).filter((r) => r.status === "Returned").map((r, i) => ({
          genericSaleId: `${r.receipt_number}-${i}`, saleDate: r.sale_date, customerName: r.customer_name,
          salesType: `Return ${r.receipt_number}`, totalAmount: r.total_amount, taxAmount: r.tax_amount, isReturn: true,
        }))
        setSales([...(s ?? []).filter((x: any) => x.status === "Approved" && (x.taxAmount ?? 0) > 0), ...back] as unknown as GenericSale[])
      })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  const filtered = useMemo(() => sales.filter((s: any) => inRange(s.saleDate, range.from, range.to)), [sales, range.from, range.to])
  const prev = comparisonRange(compare, range.from, range.to)
  const before = useMemo(() => (prev ? sales.filter((s: any) => inRange(s.saleDate, prev.from, prev.to)) : null), [sales, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const totalTax = taxOf(filtered)
  const count = filtered.filter((x: any) => !x.isReturn).length
  const totalSales = filtered.reduce((s: number, x: any) => s + (x.totalAmount ?? 0), 0)

  const columns = useMemo<GridColumn<any>[]>(() => [
    { key: "date", header: "Date", value: (s) => s.saleDate, render: (s) => new Date(s.saleDate).toLocaleDateString(), cellClassName: "text-xs whitespace-nowrap" },
    { key: "customer", header: "Customer", value: (s) => s.customerName ?? "Walk-in", primary: true },
    { key: "type", header: "Type", value: (s) => s.salesType ?? null, cellClassName: "text-xs" },
    { key: "amount", header: "Sale amount", value: (s) => s.totalAmount ?? 0, format: "money", total: "sum" },
    { key: "tax", header: "Tax", value: (s) => s.taxAmount ?? 0, format: "money", total: "sum", cellClassName: "text-red-600 font-medium" },
  ], [])
  const grid = useReportGrid(columns, filtered, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total · ${count} taxable sales` })

  return (
    <GenericReportShell
      title="Tax collected on sales"
      description="Every approved sale that carried tax, and how much tax it charged. Items returned are shown as minus lines."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setCompare("previous")}
      filters={<CompareSelect value={compare} onChange={setCompare} />}
      filterSummary={{ "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Total tax collected" value={gh(totalTax)} change={before ? pctChange(totalTax, taxOf(before)) : undefined} tone="bad" upIsGood={false} />
        <KpiTile label="Taxable sales" value={count.toLocaleString()} hint={`Worth ${gh(totalSales)}`} />
      </>}
      pdf={() => grid.pdf({
        title: "Tax collected on sales",
        recordLabel: "taxable sales",
        summaryCards: [
          { label: "Total tax collected", value: gh(totalTax), accent: "rose" },
          { label: "Taxable sales", value: String(count) },
        ],
      })}
      mobileCards={false}
    >
      <ReportGrid grid={grid} rowKey={(s) => s.genericSaleId} empty="No taxable sales in this period." />
    </GenericReportShell>
  )
}
