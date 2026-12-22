"use client"

// 722: Product variants report — one page, several views:
//   Families (each family's totals, built only from its variants),
//   Variant sales & profit, Stock by variant, Low stock, Stock age,
//   Buying & extra costs, Deferred cost, and By attribute (e.g. which size sells).
// Revenue and cost of goods sold come from the same numbers as the P&L, so the
// totals here match it. Quantities are only added up when the units are the same.
// Project filter: sales and cost of goods by the project shares; stock by project.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { ProjectFilter } from "@/components/generic/projects/project-filter"
import { ALL_PROJECTS, type ProjectFilterValue } from "@/lib/generic/project-math"
import { genericVariantsApi, sameUnit, type PerformanceRow } from "@/lib/api/generic-variants"
import { useFmt } from "@/lib/currency"

type View = "families" | "variants" | "stock" | "low" | "aging" | "buying" | "deferred" | "attribute"
const VIEWS: { value: View; label: string }[] = [
  { value: "families", label: "Product families" },
  { value: "variants", label: "Variant sales & profit" },
  { value: "stock", label: "Stock by variant" },
  { value: "low", label: "Low stock" },
  { value: "aging", label: "Stock age" },
  { value: "buying", label: "Buying & extra costs" },
  { value: "deferred", label: "Deferred cost" },
  { value: "attribute", label: "By attribute" },
]

interface Row {
  key: string
  label: string
  sub: string
  unit: string | null | false
  variants: number
  unitsSold: number | null
  unitsReturned: number | null
  netRevenue: number
  cogs: number
  grossProfit: number
  margin: number | null
  stock: number | null
  stockValue: number
  deferred: number
  reorderLevel: number | null
  boughtQty: number | null
  boughtCost: number
  additionalCosts: number
  relatedExpenses: number
  ageDays: number | null
  lastSale: string | null
  salesCount: number
}

const days = (d: string | null) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000) : null)

function sumRows(key: string, label: string, sub: string, list: PerformanceRow[]): Row {
  const unit = sameUnit(list.map((r) => r.unit))
  const s = (f: (r: PerformanceRow) => number) => list.reduce((a, r) => a + Number(f(r) || 0), 0)
  const net = s((r) => r.netRevenue), cogs = s((r) => r.cogs)
  const oldest = list.map((r) => r.oldestStock).filter(Boolean).sort()[0] ?? null
  const last = list.map((r) => r.lastSale).filter(Boolean).sort().reverse()[0] ?? null
  return {
    key, label, sub, unit, variants: list.length,
    unitsSold: unit === false ? null : s((r) => r.unitsSold), unitsReturned: unit === false ? null : s((r) => r.unitsReturned),
    netRevenue: net, cogs, grossProfit: net - cogs, margin: net !== 0 ? ((net - cogs) / net) * 100 : null,
    stock: unit === false ? null : s((r) => r.stock), stockValue: s((r) => r.stockValue), deferred: s((r) => r.deferred),
    reorderLevel: list.length === 1 ? list[0].reorderLevel : null,
    boughtQty: unit === false ? null : s((r) => r.boughtQty), boughtCost: s((r) => r.boughtCost),
    additionalCosts: s((r) => r.additionalCosts), relatedExpenses: s((r) => r.relatedExpenses),
    ageDays: days(oldest), lastSale: last, salesCount: s((r) => r.salesCount),
  }
}

