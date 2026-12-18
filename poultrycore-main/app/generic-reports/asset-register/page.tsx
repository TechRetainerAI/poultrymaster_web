"use client"

// Fixed asset register: each capital asset with its cost, depreciation so far
// and book value today, from the assets list (the same read-only figures as
// the Capital assets page). Drafts are not in service; reversed assets never
// happened; both are left out of the money.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { listGenericAssets, type GenericCapitalAsset } from "@/lib/api/generic-assets"
import { useFmt } from "@/lib/currency"

const STATUS_LABEL: Record<string, string> = { Active: "In use", Disposed: "Disposed", Draft: "Draft" }

export default function AssetRegisterPage() {
  const fmt = useFmt()
  const [status, setStatus] = useState("Active")
  const [category, setCategory] = useState("all")
  const [all, setAll] = useState<GenericCapitalAsset[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    listGenericAssets()
      .then((r) => { if (alive) setAll((r ?? []).filter((a) => !a.reversedAt && a.status !== "Reversed")) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const categories = useMemo(() => [...new Set(all.map((a) => a.categoryName || "Uncategorised"))].sort(), [all])
  const rows = useMemo(() => all.filter((a) => (status === "all" ? a.status !== "Draft" : a.status === status) && (category === "all" || (a.categoryName || "Uncategorised") === category)), [all, status, category])

  const columns = useMemo<GridColumn<GenericCapitalAsset>[]>(() => [
    { key: "asset", header: "Asset", value: (r) => r.assetName, primary: true,
      render: (r) => <Link href={`/generic-assets/${r.genericCapitalAssetId}`} className="font-medium text-slate-900 hover:text-emerald-700 hover:underline">
        {r.assetName}<span className="block text-xs font-normal text-slate-500">{[r.assetNumber, r.categoryName, r.location].filter(Boolean).join(" · ")}</span></Link> },
    { key: "acquired", header: "Acquired", value: (r) => r.acquisitionDate, format: "date" },
    { key: "cost", header: "Cost", value: (r) => Number(r.totalCapitalizedCost || 0), format: "money", total: "sum" },
    { key: "residual", header: "Residual value", value: (r) => Number(r.residualValue || 0), format: "money", total: "sum" },
    { key: "life", header: "Useful life", value: (r) => (r.usefulLifeMonths ? `${r.usefulLifeMonths} months` : ""), format: "text" },
    { key: "monthly", header: "Per month", value: (r) => r.monthlyDepreciation ?? null, format: "money", total: "sum" },
    { key: "accum", header: "Depreciated so far", value: (r) => Number(r.accumulatedDepreciation || 0), format: "money", total: "sum" },
    { key: "book", header: "Book value", value: (r) => Number(r.currentBookValue || 0), format: "money", total: "sum", cellClassName: () => "font-semibold" },
    { key: "used", header: "Used up", value: (r) => (r.depreciableAmount ? (Number(r.accumulatedDepreciation || 0) / Number(r.depreciableAmount)) * 100 : null), format: "pct",
      total: (rs) => { const d = rs.reduce((a, r) => a + Number(r.depreciableAmount || 0), 0); return d ? (rs.reduce((a, r) => a + Number(r.accumulatedDepreciation || 0), 0) / d) * 100 : null } },
    { key: "status", header: "Status", value: (r) => (r.isFullyDepreciated && r.status === "Active" ? "Fully depreciated" : STATUS_LABEL[r.status] ?? r.status), format: "text" },
  ], [])
  const grid = useReportGrid(columns, rows, { sort: { key: "book", dir: "desc" }, totalsLabel: `Total · ${rows.length} assets` })

  const cost = rows.reduce((a, r) => a + Number(r.totalCapitalizedCost || 0), 0)
  const accum = rows.reduce((a, r) => a + Number(r.accumulatedDepreciation || 0), 0)
  const book = rows.reduce((a, r) => a + Number(r.currentBookValue || 0), 0)
  const monthly = rows.filter((r) => r.status === "Active" && !r.isFullyDepreciated).reduce((a, r) => a + Number(r.monthlyDepreciation || 0), 0)

  const findings: Finding[] = []
  const notInService = rows.filter((r) => r.status === "Active" && !r.inServiceDate)
  if (notInService.length) findings.push({ tone: "warn", text: <>{notInService.length} {notInService.length === 1 ? "asset has" : "assets have"} no in-service date, so {notInService.length === 1 ? "it is" : "they are"} not being depreciated.</> })
  const noLife = rows.filter((r) => r.status === "Active" && !r.usefulLifeMonths)
  if (noLife.length) findings.push({ tone: "info", text: <>{noLife.length} {noLife.length === 1 ? "asset has" : "assets have"} no useful life set.</> })
  const full = rows.filter((r) => r.status === "Active" && r.isFullyDepreciated)
  if (full.length) findings.push({ tone: "info", text: <>{full.length} {full.length === 1 ? "asset is" : "assets are"} fully depreciated but still in use. Worth checking whether {full.length === 1 ? "it needs" : "they need"} replacing.</> })
  const drafts = all.filter((a) => a.status === "Draft").length
  if (drafts) findings.push({ tone: "info", text: <>{drafts} draft {drafts === 1 ? "asset is" : "assets are"} not counted.</> })

  const byCat = categories.map((c) => ({ c, v: rows.filter((r) => (r.categoryName || "Uncategorised") === c).reduce((a, r) => a + Number(r.currentBookValue || 0), 0) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v)

  return (
    <GenericReportShell
      title="Fixed asset register"
      description="Each asset: what it cost, how much has been depreciated and what it is worth in the books today."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => { setStatus("Active"); setCategory("all") }}
      filters={<>
        <FilterSelect id="asset-status" label="Status" value={status} onChange={setStatus}>
          <option value="Active">In use</option>
          <option value="Disposed">Disposed</option>
          <option value="all">In use and disposed</option>
        </FilterSelect>
        <FilterSelect id="asset-category" label="Category" value={category} onChange={setCategory}>
          <option value="all">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </FilterSelect>
        <span className="text-xs text-slate-500">Values as of today.</span>
      </>}
      filterSummary={{ Status: status === "all" ? "In use and disposed" : STATUS_LABEL[status], Category: category === "all" ? "" : category }}
      summary={<>
        <KpiTile label="Cost" value={fmt(cost)} hint={`${rows.length} assets`} />
        <KpiTile label="Depreciated so far" value={fmt(accum)} />
        <KpiTile label="Book value" value={fmt(book)} tone="good" />
        <KpiTile label="Depreciation a month" value={fmt(monthly)} hint="Assets still depreciating" />
      </>}
      pdf={() => grid.pdf({
        title: "Fixed asset register", recordLabel: "assets", orientation: "landscape",
        summaryCards: [{ label: "Cost", value: fmt(cost) }, { label: "Depreciated so far", value: fmt(accum) }, { label: "Book value", value: fmt(book), accent: "green" }],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Book value by category" data={byCat.slice(0, 8).map((x) => ({ label: x.c, value: x.v, display: fmt(x.v) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every asset is set up and depreciating." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.genericCapitalAssetId} empty="No assets match these filters." />
    </GenericReportShell>
  )
}
