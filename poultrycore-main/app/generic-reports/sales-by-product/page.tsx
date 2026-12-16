"use client"

// Sales by product: revenue, cost and profit per product, with the same period
// before it for comparison. The reference layout for Generic reports: headline
// figures, a top-N chart, plain findings, then the full sortable table.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getSalesByProductReport, type GenericSalesByProductRow } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

type Row = GenericSalesByProductRow & { profit: number; margin: number | null }

const withProfit = (r: GenericSalesByProductRow): Row => {
  const profit = Number(r.totalRevenue || 0) - Number(r.totalCost || 0)
  return { ...r, profit, margin: r.totalRevenue ? (profit / r.totalRevenue) * 100 : null }
}

const sum = (rows: GenericSalesByProductRow[], f: (r: GenericSalesByProductRow) => number) => rows.reduce((a, r) => a + Number(f(r) || 0), 0)

export default function SalesByProductPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [rows, setRows] = useState<Row[]>([])
  const [before, setBefore] = useState<GenericSalesByProductRow[] | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getSalesByProductReport(range.from, range.to),
      prev ? getSalesByProductReport(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([now, then]) => { if (alive) { setRows((now ?? []).map(withProfit)); setBefore(then) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? rows.filter((r) => `${r.productName} ${r.sku ?? ""}`.toLowerCase().includes(q)) : rows
  }, [rows, search])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "product", header: "Product", value: (r) => r.productName, primary: true,
      render: (r) => <><span className="font-medium text-slate-900">{r.productName}</span>{r.sku && <span className="block text-xs text-slate-500 font-mono">{r.sku}</span>}</> },
    { key: "qty", header: "Qty sold", value: (r) => Number(r.totalQuantity || 0), format: "num", total: "sum" },
    { key: "sales", header: "Sales", value: (r) => Number(r.salesCount || 0), format: "int", total: "sum" },
    { key: "revenue", header: "Revenue", value: (r) => Number(r.totalRevenue || 0), format: "money", total: "sum" },
    { key: "cost", header: "Cost", value: (r) => Number(r.totalCost || 0), format: "money", total: "sum" },
    { key: "profit", header: "Profit", value: (r) => r.profit, format: "money", total: "sum",
      cellClassName: (r) => r.profit < 0 ? "text-rose-700 font-semibold" : "text-emerald-700 font-semibold" },
    { key: "margin", header: "Margin", value: (r) => r.margin, format: "pct",
      total: (all) => { const rev = sum(all, (r) => r.totalRevenue); return rev ? ((rev - sum(all, (r) => r.totalCost)) / rev) * 100 : null },
      cellClassName: (r) => (r.margin ?? 0) < 0 ? "text-rose-700" : undefined },
  ], [])

  const grid = useReportGrid(columns, filtered, { sort: { key: "revenue", dir: "desc" }, totalsLabel: `Total · ${filtered.length} products` })

  const revenue = sum(rows, (r) => r.totalRevenue)
  const cost = sum(rows, (r) => r.totalCost)
  const profit = revenue - cost
  const units = sum(rows, (r) => r.totalQuantity)
  const bRevenue = before ? sum(before, (r) => r.totalRevenue) : null
  const bProfit = before ? bRevenue! - sum(before, (r) => r.totalCost) : null
  const bUnits = before ? sum(before, (r) => r.totalQuantity) : null
  const margin = revenue ? (profit / revenue) * 100 : null
  const cmp = prev ? (now: number, then: number | null) => pctChange(now, then) : () => undefined

  const top = [...rows].sort((a, b) => b.totalRevenue - a.totalRevenue).slice(0, 8)

  const findings: Finding[] = []
  const losing = rows.filter((r) => r.profit < 0)
  if (losing.length) findings.push({ tone: "warn", text: <>{losing.length === 1 ? <><b>{losing[0].productName}</b> sold below cost</> : <><b>{losing.length} products</b> sold below cost</>} ({fmt(sum(losing, (r) => r.totalRevenue - r.totalCost))}).</> })
  if (top.length >= 3 && margin !== null) {
    const thin = top.slice(0, 3).filter((r) => r.margin !== null && r.margin < margin / 2 && r.profit >= 0)
    if (thin.length) findings.push({ tone: "info", text: <><b>{thin.map((r) => r.productName).join(", ")}</b> {thin.length === 1 ? "is" : "are"} among your top sellers but earn{thin.length === 1 ? "s" : ""} less than half your average margin.</> })
  }
  if (revenue > 0 && top[0] && top[0].totalRevenue / revenue >= 0.5) findings.push({ tone: "info", text: <><b>{top[0].productName}</b> brought in {Math.round((top[0].totalRevenue / revenue) * 100)}% of all revenue this period.</> })
  if (before && bRevenue && rows.length) {
    const gone = before.filter((b) => b.totalRevenue > 0 && !rows.some((r) => r.productName === b.productName)).length
    if (gone) findings.push({ tone: "info", text: <>{gone} product{gone === 1 ? "" : "s"} that sold in the comparison period sold nothing in this one.</> })
  }

  return (
    <GenericReportShell
      title="Sales by product"
      description="Revenue, cost and profit per product. Approved sales only."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setCompare("previous") }}
      filters={<>
        <CompareSelect value={compare} onChange={setCompare} />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product or SKU" aria-label="Search product or SKU"
          className="h-9 w-52 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Search: search, "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Revenue" value={fmt(revenue)} change={cmp(revenue, bRevenue)} />
        <KpiTile label="Gross profit" value={fmt(profit)} change={cmp(profit, bProfit)} tone={profit < 0 ? "bad" : undefined} />
        <KpiTile label="Margin" value={margin === null ? "—" : `${margin.toFixed(1)}%`} hint="Profit ÷ revenue" />
        <KpiTile label="Units sold" value={units.toLocaleString(undefined, { maximumFractionDigits: 2 })} change={cmp(units, bUnits)}
          hint={`${rows.length} products · ${sum(rows, (r) => r.salesCount).toLocaleString()} sale lines`} />
      </>}
      pdf={() => grid.pdf({
        title: "Sales by product",
        recordLabel: "products",
        summaryCards: [
          { label: "Revenue", value: fmt(revenue) },
          { label: "Gross profit", value: fmt(profit), accent: profit < 0 ? "rose" : "green" },
          { label: "Margin", value: margin === null ? "—" : `${margin.toFixed(1)}%` },
          { label: "Units sold", value: units.toLocaleString() },
        ],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Top products by revenue" note="Bar = revenue · dark part = profit"
              data={top.map((r) => ({ label: r.productName, value: r.totalRevenue, inner: r.profit, display: fmt(r.totalRevenue) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every product sold above cost this period." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r, i) => r.genericProductId ?? `row-${i}`}
        empty={search ? "No product matches that search." : "No approved sales in this period."} />
    </GenericReportShell>
  )
}
