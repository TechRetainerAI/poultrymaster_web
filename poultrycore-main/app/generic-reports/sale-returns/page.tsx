"use client"

// Sales returns: goods brought back (part of a sale, refunded or credited) and
// whole sales reversed, kept apart because most reversals are corrections
// ("Entered by mistake"), not customers returning goods. Migration 680.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, FilterSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getSaleReturnsReport, type GenericSaleReturnRow, type GenericSaleReturnsReport } from "@/lib/api/generic-reports"
import { useFmt } from "@/lib/currency"

type View = "each" | "product" | "reason"
type Agg = { key: string; label: string; count: number; qty: number; amount: number; damaged: number }

export default function SaleReturnsPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [kind, setKind] = useState("all")
  const [view, setView] = useState<View>("each")
  const [data, setData] = useState<GenericSaleReturnsReport | null>(null)
  const [before, setBefore] = useState<GenericSaleReturnsReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getSaleReturnsReport(range.from, range.to),
      prev ? getSaleReturnsReport(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([n, b]) => { if (alive) { setData(n); setBefore(b) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const all = data?.rows ?? []
  const rows = useMemo(() => all.filter((r) => kind === "all" || r.kind === kind), [all, kind])

  const byProduct = useMemo<Agg[]>(() => {
    const m = new Map<string, Agg>()
    for (const r of rows) for (const i of r.items) {
      const key = String(i.productId ?? i.name)
      const a = m.get(key) ?? { key, label: i.name, count: 0, qty: 0, amount: 0, damaged: 0 }
      a.count++; a.qty += Number(i.qty || 0); a.amount += Number(i.amount || 0); if (i.damaged) a.damaged += Number(i.qty || 0)
      m.set(key, a)
    }
    return [...m.values()]
  }, [rows])
  const byReason = useMemo<Agg[]>(() => {
    const m = new Map<string, Agg>()
    for (const r of rows) {
      const key = `${r.kind}: ${r.reason.split(":")[0]}`
      const a = m.get(key) ?? { key, label: key, count: 0, qty: 0, amount: 0, damaged: 0 }
      a.count++; a.amount += r.amount; a.qty += r.items.reduce((s, i) => s + Number(i.qty || 0), 0)
      m.set(key, a)
    }
    return [...m.values()]
  }, [rows])

  const eachCols = useMemo<GridColumn<GenericSaleReturnRow>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.date, format: "date" },
    { key: "number", header: "Number", value: (r) => r.number, primary: true,
      render: (r) => <span className="font-medium text-slate-900">{r.number}<span className="block text-xs font-normal text-slate-500">{r.kind}</span></span> },
    { key: "sale", header: "Sale", value: (r) => r.receipt ?? (r.saleId ? `#${r.saleId}` : ""), format: "text",
      render: (r) => (r.saleId ? <Link href={`/generic-sales/${r.saleId}`} className="text-emerald-700 hover:underline">{r.receipt ?? `#${r.saleId}`}</Link> : <span>—</span>) },
    { key: "customer", header: "Customer", value: (r) => r.customer, format: "text" },
    { key: "items", header: "What came back", value: (r) => r.items.map((i) => `${i.qty} × ${i.name}`).join(", "), format: "text", noSort: true,
      render: (r) => <span className="text-slate-700">{r.items.map((i) => `${Number(i.qty)} × ${i.name}${i.damaged ? " (damaged)" : ""}`).join(", ") || "—"}</span> },
    { key: "reason", header: "Reason", value: (r) => r.reason, format: "text", cellClassName: () => "text-slate-600" },
    { key: "amount", header: "Value", value: (r) => r.amount, format: "money", total: "sum", cellClassName: () => "font-semibold" },
    { key: "refunded", header: "Cash refunded", value: (r) => r.refunded, format: "money", total: "sum" },
    { key: "credited", header: "Credit given", value: (r) => r.credited, format: "money", total: "sum" },
  ], [])
  const aggCols = useMemo<GridColumn<Agg>[]>(() => [
    { key: "label", header: view === "product" ? "Product" : "Kind and reason", value: (r) => r.label, primary: true, render: (r) => <span className="font-medium text-slate-900">{r.label}</span> },
    { key: "count", header: view === "product" ? "Times returned" : "Count", value: (r) => r.count, format: "int", total: "sum" },
    { key: "qty", header: "Qty", value: (r) => r.qty, format: "num", total: "sum" },
    ...(view === "product" ? [{ key: "damaged", header: "Came back damaged", value: (r: Agg) => r.damaged || null, format: "num" as const, total: "sum" as const, cellClassName: (r: Agg) => (r.damaged ? "text-rose-700" : undefined) }] : []),
    { key: "amount", header: "Value", value: (r) => r.amount, format: "money", total: "sum", cellClassName: () => "font-semibold" },
  ], [view])
  const eGrid = useReportGrid(eachCols, rows, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total · ${rows.length}` })
  const aGrid = useReportGrid(aggCols, view === "product" ? byProduct : byReason, { sort: { key: "amount", dir: "desc" }, totalsLabel: "Total" })

  const returned = all.filter((r) => r.kind === "Return")
  const reversed = all.filter((r) => r.kind === "Sale reversed")
  const value = rows.reduce((a, r) => a + r.amount, 0)
  const refunded = rows.reduce((a, r) => a + r.refunded, 0)
  const credited = rows.reduce((a, r) => a + r.credited, 0)
  const gross = data?.grossSales ?? 0
  const bValue = before ? before.rows.filter((r) => kind === "all" || r.kind === kind).reduce((a, r) => a + r.amount, 0) : null
  const cmp = prev ? (n: number, b: number | null) => pctChange(n, b) : () => undefined

  const findings: Finding[] = []
  const mistakes = reversed.filter((r) => /mistake|wrong/i.test(r.reason))
  if (mistakes.length) findings.push({ tone: "info", text: <>{mistakes.length} of {reversed.length} reversed {reversed.length === 1 ? "sale was" : "sales were"} a correction (entered by mistake or wrong price), not goods coming back.</> })
  const topProduct = [...byProduct].sort((a, b) => b.amount - a.amount)[0]
  if (topProduct && byProduct.length > 1) findings.push({ tone: "info", text: <>Most returned: <b>{topProduct.label}</b> ({fmt(topProduct.amount)}).</> })
  const damaged = byProduct.reduce((a, p) => a + p.damaged, 0)
  if (damaged) findings.push({ tone: "warn", text: <>{damaged.toLocaleString()} {damaged === 1 ? "item" : "items"} came back damaged and could not go back on the shelf.</> })
  if (gross > 0 && returned.length) findings.push({ tone: "info", text: <>Returns came to {((returned.reduce((a, r) => a + r.amount, 0) / gross) * 100).toFixed(1)}% of sales in the period.</> })

  const grid = view === "each" ? eGrid : aGrid
  return (
    <GenericReportShell
      title="Sales returns"
      description="Goods customers brought back and sales that were reversed, with the reason, the refund and the credit given."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setKind("all"); setView("each"); setCompare("previous") }}
      filters={<>
        <FilterSelect id="ret-kind" label="Kind" value={kind} onChange={setKind}>
          <option value="all">Returns and reversals</option>
          <option value="Return">Goods returned</option>
          <option value="Sale reversed">Whole sales reversed</option>
        </FilterSelect>
        <FilterSelect id="ret-view" label="Show" value={view} onChange={(v) => setView(v as View)}>
          <option value="each">Each one</option>
          <option value="product">By product</option>
          <option value="reason">By reason</option>
        </FilterSelect>
        <CompareSelect value={compare} onChange={setCompare} />
      </>}
      filterSummary={{ Kind: kind === "all" ? "" : kind, Show: view === "each" ? "" : view === "product" ? "By product" : "By reason", "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Value back" value={fmt(value)} change={cmp(value, bValue)} upIsGood={false} hint={`${rows.length} ${rows.length === 1 ? "entry" : "entries"}`} />
        <KpiTile label="Cash refunded" value={fmt(refunded)} />
        <KpiTile label="Credit given" value={fmt(credited)} hint="Kept for the customer's next purchase" />
        <KpiTile label="Goods returned / reversed" value={`${returned.length} / ${reversed.length}`} hint={gross ? `Sales in period: ${fmt(gross)}` : undefined} />
      </>}
      pdf={() => grid.pdf({
        title: "Sales returns", recordLabel: view === "each" ? "returns" : "lines", orientation: view === "each" ? "landscape" : undefined,
        summaryCards: [{ label: "Value back", value: fmt(value) }, { label: "Cash refunded", value: fmt(refunded) }, { label: "Credit given", value: fmt(credited) }],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Most returned products" data={[...byProduct].sort((a, b) => b.amount - a.amount).slice(0, 8).map((p) => ({ label: p.label, value: p.amount, display: fmt(p.amount) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Nothing unusual about these returns." }]} />
        </div>
      )}
      {view === "each"
        ? <ReportGrid grid={eGrid} rowKey={(r) => `${r.kind}-${r.id}`} empty="No returns or reversed sales in this period." />
        : <ReportGrid grid={aGrid} rowKey={(r) => r.key} empty="No returns or reversed sales in this period." />}
    </GenericReportShell>
  )
}
