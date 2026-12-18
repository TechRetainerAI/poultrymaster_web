"use client"

// Purchases by product: quantity bought of each stock product and the price
// paid, from the stock ledger: PurchaseIn rows less PurchaseReversal rows. So
// it covers products that are kept in stock; a service or expense line on a
// purchase moves no stock and is not here (see Purchases by supplier for money).

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getStockMovements, type GenericStockMovement } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"
import { signedValue } from "@/lib/generic/stock-report-math"

type Agg = { productId: number; product: string; qty: number; cost: number; purchases: Set<number>; first: { d: string; p: number } | null; last: { d: string; p: number } | null; low: number | null; high: number | null }
type Row = Omit<Agg, "purchases"> & { purchases: number; avg: number | null; beforeAvg: number | null; priceChange: number | null }

const BOUGHT = new Set(["PurchaseIn", "PurchaseReversal"])

function aggregate(list: GenericStockMovement[]): Map<number, Agg> {
  const m = new Map<number, Agg>()
  for (const s of list) {
    if (!BOUGHT.has(s.movementType)) continue
    const a = m.get(s.genericProductId) ?? { productId: s.genericProductId, product: s.productName ?? `Product #${s.genericProductId}`, qty: 0, cost: 0, purchases: new Set<number>(), first: null, last: null, low: null, high: null }
    const qty = Number(s.quantity || 0)
    const unit = s.unitCost == null ? null : Number(s.unitCost)
    const value = signedValue(s)
    a.qty += qty; a.cost += value
    if (s.movementType === "PurchaseIn") {
      if (s.referenceId) a.purchases.add(s.referenceId)
      if (unit != null && qty > 0) {
        const d = s.movementDate
        if (!a.first || d < a.first.d) a.first = { d, p: unit }
        if (!a.last || d >= a.last.d) a.last = { d, p: unit }
        a.low = a.low == null ? unit : Math.min(a.low, unit)
        a.high = a.high == null ? unit : Math.max(a.high, unit)
      }
    }
    m.set(s.genericProductId, a)
  }
  return m
}

