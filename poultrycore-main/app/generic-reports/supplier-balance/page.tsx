"use client"

// Supplier balance: what is owed to each active supplier, advances paid, and
// the net position. Point in time: no period.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { TopBars } from "@/components/generic/reports/report-parts"
import { filterByDateAndSearch } from "@/components/ui/list-filters"
import { useFmt } from "@/lib/currency"
import { getSuppliers, type GenericSupplier } from "@/lib/api/generic"

type Filter = "all" | "owed" | "credit"
const statusOf = (r: GenericSupplier) => (r.currentBalance > 0 ? "We owe" : r.currentBalance < 0 ? "Advance" : "Clear")

export default function SupplierBalanceReportPage() {
  const fmtMoney = useFmt()
  const [rows, setRows] = useState<GenericSupplier[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<Filter>("all")

  useEffect(() => {
    let cancelled = false
    getSuppliers()
      .then((data) => { if (!cancelled) setRows(data ?? []) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  const filtered = useMemo(() => {
    let data = rows.filter((r) => r.isActive)
    if (filter === "owed") data = data.filter((r) => r.currentBalance > 0)
    else if (filter === "credit") data = data.filter((r) => r.currentBalance < 0)
    return filterByDateAndSearch(data, { search, searchKeys: ["supplierName", "supplierType", "phoneNumber"] })
  }, [rows, search, filter])

  const totals = useMemo(() => {
    const active = rows.filter((r) => r.isActive)
    const owed = active.filter((r) => r.currentBalance > 0)
    const credit = active.filter((r) => r.currentBalance < 0)
    return {
      totalOwed: owed.reduce((s, r) => s + r.currentBalance, 0),
      owedCount: owed.length,
      totalCredit: Math.abs(credit.reduce((s, r) => s + r.currentBalance, 0)),
      creditCount: credit.length,
      totalSuppliers: active.length,
      top: [...owed].sort((a, b) => b.currentBalance - a.currentBalance).slice(0, 8),
    }
  }, [rows])
  const net = totals.totalOwed - totals.totalCredit

  const columns = useMemo<GridColumn<GenericSupplier>[]>(() => [
    { key: "supplier", header: "Supplier", value: (r) => r.supplierName, primary: true,
      render: (r) => <Link href={`/generic-suppliers/${r.genericSupplierId}/ledger`} className="text-blue-600 hover:underline font-medium">{r.supplierName}</Link> },
    { key: "type", header: "Type", value: (r) => r.supplierType ?? null },
    { key: "phone", header: "Phone", value: (r) => r.phoneNumber ?? null },
    { key: "balance", header: "Balance", value: (r) => Number(r.currentBalance || 0), format: "money", total: "sum",
      cellClassName: (r) => r.currentBalance > 0 ? "text-orange-600 font-medium" : r.currentBalance < 0 ? "text-emerald-700 font-medium" : "text-slate-500" },
    { key: "status", header: "Status", value: statusOf,
      render: (r) => <Badge className={r.currentBalance > 0
        ? "bg-orange-100 text-orange-800 hover:bg-orange-100"
        : r.currentBalance < 0 ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
        : "bg-slate-100 text-slate-700 hover:bg-slate-100"}>{statusOf(r)}</Badge> },
  ], [])
  const grid = useReportGrid(columns, filtered, { sort: { key: "balance", dir: "desc" }, totalsLabel: `Net · ${filtered.length} suppliers` })

  return (
    <GenericReportShell
      title="Supplier balance"
      description="What is owed to suppliers, any advances paid, and the net amount you owe."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => { setSearch(""); setFilter("all") }}
      filters={<>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search supplier, type, phone" aria-label="Search supplier, type, phone"
          className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />
        <div className="flex gap-1">
          {(["all", "owed", "credit"] as const).map((f) => (
            <Button key={f} size="sm" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "owed" ? "We owe" : "Advance paid"}
            </Button>
          ))}
        </div>
      </>}
      filterSummary={{ Search: search, Showing: filter === "owed" ? "We owe" : filter === "credit" ? "Advance paid" : "" }}
      summary={<>
        <KpiTile label="Total owed" value={fmtMoney(totals.totalOwed)} tone={totals.totalOwed > 0 ? "bad" : undefined} hint={`${totals.owedCount} supplier(s)`} />
        <KpiTile label="Advances paid" value={fmtMoney(totals.totalCredit)} tone="good" hint={`${totals.creditCount} supplier(s)`} />
        <KpiTile label="Net you owe" value={fmtMoney(net)} tone={net > 0 ? "bad" : "good"} />
        <KpiTile label="Active suppliers" value={String(totals.totalSuppliers)} />
      </>}
      pdf={() => grid.pdf({
        title: "Supplier balance",
        filename: "supplier-balances",
        recordLabel: "suppliers",
        summaryCards: [
          { label: "Total owed", value: fmtMoney(totals.totalOwed), accent: "rose" },
          { label: "Advances paid", value: fmtMoney(totals.totalCredit), accent: "green" },
          { label: "Net you owe", value: fmtMoney(net) },
          { label: "Active suppliers", value: String(totals.totalSuppliers) },
        ],
      })}
      mobileCards={false}
    >
      {totals.top.length > 1 && (
        <div className="mb-4 print:hidden">
          <TopBars title="Who you owe most" data={totals.top.map((r) => ({ label: r.supplierName, value: r.currentBalance, display: fmtMoney(r.currentBalance) }))} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.genericSupplierId} empty="No suppliers match." />
    </GenericReportShell>
  )
}
