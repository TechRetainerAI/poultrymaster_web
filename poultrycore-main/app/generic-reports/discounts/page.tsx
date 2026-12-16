"use client"

// Discounts & coupons: what was given away on approved sales: line discounts,
// whole-sale discounts and subscription coupons, by product, staff member,
// customer and coupon. Migration 680.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, FilterSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getDiscountsReport, type GenericDiscountsReport } from "@/lib/api/generic-reports"
import { useFmt } from "@/lib/currency"

type View = "each" | "product" | "seller" | "customer" | "coupon"
type Row = { key: string; date: string | null; label: string; sub: string; count: number; gross: number | null; discount: number }

const VIEW_LABEL: Record<View, string> = { each: "Each discount", product: "By product", seller: "By staff member", customer: "By customer", coupon: "Coupons" }

export default function DiscountsReportPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [view, setView] = useState<View>("each")
  const [data, setData] = useState<GenericDiscountsReport | null>(null)
  const [before, setBefore] = useState<GenericDiscountsReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getDiscountsReport(range.from, range.to),
      prev ? getDiscountsReport(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([n, b]) => { if (alive) { setData(n); setBefore(b) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const lines = data?.lines ?? []
  const coupons = data?.coupons ?? []

  const rows = useMemo<Row[]>(() => {
    if (view === "each") return lines.map((l) => ({ key: `${l.kind}-${l.id}`, date: l.date, label: l.product, sub: `${l.receipt ?? `Sale #${l.saleId}`} · ${l.customer}${l.seller ? ` · ${l.seller}` : ""}`, count: 1, gross: l.gross, discount: l.discount }))
    if (view === "coupon") {
      const m = new Map<string, Row>()
      for (const c of coupons) {
        const r = m.get(c.code) ?? { key: c.code, date: null, label: c.code, sub: c.description ?? (c.discountType ? `${c.discountType} ${c.discountValue ?? ""}`.trim() : ""), count: 0, gross: null, discount: 0 }
        r.count++; r.discount += Number(c.discount || 0); if (!r.date || c.date > r.date) r.date = c.date
        m.set(c.code, r)
      }
      return [...m.values()]
    }
    const keyOf = (l: (typeof lines)[number]) => view === "product" ? [String(l.productId ?? l.product), l.product]
      : view === "seller" ? [l.seller ?? "No salesperson", l.seller ?? "No salesperson recorded"] : [l.customer, l.customer]
    const m = new Map<string, Row>()
    for (const l of lines) {
      const [key, label] = keyOf(l)
      const r = m.get(key) ?? { key, date: null, label, sub: "", count: 0, gross: 0, discount: 0 }
      r.count++; r.gross = (r.gross ?? 0) + Number(l.gross || 0); r.discount += Number(l.discount || 0); if (!r.date || l.date > r.date) r.date = l.date
      m.set(key, r)
    }
    return [...m.values()]
  }, [lines, coupons, view])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    ...(view === "each" ? [{ key: "date", header: "Date", value: (r: Row) => r.date, format: "date" as const }] : []),
    { key: "label", header: ({ each: "Product", product: "Product", seller: "Staff member", customer: "Customer", coupon: "Coupon" } as const)[view], value: (r) => r.label, primary: true,
      render: (r) => <span className="font-medium text-slate-900">{r.label}{r.sub ? <span className="block text-xs font-normal text-slate-500">{r.sub}</span> : null}</span> },
    ...(view === "each" ? [] : [{ key: "count", header: view === "coupon" ? "Times used" : "Discounts", value: (r: Row) => r.count, format: "int" as const, total: "sum" as const }]),
    ...(view === "coupon" ? [] : [{ key: "gross", header: "Price before discount", value: (r: Row) => r.gross, format: "money" as const, total: "sum" as const }]),
    { key: "discount", header: "Discount given", value: (r) => r.discount, format: "money", total: "sum", cellClassName: () => "font-semibold text-amber-700" },
    ...(view === "coupon" ? [] : [{ key: "rate", header: "Rate", value: (r: Row) => (r.gross ? (r.discount / r.gross) * 100 : null), format: "pct" as const,
      total: (rs: Row[]) => { const g = rs.reduce((a, r) => a + (r.gross ?? 0), 0); return g ? (rs.reduce((a, r) => a + r.discount, 0) / g) * 100 : null } }]),
    ...(view !== "each" ? [{ key: "last", header: "Last", value: (r: Row) => r.date, format: "date" as const }] : []),
  ], [view])
  const grid = useReportGrid(columns, rows, { sort: { key: view === "each" ? "date" : "discount", dir: "desc" }, totalsLabel: `Total · ${rows.length}` })

  const saleDisc = lines.reduce((a, l) => a + Number(l.discount || 0), 0)
  const couponDisc = coupons.reduce((a, c) => a + Number(c.discount || 0), 0)
  const total = saleDisc + couponDisc
  const gross = data?.grossSales ?? 0
  const bTotal = before ? before.lines.reduce((a, l) => a + Number(l.discount || 0), 0) + before.coupons.reduce((a, c) => a + Number(c.discount || 0), 0) : null
  const cmp = prev ? (n: number, b: number | null) => pctChange(n, b) : () => undefined
  const discountedSales = new Set(lines.map((l) => l.saleId)).size

  const findings: Finding[] = []
  const sellers = new Map<string, number>()
  for (const l of lines) sellers.set(l.seller ?? "No salesperson recorded", (sellers.get(l.seller ?? "No salesperson recorded") ?? 0) + Number(l.discount || 0))
  const topSeller = [...sellers.entries()].sort((a, b) => b[1] - a[1])[0]
  if (topSeller && sellers.size > 1 && saleDisc > 0 && topSeller[1] / saleDisc >= 0.5) findings.push({ tone: "info", text: <><b>{topSeller[0]}</b> gave {Math.round((topSeller[1] / saleDisc) * 100)}% of all discounts.</> })
  const deep = lines.filter((l) => l.gross > 0 && l.discount / l.gross >= 0.25)
  if (deep.length) findings.push({ tone: "warn", text: <>{deep.length} {deep.length === 1 ? "discount was" : "discounts were"} a quarter of the price or more.</> })
  if (gross > 0 && saleDisc > 0) findings.push({ tone: "info", text: <>Discounts took {((saleDisc / gross) * 100).toFixed(1)}% off sales at full price ({fmt(gross)}).</> })

  return (
    <GenericReportShell
      title="Discounts & coupons"
      description="What discounts and coupons gave away, by product, staff member, customer and coupon. Approved sales only."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setView("each"); setCompare("previous") }}
      filters={<>
        <FilterSelect id="disc-view" label="Show" value={view} onChange={(v) => setView(v as View)}>
          {(Object.keys(VIEW_LABEL) as View[]).map((v) => <option key={v} value={v}>{VIEW_LABEL[v]}</option>)}
        </FilterSelect>
        <CompareSelect value={compare} onChange={setCompare} />
      </>}
      filterSummary={{ Show: VIEW_LABEL[view], "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Given away" value={fmt(total)} change={cmp(total, bTotal)} upIsGood={false} />
        <KpiTile label="Sale discounts" value={fmt(saleDisc)} hint={`${discountedSales} of ${data?.salesCount ?? 0} sales`} />
        <KpiTile label="Coupons" value={fmt(couponDisc)} hint={`${coupons.length} uses`} />
        <KpiTile label="Share of sales" value={gross ? `${((saleDisc / gross) * 100).toFixed(1)}%` : "—"} hint="Discount ÷ price before discount" />
      </>}
      pdf={() => grid.pdf({
        title: `Discounts & coupons · ${VIEW_LABEL[view]}`, recordLabel: "lines",
        summaryCards: [{ label: "Given away", value: fmt(total) }, { label: "Sale discounts", value: fmt(saleDisc) }, { label: "Coupons", value: fmt(couponDisc) }],
      })}
      mobileCards={false}
    >
      {(lines.length > 0 || coupons.length > 0) && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Most discounted products" data={(() => {
              const m = new Map<string, number>()
              for (const l of lines) m.set(l.product, (m.get(l.product) ?? 0) + Number(l.discount || 0))
              return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, v]) => ({ label, value: v, display: fmt(v) }))
            })()} empty="No sale discounts in this period." />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Nothing unusual about these discounts." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.key} empty={view === "coupon" ? "No coupons were used in this period." : "No discounts were given in this period."} />
    </GenericReportShell>
  )
}
