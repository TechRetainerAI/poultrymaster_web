"use client"

// Cash Movement: every cash inflow and outflow, by account and source type.
// The table pages through the rows on screen; sorting, totals, PDF and Excel
// always cover every row that matches the filters.

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { filterByDateAndSearch } from "@/components/ui/list-filters"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, TopBars, useReportRange } from "@/components/generic/reports/report-parts"
import { listCashTransactions, getCashAccounts, type GenericCashTransaction } from "@/lib/api/generic"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { useFmt } from "@/lib/currency"

export default function CashMovementReportPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [rows, setRows] = useState<GenericCashTransaction[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [accountFilter, setAccountFilter] = useState("ALL")
  const [directionFilter, setDirectionFilter] = useState("ALL")
  const [accounts, setAccounts] = useState<{ id: number; name: string }[]>([])

  useEffect(() => {
    let alive = true
    Promise.all([listCashTransactions(), getCashAccounts().catch(() => [])])
      .then(([txns, accts]) => {
        if (!alive) return
        setRows(txns)
        setAccounts(accts.map((a) => ({ id: a.genericCashAccountId, name: a.accountName })))
      })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const filtered = useMemo(() => {
    let data = rows
    if (range.from) data = data.filter((r) => r.transactionDate.slice(0, 10) >= range.from)
    if (range.to) data = data.filter((r) => r.transactionDate.slice(0, 10) <= range.to)
    if (accountFilter !== "ALL") data = data.filter((r) => String(r.genericCashAccountId) === accountFilter)
    if (directionFilter === "IN") data = data.filter((r) => r.amount > 0)
    else if (directionFilter === "OUT") data = data.filter((r) => r.amount < 0)
    return filterByDateAndSearch(data, { search, searchKeys: ["transactionType", "description", "accountName"] })
  }, [rows, range.from, range.to, accountFilter, directionFilter, search])

  const totals = useMemo(() => {
    let cashIn = 0, cashOut = 0
    for (const r of filtered) {
      if (r.amount > 0) cashIn += r.amount
      else cashOut += Math.abs(r.amount)
    }
    return { cashIn, cashOut, net: cashIn - cashOut, count: filtered.length }
  }, [filtered])

  const columns = useMemo<GridColumn<GenericCashTransaction>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.transactionDate, render: (r) => fmtDateTime(r.transactionDate, r), cellClassName: "whitespace-nowrap" },
    { key: "account", header: "Account", value: (r) => r.accountName ?? null },
    { key: "type", header: "Type", value: (r) => r.transactionType,
      render: (r) => (
        <Badge className={r.amount > 0 ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100" : "bg-red-100 text-red-800 hover:bg-red-100"}>
          {r.transactionType}
        </Badge>
      ) },
    { key: "in", header: "Money in", value: (r) => (r.amount > 0 ? r.amount : null), format: "money", total: "sum", cellClassName: "text-emerald-700 font-medium" },
    { key: "out", header: "Money out", value: (r) => (r.amount < 0 ? Math.abs(r.amount) : null), format: "money", total: "sum", cellClassName: "text-red-600 font-medium" },
    { key: "description", header: "Description", value: (r) => r.description ?? null, cellClassName: "max-w-xs text-slate-600" },
  ], [])

  const grid = useReportGrid(columns, filtered, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total · ${filtered.length} movements` })
  // Page the SORTED rows on screen; totals and exports stay on all of them.
  const pg = usePagination(grid.rows)

  const byType = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of filtered) m.set(r.transactionType, (m.get(r.transactionType) ?? 0) + Math.abs(r.amount))
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  }, [filtered])

  const accountName = accounts.find((a) => String(a.id) === accountFilter)?.name
  const directionLabel = directionFilter === "IN" ? "Money in" : directionFilter === "OUT" ? "Money out" : ""

  return (
    <GenericReportShell
      title="Cash movement"
      description="Every cash inflow and outflow across all accounts."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setAccountFilter("ALL"); setDirectionFilter("ALL") }}
      filters={<>
        <FilterSelect id="cm-account" label="Account" value={accountFilter} onChange={setAccountFilter}>
          <option value="ALL">All accounts</option>
          {accounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
        </FilterSelect>
        <FilterSelect id="cm-direction" label="Direction" value={directionFilter} onChange={setDirectionFilter}>
          <option value="ALL">In and out</option>
          <option value="IN">Money in</option>
          <option value="OUT">Money out</option>
        </FilterSelect>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search type, description…" aria-label="Search type or description"
          className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Account: accountName ?? "", Direction: directionLabel, Search: search }}
      summary={<>
        <KpiTile label="Money in" value={fmt(totals.cashIn)} tone="good" hint="All money received" />
        <KpiTile label="Money out" value={fmt(totals.cashOut)} tone="bad" hint="All money paid out" />
        <KpiTile label="Net movement" value={fmt(totals.net)} tone={totals.net >= 0 ? "good" : "bad"} hint="In − out" />
        <KpiTile label="Movements" value={totals.count.toLocaleString()} hint="In this period" />
      </>}
      pdf={() => grid.pdf({
        title: "Cash movement",
        filename: "cash-movement",
        recordLabel: "cash movements",
        totalBeforeFilters: rows.length,
        summaryCards: [
          { label: "Money in", value: fmt(totals.cashIn), accent: "green" },
          { label: "Money out", value: fmt(totals.cashOut), accent: "rose" },
          { label: "Net movement", value: fmt(totals.net) },
          { label: "Movements", value: String(totals.count) },
        ],
      })}
      mobileCards={false}
    >
      {byType.length > 1 && (
        <div className="mb-4 print:hidden">
          <TopBars title="Where the money moved, by type" note="Money in and out together"
            data={byType.map(([label, value]) => ({ label, value, display: fmt(value) }))} />
        </div>
      )}
      <ReportGrid grid={{ ...grid, rows: pg.pageItems }} rowKey={(r) => r.genericCashTransactionId} empty="No cash movements found." />
      {filtered.length > 0 && <DataPagination {...pg.paginationProps} className="px-1 pt-3" />}
    </GenericReportShell>
  )
}
