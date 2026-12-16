"use client"

// Inventory balance: opening, movements and closing stock for every tracked
// item over a period. Quantities are in each item's own unit, so only the
// value column is totalled.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { getInventoryBalance, type GenericInventoryBalanceRow } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

const fmtQty = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 3 })
const inQty = (r: GenericInventoryBalanceRow) => r.purchasesQty + r.productionInQty + r.returnsInQty
const otherQty = (r: GenericInventoryBalanceRow) => r.damageQty + r.adjustmentQty + r.otherQty

export default function InventoryBalancePage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [rows, setRows] = useState<GenericInventoryBalanceRow[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let cancelled = false
    setBusy(true); setError(null)
    getInventoryBalance(range.from, range.to)
      .then((data) => { if (!cancelled) setRows(data ?? []) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [range.from, range.to])

  const filtered = useMemo(() => {
    if (!search.trim()) return rows
    const s = search.toLowerCase()
    return rows.filter((r) => r.productName.toLowerCase().includes(s) || (r.categoryName ?? "").toLowerCase().includes(s))
  }, [rows, search])

  const columns = useMemo<GridColumn<GenericInventoryBalanceRow>[]>(() => [
    { key: "item", header: "Item", value: (r) => r.productName, primary: true },
    { key: "category", header: "Category", value: (r) => r.categoryName ?? null },
    { key: "purpose", header: "Purpose", value: (r) => r.purpose ?? null, cellClassName: "text-xs" },
    { key: "opening", header: "Opening", value: (r) => r.openingQty, format: "num" },
    { key: "in", header: "Purchases", value: (r) => inQty(r), format: "num", render: (r) => `+${fmtQty(inQty(r))}`, cellClassName: "text-emerald-700" },
    { key: "sales", header: "Sales", value: (r) => r.salesQty, format: "num", render: (r) => `-${fmtQty(r.salesQty)}`, cellClassName: "text-rose-700" },
    { key: "internal", header: "Internal use", value: (r) => r.internalUseQty, format: "num", render: (r) => `-${fmtQty(r.internalUseQty)}`, cellClassName: "text-purple-700" },
    { key: "other", header: "Other", value: (r) => otherQty(r), format: "num" },
    { key: "closing", header: "Closing", value: (r) => r.closingQty, format: "num", cellClassName: "font-bold" },
    { key: "unit", header: "Unit", value: (r) => r.unitOfMeasure ?? null },
    { key: "value", header: "Value", value: (r) => Number(r.inventoryValue || 0), format: "money", total: "sum" },
  ], [])
  const grid = useReportGrid(columns, filtered, { sort: { key: "item", dir: "asc" }, totalsLabel: `Total inventory value · ${filtered.length} items` })

  const value = filtered.reduce((s, r) => s + Number(r.inventoryValue || 0), 0)
  const out = filtered.filter((r) => r.closingQty <= 0)
  const negative = filtered.filter((r) => r.closingQty < 0)
  const moved = filtered.filter((r) => inQty(r) !== 0 || r.salesQty !== 0 || r.internalUseQty !== 0 || otherQty(r) !== 0)

  const findings: Finding[] = []
  if (negative.length) findings.push({ tone: "warn", text: <><b>{negative.length} item{negative.length === 1 ? "" : "s"}</b> closed below zero ({negative.slice(0, 3).map((r) => r.productName).join(", ")}{negative.length > 3 ? "…" : ""}). More went out than was recorded coming in.</> })
  const zero = out.length - negative.length
  if (zero > 0) findings.push({ tone: "info", text: <><b>{zero} item{zero === 1 ? "" : "s"}</b> ended the period with no stock.</> })
  const idle = filtered.length - moved.length
  if (idle > 0 && filtered.length > 1) findings.push({ tone: "info", text: <>{idle} item{idle === 1 ? "" : "s"} had no movement at all in this period.</> })

  return (
    <GenericReportShell
      title="Inventory balance"
      description="Opening, movements and closing stock for every tracked item."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setSearch("")}
      filters={
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item or category" aria-label="Search item or category"
          className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      }
      filterSummary={{ Search: search }}
      summary={<>
        <KpiTile label="Closing stock value" value={fmt(value)} />
        <KpiTile label="Items" value={filtered.length.toLocaleString()} hint={`${moved.length} moved this period`} />
        <KpiTile label="Out of stock" value={out.length.toLocaleString()} tone={out.length ? "bad" : undefined} hint="Closing quantity zero or less" />
      </>}
      pdf={() => grid.pdf({
        title: "Inventory balance",
        recordLabel: "items",
        summaryCards: [
          { label: "Closing stock value", value: fmt(value) },
          { label: "Items", value: filtered.length.toLocaleString() },
          { label: "Out of stock", value: out.length.toLocaleString(), accent: out.length ? "rose" : undefined },
        ],
      })}
      mobileCards={false}
    >
      {findings.length > 0 && <div className="mb-4 print:hidden"><Findings items={findings} /></div>}
      <ReportGrid grid={grid} rowKey={(r) => r.genericProductId} empty="No inventory items found." />
    </GenericReportShell>
  )
}
