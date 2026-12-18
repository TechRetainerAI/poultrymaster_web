"use client"

// Loss, damage & adjustments: every stock adjustment in the period (approved
// AdjustmentIn / AdjustmentOut rows and production reversals in the stock
// ledger), grouped by what the reason says. Reasons are free text, so the
// grouping reads keywords; the original reason is always shown beside it.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, FilterSelect, Findings, TopBars, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { getStockMovements, type GenericStockMovement } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"
import { ADJ_GROUPS, LOSS_GROUPS as LOSS, adjustmentGroup, signedValue, type AdjGroup } from "@/lib/generic/stock-report-math"

const ADJUSTMENT = new Set(["AdjustmentIn", "AdjustmentOut", "Reversal"])

type Row = { id: number; date: string; product: string; group: AdjGroup; reason: string; qty: number; value: number; by: string }

function toRows(list: GenericStockMovement[]): Row[] {
  return list.filter((s) => ADJUSTMENT.has(s.movementType)).map((s) => {
    const qty = Number(s.quantity || 0)
    const value = signedValue(s)
    return { id: s.genericStockMovementId, date: s.movementDate, product: s.productName ?? `Product #${s.genericProductId}`,
      group: adjustmentGroup(s.reason), reason: s.reason ?? "", qty, value, by: s.approvedBy || s.createdBy || "" }
  })
}
const lossOf = (rows: Row[]) => -rows.filter((r) => LOSS.has(r.group)).reduce((a, r) => a + r.value, 0)

export default function StockAdjustmentsPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [group, setGroup] = useState("all")
  const [now, setNow] = useState<Row[]>([])
  const [before, setBefore] = useState<Row[] | null>(null)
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
      .then(([n, b]) => { if (alive) { setNow(toRows(n ?? [])); setBefore(b ? toRows(b) : null) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return now.filter((r) => (group === "all" || (group === "loss" ? LOSS.has(r.group) : r.group === group)) && (!q || `${r.product} ${r.reason} ${r.by}`.toLowerCase().includes(q)))
  }, [now, group, search])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.date, format: "date" },
    { key: "product", header: "Product", value: (r) => r.product, primary: true, render: (r) => <span className="font-medium text-slate-900">{r.product}</span> },
    { key: "group", header: "Kind", value: (r) => r.group, format: "text",
      cellClassName: (r) => (LOSS.has(r.group) && r.value < 0 ? "text-rose-700" : undefined) },
    { key: "reason", header: "Reason given", value: (r) => r.reason, format: "text", cellClassName: () => "text-slate-600" },
    { key: "qty", header: "Qty", value: (r) => r.qty, format: "num", total: "sum" },
    { key: "value", header: "Value", value: (r) => r.value, format: "money", total: "sum",
      cellClassName: (r) => (r.value < 0 ? "text-rose-700 font-semibold" : "text-emerald-700") },
    { key: "by", header: "By", value: (r) => r.by, format: "text" },
  ], [])
  const grid = useReportGrid(columns, rows, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total · ${rows.length} adjustments` })

  const lost = lossOf(now)
  const bLost = before ? lossOf(before) : null
  const added = now.filter((r) => r.value > 0 && !LOSS.has(r.group) && r.group !== "Entry undone").reduce((a, r) => a + r.value, 0)
  const undone = now.filter((r) => r.group === "Entry undone")
  const byGroup = ADJ_GROUPS.map((g) => ({ g, v: now.filter((r) => r.group === g).reduce((a, r) => a + r.value, 0) })).filter((x) => x.v !== 0)
  const byProduct = new Map<string, number>()
  for (const r of now) if (LOSS.has(r.group) && r.value < 0) byProduct.set(r.product, (byProduct.get(r.product) ?? 0) - r.value)
  const worst = [...byProduct.entries()].sort((a, b) => b[1] - a[1])
  const cmp = prev ? (n: number, b: number | null) => pctChange(n, b) : () => undefined

  const findings: Finding[] = []
  const theft = -now.filter((r) => r.group === "Theft").reduce((a, r) => a + r.value, 0)
  if (theft > 0) findings.push({ tone: "warn", text: <><b>{fmt(theft)}</b> of stock was written off as theft.</> })
  if (worst[0]) findings.push({ tone: "info", text: <>Most lost: <b>{worst[0][0]}</b> ({fmt(worst[0][1])}{lost > 0 ? `, ${Math.round((worst[0][1] / lost) * 100)}% of all losses` : ""}).</> })
  if (undone.length) findings.push({ tone: "info", text: <>{undone.length} {undone.length === 1 ? "adjustment was" : "adjustments were"} undone as entered by mistake. They cancel the original and are not counted as losses.</> })
  const other = now.filter((r) => r.group === "Other").length
  if (other) findings.push({ tone: "info", text: <>{other} {other === 1 ? "adjustment gives" : "adjustments give"} a reason this report could not group (shown as Other).</> })

  return (
    <GenericReportShell
      title="Loss, damage & adjustments"
      description="Stock written off or added by adjustment: theft, damage, expiry and count differences, with the reason and who did it."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setGroup("all"); setCompare("previous") }}
      filters={<>
        <FilterSelect id="adj-group" label="Kind" value={group} onChange={setGroup}>
          <option value="all">All adjustments</option>
          <option value="loss">Losses only</option>
          {ADJ_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
        </FilterSelect>
        <CompareSelect value={compare} onChange={setCompare} />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product, reason or person" aria-label="Search product, reason or person"
          className="h-9 w-60 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Kind: group === "all" ? "" : group === "loss" ? "Losses only" : group, Search: search, "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Stock lost" value={fmt(lost)} change={cmp(lost, bLost)} upIsGood={false} tone={lost > 0 ? "bad" : undefined} hint="Theft, damage, expiry, count shortages" />
        <KpiTile label="Stock added" value={fmt(added)} hint="Found, surplus, opening, restocking" />
        <KpiTile label="Adjustments" value={String(now.length)} hint={undone.length ? `${undone.length} undone` : undefined} />
        <KpiTile label="Most lost" value={worst[0] ? fmt(worst[0][1]) : "—"} hint={worst[0]?.[0]} />
      </>}
      pdf={() => grid.pdf({
        title: "Loss, damage & adjustments", recordLabel: "adjustments", orientation: "landscape",
        summaryCards: [{ label: "Stock lost", value: fmt(lost), accent: lost > 0 ? "rose" : undefined }, { label: "Stock added", value: fmt(added), accent: "green" }, { label: "Adjustments", value: String(now.length) }],
      })}
      mobileCards={false}
    >
      {now.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="By kind" note="Red = stock gone"
              data={byGroup.sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).map((x) => ({ label: x.g, value: x.v, inner: x.v < 0 ? x.v : undefined, display: fmt(x.v) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "No stock was lost this period." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.id} empty={now.length ? "No adjustment matches these filters." : "No stock adjustments in this period."} />
    </GenericReportShell>
  )
}
