"use client"

// Tax paid on purchases: every purchase that carried tax, and how much. All
// purchases load once; the period (and the comparison period) filter them on screen.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, TopBars, comparisonRange, useReportRange, type CompareMode } from "@/components/generic/reports/report-parts"
import { getPurchases } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

const inRange = (date: string, from: string, to: string) => {
  if (from && new Date(date) < new Date(from)) return false
  if (to && new Date(date) > new Date(to + "T23:59:59")) return false
  return true
}
const taxOf = (rows: any[]) => rows.reduce((s: number, x: any) => s + (x.taxAmount ?? 0), 0)

export default function TaxPaidReportPage() {
  const gh = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [purchases, setPurchases] = useState<any[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getPurchases()
      .then((p) => { if (!cancelled) setPurchases((p ?? []).filter((x: any) => (x.taxAmount ?? 0) > 0)) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  const filtered = useMemo(() => purchases.filter((p: any) => inRange(p.purchaseDate, range.from, range.to)), [purchases, range.from, range.to])
  const prev = comparisonRange(compare, range.from, range.to)
  const before = useMemo(() => (prev ? purchases.filter((p: any) => inRange(p.purchaseDate, prev.from, prev.to)) : null), [purchases, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const totalTax = taxOf(filtered)
  const bySupplier = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of filtered) { const k = p.supplierName ?? "—"; m.set(k, (m.get(k) ?? 0) + (p.taxAmount ?? 0)) }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
  }, [filtered])

  const columns = useMemo<GridColumn<any>[]>(() => [
    { key: "date", header: "Date", value: (p) => p.purchaseDate, render: (p) => new Date(p.purchaseDate).toLocaleDateString(), cellClassName: "text-xs whitespace-nowrap" },
    { key: "supplier", header: "Supplier", value: (p) => p.supplierName ?? null, primary: true },
    { key: "product", header: "Product", value: (p) => p.productName ?? null },
    { key: "amount", header: "Amount", value: (p) => p.totalAmount ?? 0, format: "money", total: "sum" },
    { key: "tax", header: "Tax paid", value: (p) => p.taxAmount ?? 0, format: "money", total: "sum", cellClassName: "text-blue-600 font-medium" },
  ], [])
  const grid = useReportGrid(columns, filtered, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total · ${filtered.length} taxable purchases` })

  return (
    <GenericReportShell
      title="Tax paid on purchases"
      description="Every purchase that carried tax, and how much tax you paid on it."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setCompare("previous")}
      filters={<CompareSelect value={compare} onChange={setCompare} />}
      filterSummary={{ "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Total tax paid" value={gh(totalTax)} change={before ? pctChange(totalTax, taxOf(before)) : undefined} />
        <KpiTile label="Taxable purchases" value={filtered.length.toLocaleString()} />
      </>}
      pdf={() => grid.pdf({
        title: "Tax paid on purchases",
        recordLabel: "taxable purchases",
        summaryCards: [
          { label: "Total tax paid", value: gh(totalTax), accent: "indigo" },
          { label: "Taxable purchases", value: String(filtered.length) },
        ],
      })}
      mobileCards={false}
    >
      {bySupplier.length > 1 && (
        <div className="mb-4 print:hidden">
          <TopBars title="Tax paid, by supplier" data={bySupplier.map(([label, v]) => ({ label, value: v, display: gh(v) }))} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(p, i) => p.genericPurchaseId ?? i} empty="No taxable purchases in this period." />
    </GenericReportShell>
  )
}
