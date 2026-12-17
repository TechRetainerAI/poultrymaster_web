"use client"

// Customer balance: who owes what, who has credit on account, and who is over
// their credit limit. A point-in-time report (today's balances), so no period.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { useFmt } from "@/lib/currency"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"

type Filter = "all" | "owing" | "credit"

const status = (r: GenericCustomer) =>
  r.currentBalance > r.creditLimit && r.creditLimit > 0 ? "Over limit"
    : r.currentBalance > 0 ? "Owing" : r.currentBalance < 0 ? "Credit" : "Clear"

const badge: Record<string, string> = {
  "Over limit": "bg-red-100 text-red-800 hover:bg-red-100",
  Owing: "bg-amber-100 text-amber-800 hover:bg-amber-100",
  Credit: "bg-emerald-100 text-emerald-800 hover:bg-emerald-100",
  Clear: "bg-slate-100 text-slate-700 hover:bg-slate-100",
}

export default function CustomerBalanceReportPage() {
  const fmt = useFmt()
  const [rows, setRows] = useState<GenericCustomer[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<Filter>("all")

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    getCustomers()
      .then((r) => { if (alive) setRows(r) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const active = useMemo(() => rows.filter((r) => r.isActive), [rows])
  const filtered = useMemo(() => {
    let data = active
    if (filter === "owing") data = data.filter((r) => r.currentBalance > 0)
    else if (filter === "credit") data = data.filter((r) => r.currentBalance < 0)
    const q = search.trim().toLowerCase()
    return q ? data.filter((r) => `${r.customerName} ${r.customerType ?? ""} ${r.phoneNumber ?? ""}`.toLowerCase().includes(q)) : data
  }, [active, search, filter])

  const columns = useMemo<GridColumn<GenericCustomer>[]>(() => [
    { key: "customer", header: "Customer", value: (r) => r.customerName, primary: true,
      render: (r) => <Link href={`/generic-customers/${r.genericCustomerId}/ledger`} className="font-medium text-emerald-700 hover:underline">{r.customerName}</Link> },
    { key: "type", header: "Type", value: (r) => r.customerType ?? null },
    { key: "phone", header: "Phone", value: (r) => r.phoneNumber ?? null },
    { key: "balance", header: "Balance", value: (r) => Number(r.currentBalance || 0), format: "money", total: "sum",
      cellClassName: (r) => r.currentBalance > 0 ? "text-red-600 font-medium" : r.currentBalance < 0 ? "text-emerald-700 font-medium" : "text-slate-500" },
    { key: "limit", header: "Credit limit", value: (r) => Number(r.creditLimit || 0), format: "money" },
    { key: "status", header: "Status", value: (r) => status(r),
      render: (r) => <Badge className={badge[status(r)]}>{status(r)}</Badge> },
  ], [])

  const grid = useReportGrid(columns, filtered, { sort: { key: "balance", dir: "desc" }, totalsLabel: `Total · ${filtered.length} customers` })

  const owing = active.filter((r) => r.currentBalance > 0)
  const credit = active.filter((r) => r.currentBalance < 0)
  const totalOwing = owing.reduce((s, r) => s + r.currentBalance, 0)
  const totalCredit = Math.abs(credit.reduce((s, r) => s + r.currentBalance, 0))
  const net = totalOwing - totalCredit
  const overLimit = active.filter((r) => status(r) === "Over limit")

  const topOwing = [...owing].sort((a, b) => b.currentBalance - a.currentBalance).slice(0, 8)
  const findings: Finding[] = []
  if (overLimit.length) findings.push({ tone: "warn", text: <><b>{overLimit.length} customer{overLimit.length === 1 ? " is" : "s are"}</b> over their credit limit, together owing {fmt(overLimit.reduce((s, r) => s + r.currentBalance, 0))}.</> })
  if (totalOwing > 0 && topOwing[0] && topOwing[0].currentBalance / totalOwing >= 0.3)
    findings.push({ tone: "info", text: <><b>{topOwing[0].customerName}</b> accounts for {Math.round((topOwing[0].currentBalance / totalOwing) * 100)}% of everything owed to you.</> })
  if (credit.length) findings.push({ tone: "info", text: <>{credit.length} customer{credit.length === 1 ? " has" : "s have"} {fmt(totalCredit)} of credit on account to use against future sales.</> })

  return (
    <GenericReportShell
      title="Customer balance"
      description="Who owes what, who has credit on account, and who is over their limit. Balances as of today."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => { setSearch(""); setFilter("all") }}
      filters={<>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer, type, phone" aria-label="Search customer, type, phone"
          className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />
        <div className="flex gap-1">
          {(["all", "owing", "credit"] as const).map((f) => (
            <Button key={f} size="sm" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "owing" ? "Owing" : "In credit"}
            </Button>
          ))}
        </div>
      </>}
      filterSummary={{ Search: search, Showing: filter === "all" ? "" : filter === "owing" ? "Owing" : "In credit" }}
      summary={<>
        <KpiTile label="Owed to you" value={fmt(totalOwing)} tone={totalOwing > 0 ? "bad" : undefined} hint={`${owing.length} customers`} />
        <KpiTile label="Credit on account" value={fmt(totalCredit)} tone={totalCredit > 0 ? "good" : undefined} hint={`${credit.length} customers`} />
        <KpiTile label="Net owed to you" value={fmt(net)} tone={net > 0 ? "bad" : net < 0 ? "good" : undefined} />
        <KpiTile label="Over their limit" value={overLimit.length.toLocaleString()} tone={overLimit.length ? "bad" : undefined} hint={`of ${active.length} active customers`} />
      </>}
      pdf={() => grid.pdf({
        title: "Customer balance",
        filename: "customer-balances",
        recordLabel: "customers",
        summaryCards: [
          { label: "Owed to you", value: fmt(totalOwing), accent: "rose" },
          { label: "Credit on account", value: fmt(totalCredit), accent: "green" },
          { label: "Net owed to you", value: fmt(net) },
          { label: "Active customers", value: String(active.length) },
        ],
      })}
      mobileCards={false}
    >
      {owing.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Who owes the most" data={topOwing.map((r) => ({ label: r.customerName, value: r.currentBalance, display: fmt(r.currentBalance) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "No customer is over their credit limit." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.genericCustomerId} empty="No customers match." />
    </GenericReportShell>
  )
}
