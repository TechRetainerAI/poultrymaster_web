"use client"

// Inventory reconciliation: the stock figure each product shows against the
// total of its recorded stock movements. Any difference is "drift".

import { useEffect, useMemo, useState } from "react"
import { CheckCircle2, AlertTriangle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { getInventoryReconciliation, type GenericReconciliationRow } from "@/lib/api/generic"

export default function InventoryReconciliationPage() {
  const [rows, setRows] = useState<GenericReconciliationRow[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [onlyDrift, setOnlyDrift] = useState(false)

  useEffect(() => {
    let cancelled = false
    getInventoryReconciliation()
      .then((data) => { if (!cancelled) setRows(data ?? []) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  const shown = useMemo(() => (onlyDrift ? rows.filter((r) => !r.isReconciled) : rows), [rows, onlyDrift])
  const driftCount = rows.filter((r) => !r.isReconciled).length

  const columns = useMemo<GridColumn<GenericReconciliationRow>[]>(() => [
    { key: "item", header: "Item", value: (r) => r.productName, primary: true },
    { key: "ledger", header: "Total of movements", value: (r) => r.ledgerTotal, format: "num", cellClassName: "font-mono" },
    { key: "cached", header: "Stock shown", value: (r) => r.cachedStock, format: "num", cellClassName: "font-mono" },
    { key: "drift", header: "Difference", value: (r) => r.drift, format: "num",
      cellClassName: (r) => r.drift !== 0 ? "font-mono text-amber-700 font-bold" : "font-mono" },
    { key: "status", header: "Status", value: (r) => (r.isReconciled ? "OK" : "Difference"),
      render: (r) => r.isReconciled
        ? <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100"><CheckCircle2 className="h-3 w-3 mr-1" />OK</Badge>
        : <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100"><AlertTriangle className="h-3 w-3 mr-1" />Difference</Badge> },
  ], [])
  const grid = useReportGrid(columns, shown, { sort: { key: "item", dir: "asc" } })

  return (
    <GenericReportShell
      title="Inventory reconciliation"
      description="The stock each product shows, against the total of its recorded stock movements. Any difference needs a look."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => setOnlyDrift(false)}
      filters={
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={onlyDrift} onChange={(e) => setOnlyDrift(e.target.checked)} className="h-4 w-4" />
          Only items with a difference
        </label>
      }
      filterSummary={{ Showing: onlyDrift ? "Only items with a difference" : "" }}
      summary={<>
        <KpiTile label="Status" value={driftCount === 0 ? "All match" : `${driftCount} with a difference`} tone={driftCount === 0 ? "good" : "bad"} />
        <KpiTile label="Tracked items" value={rows.length.toLocaleString()} />
      </>}
      pdf={() => grid.pdf({
        title: "Inventory reconciliation",
        recordLabel: "items",
        summaryCards: [
          { label: "Status", value: driftCount === 0 ? "All match" : `${driftCount} with a difference`, accent: driftCount === 0 ? "green" : "rose" },
          { label: "Tracked items", value: String(rows.length) },
        ],
      })}
      mobileCards={false}
    >
      <ReportGrid grid={grid} rowKey={(r) => r.genericProductId}
        rowClassName={(r) => (r.isReconciled ? undefined : "bg-amber-50")}
        empty={onlyDrift ? "Every item matches." : "No tracked items."} />
    </GenericReportShell>
  )
}