export default function ProductVariantsReport() {
  const fmt = useFmt()
  const range = useReportRange()
  const [data, setData] = useState<PerformanceRow[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<View>("families")
  const [family, setFamily] = useState<string>("all")
  const [attribute, setAttribute] = useState<string>("")
  const [search, setSearch] = useState("")
  const [project, setProject] = useState<ProjectFilterValue>(ALL_PROJECTS)
  const projectId = project.kind === "all" ? null : project.kind === "general" ? 0 : project.ids[0] ?? null

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    genericVariantsApi.performance(range.from, range.to, projectId)
      .then((r) => { if (alive) setData(r ?? []) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, projectId])

  const families = useMemo(() => Array.from(new Map(data.filter((r) => r.familyId).map((r) => [String(r.familyId), r.familyName ?? ""])).entries()).sort((a, b) => a[1].localeCompare(b[1])), [data])
  const attributes = useMemo(() => Array.from(new Set(data.flatMap((r) => r.values.filter((v) => v.isVariant).map((v) => v.attribute)))).sort(), [data])
  useEffect(() => { if (!attribute && attributes.length) setAttribute(attributes[0]) }, [attributes, attribute])

  const base = useMemo(() => {
    const q = search.trim().toLowerCase()
    return data.filter((r) => (family === "all" || String(r.familyId) === family)
      && (view === "families" || view === "attribute" ? r.familyId != null : true)
      && (!q || [r.name, r.sku, r.familyName, r.label, r.category].some((x) => (x ?? "").toLowerCase().includes(q))))
  }, [data, family, search, view])

  const rows = useMemo<Row[]>(() => {
    if (view === "families") {
      const m = new Map<number, PerformanceRow[]>()
      for (const r of base) m.set(r.familyId!, [...(m.get(r.familyId!) ?? []), r])
      return [...m.entries()].map(([id, l]) => sumRows(`f${id}`, l[0].familyName ?? "", `${l.length} variants${l[0].category ? ` · ${l[0].category}` : ""}`, l))
    }
    if (view === "attribute") {
      const m = new Map<string, PerformanceRow[]>()
      for (const r of base) {
        const v = r.values.find((x) => x.attribute === attribute)
        if (v) m.set(v.label, [...(m.get(v.label) ?? []), r])
      }
      return [...m.entries()].map(([lab, l]) => sumRows(`a${lab}`, lab, `${new Set(l.map((x) => x.familyId)).size} families · ${l.length} variants`, l))
    }
    let list = base.map((r) => sumRows(`p${r.productId}`, r.familyName ? `${r.familyName} — ${r.label}` : r.name, [r.sku, r.familyName ? null : r.category].filter(Boolean).join(" · "), [r]))
    if (view === "low") list = list.filter((r) => r.stock != null && (r.stock <= 0 || (r.reorderLevel ?? 0) > 0 && r.stock <= (r.reorderLevel ?? 0)))
    if (view === "aging" || view === "deferred") list = list.filter((r) => (r.stock ?? 0) > 0 || r.stockValue > 0)
    if (view === "buying") list = list.filter((r) => r.boughtCost || r.additionalCosts || r.relatedExpenses)
    if (view === "variants") list = list.filter((r) => r.netRevenue || r.cogs || r.unitsSold)
    return list
  }, [base, view, attribute])

  const qty = (v: number | null, r: Row) => (v == null ? "mixed units" : `${v.toLocaleString(undefined, { maximumFractionDigits: 3 })}${r.unit ? ` ${r.unit}` : ""}`)
  const columns = useMemo<GridColumn<Row>[]>(() => {
    const name: GridColumn<Row> = {
      key: "label", header: view === "families" ? "Family" : view === "attribute" ? attribute || "Value" : "Variant", value: (r) => r.label, primary: true,
      render: (r) => <div><div className="font-medium text-slate-900">{r.label}</div>{r.sub && <div className="text-xs text-slate-500">{r.sub}</div>}</div>,
    }
    const money = (key: keyof Row, header: string, extra?: Partial<GridColumn<Row>>): GridColumn<Row> => ({ key: String(key), header, value: (r) => Number(r[key] ?? 0), format: "money", total: "sum", ...extra })
    const q = (key: "unitsSold" | "unitsReturned" | "stock" | "boughtQty", header: string): GridColumn<Row> => ({
      key, header, value: (r) => r[key] ?? 0, format: "num", render: (r) => <span className={r[key] == null ? "text-xs text-slate-500" : undefined}>{qty(r[key], r)}</span>,
    })
    const sales = [q("unitsSold", "Sold"), q("unitsReturned", "Returned"), money("netRevenue", "Net sales"), money("cogs", "Cost of goods"),
      money("grossProfit", "Gross profit", { cellClassName: (r: Row) => (r.grossProfit < 0 ? "font-semibold text-red-700" : undefined) }),
      { key: "margin", header: "Margin", value: (r: Row) => r.margin ?? 0, format: "pct" as const, render: (r: Row) => (r.margin == null ? "—" : `${r.margin.toFixed(1)}%`) }]
    switch (view) {
      case "families": case "attribute":
        return [name, ...sales, q("stock", "In stock"), money("stockValue", "Stock value")]
      case "variants": return [name, ...sales, { key: "lastSale", header: "Last sale", value: (r) => r.lastSale ?? "", format: "date" }]
      case "stock": return [name, q("stock", "In stock"), { key: "reorderLevel", header: "Reorder at", value: (r) => r.reorderLevel ?? 0, format: "num" }, money("stockValue", "Stock value"), money("deferred", "Of which deferred cost")]
      case "low": return [name, q("stock", "In stock"), { key: "reorderLevel", header: "Reorder at", value: (r) => r.reorderLevel ?? 0, format: "num" },
        { key: "lastSale", header: "Last sale", value: (r) => r.lastSale ?? "", format: "date" }, q("unitsSold", "Sold in period")]
      case "aging": return [name, q("stock", "In stock"), money("stockValue", "Stock value"),
        { key: "ageDays", header: "Oldest stock (days)", value: (r) => r.ageDays ?? 0, format: "int", cellClassName: (r) => ((r.ageDays ?? 0) > 180 ? "font-semibold text-amber-700" : undefined) },
        { key: "lastSale", header: "Last sale", value: (r) => r.lastSale ?? "", format: "date" }]
      case "buying": return [name, q("boughtQty", "Bought"), money("boughtCost", "Purchase cost"), money("additionalCosts", "Extra costs added"), money("relatedExpenses", "Related expenses (not in stock)")]
      case "deferred": return [name, q("stock", "In stock"), money("stockValue", "Stock value"), money("deferred", "Cost not yet expensed")]
    }
  }, [view, attribute])
  const grid = useReportGrid(columns, rows, { sort: { key: view === "low" ? "stock" : view === "aging" ? "ageDays" : view === "deferred" ? "deferred" : view === "buying" ? "boughtCost" : view === "stock" ? "stockValue" : "netRevenue", dir: view === "low" ? "asc" : "desc" }, totalsLabel: `Total · ${rows.length}` })

  const all = base
  const total = (f: (r: PerformanceRow) => number) => all.reduce((a, r) => a + Number(f(r) || 0), 0)
  const net = total((r) => r.netRevenue), cogs = total((r) => r.cogs), stockValue = total((r) => r.stockValue), deferred = total((r) => r.deferred)
  const lowCount = all.filter((r) => r.stock <= 0 || (r.reorderLevel > 0 && r.stock <= r.reorderLevel)).length
  const top = [...rows].sort((a, b) => b.netRevenue - a.netRevenue)

  const findings: Finding[] = []
  if (lowCount) findings.push({ tone: "warn", text: <>{lowCount} {lowCount === 1 ? "variant is" : "variants are"} out of stock or at the reorder level.</> })
  const losing = rows.filter((r) => r.grossProfit < 0 && r.netRevenue > 0)
  if (losing.length && (view === "families" || view === "variants" || view === "attribute")) findings.push({ tone: "warn", text: <><b>{losing[0].label}</b>{losing.length > 1 ? ` and ${losing.length - 1} more` : ""} sold below cost in this period.</> })
  if (top[0] && net > 0 && (view === "families" || view === "attribute")) findings.push({ tone: "info", text: <><b>{top[0].label}</b> brought {Math.round((top[0].netRevenue / net) * 100)}% of the net sales shown.</> })
  const stale = all.filter((r) => r.stock > 0 && !r.lastSale).length
  if (stale) findings.push({ tone: "info", text: <>{stale} {stale === 1 ? "variant has" : "variants have"} stock but no sale in this period.</> })

  return (
    <GenericReportShell
      title="Product variants"
      description="Sales, profit and stock for products with sizes, colours and other variants. A family's figures are the sum of its variants; quantities are only added up when the units match."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setFamily("all"); setView("families"); setProject(ALL_PROJECTS) }}
      filters={<>
        <select value={view} onChange={(e) => setView(e.target.value as View)} aria-label="View" className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
          {VIEWS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
        </select>
        {view === "attribute" ? (
          <select value={attribute} onChange={(e) => setAttribute(e.target.value)} aria-label="Attribute" className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
            {attributes.map((a) => <option key={a} value={a}>By {a.toLowerCase()}</option>)}
          </select>
        ) : null}
        <select value={family} onChange={(e) => setFamily(e.target.value)} aria-label="Family" className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
          <option value="all">All families</option>
          {families.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </select>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product, SKU, size, colour" aria-label="Search"
          className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />
        <ProjectFilter value={project} onChange={setProject} multiple={false} />
      </>}
      filterSummary={{ View: VIEWS.find((v) => v.value === view)!.label, Family: family === "all" ? "" : families.find(([id]) => id === family)?.[1] ?? "", Search: search }}
      summary={<>
        <KpiTile label="Net sales" value={fmt(net)} hint="Sales less returns, before tax" />
        <KpiTile label="Gross profit" value={fmt(net - cogs)} tone={net - cogs < 0 ? "bad" : undefined} hint={net ? `${(((net - cogs) / net) * 100).toFixed(1)}% margin` : undefined} />
        <KpiTile label="Stock value" value={fmt(stockValue)} hint={deferred ? `${fmt(deferred)} not yet expensed` : undefined} />
        <KpiTile label="Low or out of stock" value={String(lowCount)} tone={lowCount ? "bad" : undefined} hint="variants" />
      </>}
      pdf={() => grid.pdf({ title: `Product variants — ${VIEWS.find((v) => v.value === view)!.label}`, recordLabel: "rows",
        summaryCards: [{ label: "Net sales", value: fmt(net) }, { label: "Gross profit", value: fmt(net - cogs) }, { label: "Stock value", value: fmt(stockValue) }] })}
      mobileCards={false}
    >
      {projectId != null ? (
        <p className="mb-3 rounded-md border border-indigo-100 bg-indigo-50 px-3 py-2 text-xs text-indigo-800 print:hidden">
          With a project chosen, every figure is that project&apos;s share: sales, returns and cost of goods follow the sale lines, purchases the purchase lines, extra costs the stock they were added to, related expenses the expense&apos;s split, and stock is what the project holds.
        </p>
      ) : null}
      {rows.length > 0 && (view === "families" || view === "variants" || view === "attribute") ? (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Best sellers" note="Bar = net sales · dark part = gross profit"
              data={top.slice(0, 8).map((r) => ({ label: r.label, value: Math.max(r.netRevenue, 0), inner: Math.max(Math.min(r.grossProfit, r.netRevenue), 0), display: fmt(r.netRevenue) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every variant here is in stock and sold at a profit." }]} />
        </div>
      ) : null}
      <ReportGrid grid={grid} rowKey={(r) => r.key}
        empty={data.length === 0 ? "No products with variants yet." : view === "low" ? "No variant is low or out of stock." : "Nothing in this period."} />
    </GenericReportShell>
  )
}
