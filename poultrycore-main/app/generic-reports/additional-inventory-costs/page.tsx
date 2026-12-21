"use client"

// 720: Additional inventory costs — shipping, duty, clearing and other costs
// added to stock in the period, grouped by kind, supplier, item or cost. Credits
// count as negative. Reversed costs are left out of the totals (shown only when
// asked). For each: what went into stock, what is still deferred on stock still
// owned, what is already recognised, and what is still owed.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { inventoryCostsApi, type ReportLine } from "@/lib/api/generic-inventory-costs"
import { useFmt } from "@/lib/currency"

type GroupBy = "category" | "supplier" | "product" | "cost"
type Row = { key: string; label: string; sub: string; count: number; amount: number; deferred: number; recognized: number; owed: number; tax: number; credits: number }

const GROUPS: { value: GroupBy; label: string }[] = [
  { value: "category", label: "Kind of cost" },
  { value: "supplier", label: "Supplier" },
  { value: "product", label: "Item" },
  { value: "cost", label: "Each cost" },
]

export default function AdditionalInventoryCostsReport() {
  const fmt = useFmt()
  const range = useReportRange()
  const [lines, setLines] = useState<ReportLine[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [group, setGroup] = useState<GroupBy>("category")
  const [showReversed, setShowReversed] = useState(false)
  const [search, setSearch] = useState("")

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    inventoryCostsApi.report(range.from, range.to)
      .then((r) => { if (alive) setLines(r ?? []) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to])

  const live = useMemo(() => lines.filter((l) => showReversed || l.status === "Approved"), [lines, showReversed])

  const rows = useMemo<Row[]>(() => {
    const m = new Map<string, Row>()
    const seenCost = new Map<string, Set<number>>()
    const q = search.trim().toLowerCase()
    for (const l of live) {
      if (q && ![l.number, l.product, l.label, l.supplier, l.category].some((x) => (x ?? "").toLowerCase().includes(q))) continue
      const key = group === "category" ? `c${l.categoryId}` : group === "supplier" ? `s${l.supplierId ?? 0}` : group === "product" ? `p${l.productId}` : `x${l.costId}`
      const label = group === "category" ? (l.category ?? "Other")
        : group === "supplier" ? (l.supplier ?? (l.sourceKind === "ExistingExpense" ? "From an expense" : "No supplier"))
        : group === "product" ? l.product
        : `${l.number ?? "—"}${l.kind === "Credit" ? ` (credit on ${l.parentNumber})` : ""}`
      const sub = group === "cost" ? `${l.costDate?.slice(0, 10)} · ${l.category ?? ""}${l.supplier ? ` · ${l.supplier}` : ""}` : ""
      const r = m.get(key) ?? { key, label, sub, count: 0, amount: 0, deferred: 0, recognized: 0, owed: 0, tax: 0, credits: 0 }
      const reversed = l.status !== "Approved"
      if (!reversed) {
        r.amount += Number(l.amount); r.deferred += Number(l.remainingDeferred); r.recognized += Number(l.recognized)
        if (l.kind === "Credit") r.credits += -Number(l.amount)
      }
      // money on the bill counts once per cost, not once per line
      const seen = seenCost.get(key) ?? new Set<number>()
      if (!seen.has(l.costId)) {
        seen.add(l.costId); r.count++
        if (!reversed && l.kind === "Cost") { r.owed += Number(l.costOwed); r.tax += Number(l.costRecoverable) }
      }
      seenCost.set(key, seen)
      m.set(key, r)
    }
    return [...m.values()]
  }, [live, group, search])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "label", header: GROUPS.find((g) => g.value === group)!.label, value: (r) => r.label, primary: true,
      render: (r) => <div><div className="font-medium text-slate-900">{r.label}</div>{r.sub && <div className="text-xs text-slate-500">{r.sub}</div>}</div> },
    ...(group === "cost" ? [] : [{ key: "count", header: "Costs", value: (r: Row) => r.count, format: "int" as const, total: "sum" as const }]),
    { key: "amount", header: "Added to stock", value: (r) => r.amount, format: "money", total: "sum" },
    { key: "credits", header: "Of which credits", value: (r) => -r.credits, format: "money", total: "sum" },
    { key: "deferred", header: "Still deferred", value: (r) => r.deferred, format: "money", total: "sum" },
    { key: "recognized", header: "Recognised", value: (r) => r.recognized, format: "money", total: "sum" },
    { key: "tax", header: "Tax claimed back", value: (r) => r.tax, format: "money", total: "sum" },
    { key: "owed", header: "Still owed", value: (r) => r.owed, format: "money", total: "sum",
      cellClassName: (r) => (r.owed > 0 ? "font-semibold text-amber-700" : undefined) },
  ], [group])
  const grid = useReportGrid(columns, rows, { sort: { key: "amount", dir: "desc" }, totalsLabel: `Total · ${rows.length}` })

  const sum = (k: keyof Row) => rows.reduce((a, r) => a + Number(r[k] || 0), 0)
  const added = sum("amount"), deferred = sum("deferred"), recognized = sum("recognized"), owed = sum("owed")
  const top = [...rows].sort((a, b) => b.amount - a.amount)

  const findings: Finding[] = []
  if (owed > 0) findings.push({ tone: "warn", text: <>{fmt(owed)} of these costs is still unpaid. Pay it in Supplier Balances.</> })
  if (added > 0 && recognized / added >= 0.5) findings.push({ tone: "info", text: <>{Math.round((recognized / added) * 100)}% of the costs is already recognised, because the stock it was added to is sold or gone.</> })
  if (top[0] && added > 0 && group !== "cost") findings.push({ tone: "info", text: <><b>{top[0].label}</b> is {Math.round((top[0].amount / added) * 100)}% of all additional costs.</> })
  const reversedCount = new Set(lines.filter((l) => l.status !== "Approved").map((l) => l.costId)).size
  if (reversedCount) findings.push({ tone: "info", text: <>{reversedCount} cost{reversedCount === 1 ? " was" : "s were"} reversed in this period and {reversedCount === 1 ? "is" : "are"} not in the totals.</> })

  return (
    <GenericReportShell
      title="Additional inventory costs"
      description="Shipping, duty, clearing and other costs added to stock, dated in the period. Credits count as negative; reversed costs are left out."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setGroup("category"); setShowReversed(false) }}
      filters={<>
        <select value={group} onChange={(e) => setGroup(e.target.value as GroupBy)} aria-label="Group by"
          className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
          {GROUPS.map((g) => <option key={g.value} value={g.value}>By {g.label.toLowerCase()}</option>)}
        </select>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search cost, item, VIN, supplier" aria-label="Search"
          className="h-9 w-60 rounded-md border border-slate-300 bg-white px-2 text-sm" />
        <label className="flex items-center gap-1.5 text-sm text-slate-600">
          <input type="checkbox" checked={showReversed} onChange={(e) => setShowReversed(e.target.checked)} /> Include reversed (counted as 0)
        </label>
      </>}
      filterSummary={{ "Grouped by": GROUPS.find((g) => g.value === group)!.label, Search: search }}
      summary={<>
        <KpiTile label="Added to stock" value={fmt(added)} hint={(() => { const n = new Set(live.filter((l) => l.status === "Approved").map((l) => l.costId)).size; return n === 1 ? "1 cost or credit" : `${n} costs and credits` })()} />
        <KpiTile label="Still deferred" value={fmt(deferred)} hint="On stock still owned" />
        <KpiTile label="Recognised" value={fmt(recognized)} hint="On stock sold, used or gone" />
        <KpiTile label="Still owed" value={fmt(owed)} tone={owed > 0 ? "bad" : undefined} hint="To the suppliers who charged them" />
      </>}
      pdf={() => grid.pdf({
        title: "Additional inventory costs", recordLabel: "rows",
        summaryCards: [{ label: "Added to stock", value: fmt(added) }, { label: "Still deferred", value: fmt(deferred) }, { label: "Recognised", value: fmt(recognized) }, { label: "Still owed", value: fmt(owed), accent: owed > 0 ? "rose" : undefined }],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Biggest" note="Bar = added to stock · dark part = recognised"
              data={top.slice(0, 8).map((r) => ({ label: r.label, value: Math.max(r.amount, 0), inner: Math.max(Math.min(r.recognized, r.amount), 0), display: fmt(r.amount) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every additional cost in this period is paid and still on stock you own." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.key} empty={search ? "Nothing matches that search." : "No additional inventory costs in this period."} />
    </GenericReportShell>
  )
}
