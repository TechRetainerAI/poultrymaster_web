"use client"

// Inventory value: stock on hand at cost and at selling price, by category,
// and (611) the same stock by project / General / Unassigned, valued from its
// cost layers. Point in time: no period.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { TopBars } from "@/components/generic/reports/report-parts"
import { getInventoryValueReport, type GenericInventoryValueReport } from "@/lib/api/generic"
import { getStockByScope, type StockByScope } from "@/lib/api/generic-stock-movements"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { useFmt } from "@/lib/currency"

type CategoryRow = GenericInventoryValueReport["byCategory"][number]
interface ScopeRow { scope: string; items: number; value: number; deferred: number; order: number }

export default function InventoryValuePage() {
  const fmt = useFmt()
  const [report, setReport] = useState<GenericInventoryValueReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const { enabled: projectsOn } = useProjectsEnabled()
  const [byScope, setByScope] = useState<StockByScope[] | null>(null)

  useEffect(() => {
    if (!projectsOn) return
    getStockByScope().then(setByScope).catch(() => setByScope(null))
  }, [projectsOn])

  useEffect(() => {
    let cancelled = false
    getInventoryValueReport()
      .then((data) => { if (!cancelled) setReport(data) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  const scopeRows = useMemo<ScopeRow[]>(() => {
    const m = new Map<string, ScopeRow>()
    for (const it of byScope ?? []) for (const s of it.scopes) {
      if (!(s.quantity > 0)) continue
      const k = `${s.scopeKind}:${s.projectId ?? ""}`
      const r = m.get(k) ?? { scope: s.scope, items: 0, value: 0, deferred: 0, order: s.scopeKind === "General" ? 0 : s.scopeKind === "Project" ? 1 : 2 }
      r.items += 1; r.value += Number(s.acquisitionValue || 0); r.deferred += Number(s.deferredValue || 0)
      m.set(k, r)
    }
    return [...m.values()].sort((a, b) => a.order - b.order || a.scope.localeCompare(b.scope))
  }, [byScope])

  const categories = report?.byCategory ?? []
  const columns = useMemo<GridColumn<CategoryRow>[]>(() => [
    { key: "category", header: "Category", value: (r) => r.categoryName, primary: true },
    { key: "products", header: "Products", value: (r) => Number(r.productCount || 0), format: "int", total: "sum" },
    { key: "units", header: "Units", value: (r) => Number(r.totalUnits || 0), format: "num", total: "sum" },
    { key: "cost", header: "Cost value", value: (r) => Number(r.totalCostValue || 0), format: "money", total: "sum" },
    { key: "retail", header: "Retail value", value: (r) => Number(r.totalRetailValue || 0), format: "money", total: "sum" },
    { key: "margin", header: "Potential margin", value: (r) => Number(r.totalRetailValue || 0) - Number(r.totalCostValue || 0), format: "money", total: "sum",
      cellClassName: "text-emerald-700 font-semibold" },
  ], [])
  const grid = useReportGrid(columns, categories, { sort: { key: "cost", dir: "desc" }, totalsLabel: `Total · ${categories.length} categories` })

  const scopeColumns = useMemo<GridColumn<ScopeRow>[]>(() => [
    { key: "scope", header: "Project / scope", value: (r) => r.scope, primary: true },
    { key: "items", header: "Items held", value: (r) => r.items, format: "int", total: "sum" },
    { key: "value", header: "Acquisition value", value: (r) => r.value, format: "money", total: "sum" },
    { key: "deferred", header: "Not yet expensed", value: (r) => r.deferred, format: "money", total: "sum" },
  ], [])
  const scopeGrid = useReportGrid(scopeColumns, scopeRows, { totalsLabel: "Total" })

  const cost = Number(report?.totalCostValue ?? 0)
  const retail = Number(report?.totalRetailValue ?? 0)
  const top = [...categories].sort((a, b) => b.totalCostValue - a.totalCostValue).slice(0, 8)

  return (
    <GenericReportShell
      title="Inventory value"
      description="What your stock on hand is worth today, at cost and at selling price."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      summary={report ? <>
        <KpiTile label="Total cost value" value={fmt(cost)} />
        <KpiTile label="Total retail value" value={fmt(retail)} tone="good" />
        <KpiTile label="Potential margin" value={fmt(retail - cost)} hint={retail ? `${(((retail - cost) / retail) * 100).toFixed(1)}% of retail value` : undefined} />
        <KpiTile label="Products" value={Number(report.productCount ?? 0).toLocaleString()} hint={`${categories.length} categories`} />
      </> : undefined}
      pdf={() => grid.pdf({
        title: "Inventory value",
        recordLabel: "categories",
        summaryCards: [
          { label: "Total cost value", value: fmt(cost) },
          { label: "Total retail value", value: fmt(retail), accent: "green" },
          { label: "Potential margin", value: fmt(retail - cost) },
        ],
      })}
      mobileCards={false}
    >
      {top.length > 1 && (
        <div className="mb-4 print:hidden">
          <TopBars title="Where your stock money sits" note="Cost value by category"
            data={top.map((r) => ({ label: r.categoryName, value: r.totalCostValue, display: fmt(r.totalCostValue) }))} />
        </div>
      )}
      <ReportGrid grid={grid} caption="By category" rowKey={(r, i) => r.genericProductCategoryId ?? `row-${i}`} empty="No tracked products." />

      {projectsOn && scopeRows.length > 0 && (
        <div className="mt-6">
          <ReportGrid grid={scopeGrid} caption="By project / contract" rowKey={(r) => r.scope} />
          <p className="mt-2 text-xs text-slate-500">Valued from each item&apos;s own cost records (what it cost), not the product cost price used above.</p>
        </div>
      )}
    </GenericReportShell>
  )
}
