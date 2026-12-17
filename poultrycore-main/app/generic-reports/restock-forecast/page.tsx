"use client"

// Restock forecast: when each item will run out at its recent pace (sales,
// internal use and damage over the last 30 days), and how much to reorder.

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, type Finding } from "@/components/generic/reports/report-parts"
import { getRestockForecast, type GenericRestockForecastRow } from "@/lib/api/generic"

const URGENCY_COLORS: Record<string, string> = {
  Critical: "bg-red-100 text-red-800",
  Urgent: "bg-rose-100 text-rose-800",
  Warning: "bg-amber-100 text-amber-800",
  OK: "bg-emerald-100 text-emerald-800",
}
const URGENCY_ORDER: Record<string, number> = { Critical: 0, Urgent: 1, Warning: 2, OK: 3 }
const NEVER = 9999

export default function RestockForecastPage() {
  const [rows, setRows] = useState<GenericRestockForecastRow[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  useEffect(() => {
    let cancelled = false
    getRestockForecast(30)
      .then((data) => { if (!cancelled) setRows(data ?? []) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  const filtered = useMemo(() => {
    if (!search.trim()) return rows
    const s = search.toLowerCase()
    return rows.filter((r) => r.productName.toLowerCase().includes(s))
  }, [rows, search])

  const columns = useMemo<GridColumn<GenericRestockForecastRow>[]>(() => [
    { key: "item", header: "Item", value: (r) => r.productName, primary: true,
      render: (r) => <><span className="font-medium text-slate-900">{r.productName}</span>{r.unitOfMeasure && <span className="block text-xs text-slate-500">{r.unitOfMeasure}</span>}</> },
    { key: "stock", header: "Stock", value: (r) => r.currentStock, format: "num" },
    { key: "sales", header: "Avg daily sales", value: (r) => r.avgDailySales, format: "num" },
    { key: "internal", header: "Avg daily internal use", value: (r) => r.avgDailyInternalUse, format: "num" },
    { key: "out", header: "Total daily out", value: (r) => r.avgDailyTotalOut, format: "num", cellClassName: "font-medium" },
    { key: "days", header: "Days to run out", value: (r) => (r.daysUntilStockout >= NEVER ? null : Math.round(r.daysUntilStockout)), format: "int" },
    { key: "reorder", header: "Reorder qty", value: (r) => (r.suggestedReorderQty > 0 ? Math.round(r.suggestedReorderQty) : null), format: "int" },
    { key: "urgency", header: "Urgency", value: (r) => r.urgencyLevel,
      render: (r) => <Badge className={`${URGENCY_COLORS[r.urgencyLevel] ?? "bg-slate-100"} hover:${URGENCY_COLORS[r.urgencyLevel]}`}>{r.urgencyLevel}</Badge> },
  ], [])
  // Most urgent first: sort by days to run out (blanks = never, last).
  const grid = useReportGrid(columns, filtered, { sort: { key: "days", dir: "asc" }, totalsLabel: `${filtered.length} items` })

  const count = (lvl: string) => filtered.filter((r) => r.urgencyLevel === lvl).length
  const critical = count("Critical"), urgent = count("Urgent"), warning = count("Warning")
  const toReorder = filtered.filter((r) => r.suggestedReorderQty > 0).length

  const soonest = [...filtered]
    .filter((r) => r.daysUntilStockout < NEVER && (URGENCY_ORDER[r.urgencyLevel] ?? 3) <= 1)
    .sort((a, b) => a.daysUntilStockout - b.daysUntilStockout)
  const findings: Finding[] = []
  if (soonest.length) findings.push({ tone: "warn", text: <>Running out first: {soonest.slice(0, 4).map((r, i) => <span key={r.genericProductId}>{i > 0 && ", "}<b>{r.productName}</b> ({Math.round(r.daysUntilStockout)} day{Math.round(r.daysUntilStockout) === 1 ? "" : "s"})</span>)}{soonest.length > 4 ? "…" : ""}.</> })
  const idle = filtered.filter((r) => r.avgDailyTotalOut === 0 && r.currentStock > 0).length
  if (idle) findings.push({ tone: "info", text: <>{idle} item{idle === 1 ? "" : "s"} in stock had no sales or use in the last 30 days.</> })

  return (
    <GenericReportShell
      title="Restock forecast"
      description="When each item will run out at its recent pace (sales, internal use and damage over the last 30 days), and how much to reorder."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => setSearch("")}
      filters={
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item" aria-label="Search item"
          className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      }
      filterSummary={{ Search: search }}
      summary={<>
        <KpiTile label="Critical" value={critical.toLocaleString()} tone={critical ? "bad" : undefined} />
        <KpiTile label="Urgent" value={urgent.toLocaleString()} tone={urgent ? "bad" : undefined} />
        <KpiTile label="Warning" value={warning.toLocaleString()} />
        <KpiTile label="Items to reorder" value={toReorder.toLocaleString()} hint={`of ${filtered.length} items`} />
      </>}
      pdf={() => grid.pdf({
        title: "Restock forecast",
        recordLabel: "items",
        summaryCards: [
          { label: "Critical", value: String(critical), accent: critical ? "rose" : undefined },
          { label: "Urgent", value: String(urgent) },
          { label: "Warning", value: String(warning) },
          { label: "Items to reorder", value: String(toReorder) },
        ],
      })}
      mobileCards={false}
    >
      {findings.length > 0 && <div className="mb-4 print:hidden"><Findings items={findings} /></div>}
      <ReportGrid grid={grid} rowKey={(r) => r.genericProductId} empty="No items to forecast." />
    </GenericReportShell>
  )
}