export default function PurchasesByProductPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [now, setNow] = useState<GenericStockMovement[]>([])
  const [before, setBefore] = useState<GenericStockMovement[] | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getStockMovements(range.from, range.to),
      prev ? getStockMovements(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([n, b]) => { if (alive) { setNow(n ?? []); setBefore(b) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo<Row[]>(() => {
    const b = before ? aggregate(before) : null
    const q = search.trim().toLowerCase()
    return [...aggregate(now).values()]
      .filter((a) => (a.qty !== 0 || a.cost !== 0) && (!q || a.product.toLowerCase().includes(q)))
      .map((a) => {
        const avg = a.qty > 0 ? a.cost / a.qty : null
        const bb = b?.get(a.productId)
        const beforeAvg = bb && bb.qty > 0 ? bb.cost / bb.qty : null
        return { ...a, purchases: a.purchases.size, avg, beforeAvg,
          priceChange: a.first && a.last && a.first.p ? ((a.last.p - a.first.p) / a.first.p) * 100 : null }
      })
  }, [now, before, search])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "product", header: "Product", value: (r) => r.product, primary: true, render: (r) => <span className="font-medium text-slate-900">{r.product}</span> },
    { key: "purchases", header: "Purchases", value: (r) => r.purchases, format: "int", total: "sum" },
    { key: "qty", header: "Qty bought", value: (r) => r.qty, format: "num", total: "sum" },
    { key: "cost", header: "Cost (before tax)", value: (r) => r.cost, format: "money", total: "sum" },
    { key: "avg", header: "Average price", value: (r) => r.avg, format: "money", total: () => null },
    { key: "range", header: "Lowest – highest", value: (r) => (r.low == null ? "" : r.low === r.high ? fmt(r.low) : `${fmt(r.low)} – ${fmt(r.high!)}`), format: "text", noSort: true },
    { key: "last", header: "Latest price", value: (r) => r.last?.p ?? null, format: "money", total: () => null },
    { key: "change", header: "Price change", value: (r) => r.priceChange, format: "pct", total: () => null,
      cellClassName: (r) => (r.priceChange == null || Math.abs(r.priceChange) < 0.5 ? undefined : r.priceChange > 0 ? "text-rose-700 font-semibold" : "text-emerald-700") },
    ...(prev ? [{ key: "vsBefore", header: "Avg price vs before", value: (r: Row) => pctChange(r.avg ?? 0, r.beforeAvg), format: "pct" as const, total: () => null,
      cellClassName: (r: Row) => { const c = r.avg != null && r.beforeAvg ? pctChange(r.avg, r.beforeAvg) : null; return c == null || Math.abs(c) < 0.5 ? undefined : c > 0 ? "text-rose-700" : "text-emerald-700" } }] : []),
  ], [prev != null, fmt])  // eslint-disable-line react-hooks/exhaustive-deps
  const grid = useReportGrid(columns, rows, { sort: { key: "cost", dir: "desc" }, totalsLabel: `Total · ${rows.length} products` })

  const cost = rows.reduce((a, r) => a + r.cost, 0)
  const bCost = before ? [...aggregate(before).values()].reduce((a, r) => a + r.cost, 0) : null
  const purchases = new Set(now.filter((s) => s.movementType === "PurchaseIn" && s.referenceId).map((s) => s.referenceId)).size
  const rising = rows.filter((r) => (r.priceChange ?? 0) >= 5).sort((a, b) => (b.priceChange ?? 0) - (a.priceChange ?? 0))
  const cmp = prev ? (n: number, b: number | null) => pctChange(n, b) : () => undefined

  const findings: Finding[] = []
  if (rising.length) findings.push({ tone: "warn", text: <>The price of <b>{rising.slice(0, 3).map((r) => `${r.product} (+${r.priceChange!.toFixed(0)}%)`).join(", ")}</b> went up during the period.</> })
  const dearer = prev ? rows.filter((r) => r.avg != null && r.beforeAvg && r.avg > r.beforeAvg * 1.05) : []
  if (dearer.length) findings.push({ tone: "info", text: <>{dearer.length} {dearer.length === 1 ? "product cost" : "products cost"} more on average than in the period before.</> })
  const spread = rows.filter((r) => r.low && r.high && r.high > r.low * 1.2)
  if (spread.length) findings.push({ tone: "info", text: <>{spread.length} {spread.length === 1 ? "product was" : "products were"} bought at prices more than 20% apart: worth comparing suppliers.</> })
  const reversed = now.filter((s) => s.movementType === "PurchaseReversal").length
  if (reversed) findings.push({ tone: "info", text: <>{reversed} purchase {reversed === 1 ? "line was" : "lines were"} reversed in this period and {reversed === 1 ? "is" : "are"} taken off.</> })

  return (
    <GenericReportShell
      title="Purchases by product"
      description="Quantity bought of each stock product, what it cost before tax, and how the price moved. Approved purchases, less reversals."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setCompare("previous") }}
      filters={<>
        <CompareSelect value={compare} onChange={setCompare} />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product" aria-label="Search product"
          className="h-9 w-52 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Search: search, "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Stock bought" value={fmt(cost)} change={cmp(cost, bCost)} upIsGood={false} hint={`${purchases} purchases`} />
        <KpiTile label="Products" value={String(rows.length)} />
        <KpiTile label="Prices rising" value={String(rising.length)} tone={rising.length ? "bad" : undefined} hint="Up 5% or more in the period" />
        <KpiTile label="Biggest spend" value={rows.length ? fmt(Math.max(...rows.map((r) => r.cost))) : "—"} hint={[...rows].sort((a, b) => b.cost - a.cost)[0]?.product} />
      </>}
      pdf={() => grid.pdf({
        title: "Purchases by product", recordLabel: "products", orientation: "landscape",
        summaryCards: [{ label: "Stock bought", value: fmt(cost) }, { label: "Products", value: String(rows.length) }, { label: "Prices rising", value: String(rising.length) }],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Most spent on" data={[...rows].sort((a, b) => b.cost - a.cost).slice(0, 8).map((r) => ({ label: r.product, value: r.cost, display: fmt(r.cost) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Prices held steady this period." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.productId} empty={search ? "No product matches that search." : "No stock was bought in this period."} />
      <p className="mt-3 text-xs text-slate-500 print:hidden">Stock products only. Services and expense lines on a purchase do not move stock; their money is in Purchases by supplier.</p>
    </GenericReportShell>
  )
}
