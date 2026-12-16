"use client"

// Who owes money and how old it is.
//
// No new endpoint: spgenericcustomerbalances (migration 244) already returns
// the balance, the overdue part, the oldest open document and the last payment
// date. The Customer Balances PAGE is for working the list -- take a payment,
// open a statement. This is the report: aged, printable, sorted worst first.
//
// Balances are a position, not a period: by default everything open counts.
// The optional dates narrow which documents count.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Phone } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { fmtDate } from "@/components/generic/report-shell"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { listBalances, type PartyBalanceRow, type BalanceStatusFilter } from "@/lib/api/balances"
import { useFmt } from "@/lib/currency"

/** Days since the oldest open document — the age of the debt, not of the party. */
function ageDays(oldest?: string | null): number | null {
  if (!oldest) return null
  const ms = Date.now() - new Date(oldest).getTime()
  return Math.max(0, Math.floor(ms / 86_400_000))
}

const SHOW: { v: BalanceStatusFilter; label: string }[] = [
  { v: "Overdue", label: "Overdue only" },
  { v: "All", label: "Everything open" },
  { v: "Unpaid", label: "Not paid at all" },
  { v: "Partial", label: "Part paid" },
]

export default function UnpaidCustomersReportPage() {
  const fmt = useFmt()
  const { labels } = useGenericModules()
  const [status, setStatus] = useState<BalanceStatusFilter>("Overdue")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [rows, setRows] = useState<PartyBalanceRow[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  useEffect(() => {
    if (from && to && from > to) return
    let alive = true
    setBusy(true); setError(null)
    listBalances("generic", "customer", { from, to, status })
      .then((r) => { if (alive) setRows(r ?? []) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [from, to, status])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? rows.filter((r) => `${r.partyName} ${r.contactPhone ?? ""} ${r.contactEmail ?? ""}`.toLowerCase().includes(q)) : rows
  }, [rows, search])

  const columns = useMemo<GridColumn<PartyBalanceRow>[]>(() => [
    { key: "customer", header: labels.customer, value: (r) => r.partyName, primary: true,
      render: (r) => <Link href={`/generic-customer-balances?customerId=${r.partyId}`} className="font-medium text-emerald-700 hover:underline">{r.partyName}</Link> },
    { key: "contact", header: "Contact", value: (r) => r.contactPhone ?? r.contactEmail ?? null,
      render: (r) => r.contactPhone
        ? <a href={`tel:${r.contactPhone}`} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900"><Phone className="h-3 w-3" aria-hidden />{r.contactPhone}</a>
        : (r.contactEmail ?? "—") },
    { key: "open", header: "Open", value: (r) => r.openDocumentCount, format: "int", total: "sum" },
    { key: "owed", header: "Owed", value: (r) => r.totalBalance, format: "money", total: "sum", cellClassName: "font-semibold" },
    { key: "overdue", header: "Overdue", value: (r) => (r.overdueAmount > 0 ? r.overdueAmount : null), format: "money", total: "sum", cellClassName: "text-rose-600" },
    { key: "age", header: "Age (days)", value: (r) => ageDays(r.oldestDocumentDate), format: "int" },
    { key: "last", header: "Last payment", value: (r) => (r.lastPaymentDate ? String(r.lastPaymentDate).slice(0, 10) : null), format: "date", render: (r) => fmtDate(r.lastPaymentDate) },
    { key: "terms", header: "Terms (days)", value: (r) => (r.paymentTermsDays ? r.paymentTermsDays : null), format: "int" },
  ], [labels.customer])

  const grid = useReportGrid(columns, filtered, { sort: { key: "overdue", dir: "desc" }, totalsLabel: `Total · ${filtered.length} ${labels.customerPlural.toLowerCase()}` })

  const totalOwed = rows.reduce((s, r) => s + r.totalBalance, 0)
  const totalOverdue = rows.reduce((s, r) => s + r.overdueAmount, 0)
  const oldest = rows.reduce<number | null>((worst, r) => {
    const a = ageDays(r.oldestDocumentDate)
    return a !== null && (worst === null || a > worst) ? a : worst
  }, null)
  const top = [...rows].sort((a, b) => b.totalBalance - a.totalBalance).slice(0, 8)

  const findings: Finding[] = []
  const neverPaid = rows.filter((r) => !r.lastPaymentDate && r.totalBalance > 0)
  if (neverPaid.length) findings.push({ tone: "warn", text: <>{neverPaid.length} {neverPaid.length === 1 ? labels.customer.toLowerCase() + " has" : labels.customerPlural.toLowerCase() + " have"} never made a payment.</> })
  const noContact = rows.filter((r) => !r.contactPhone && !r.contactEmail)
  if (noContact.length) findings.push({ tone: "info", text: <>{noContact.length} {noContact.length === 1 ? "has" : "have"} no phone or email on record, so cannot be chased.</> })
  if (oldest !== null && oldest > 90) findings.push({ tone: "warn", text: <>The oldest unpaid debt is {oldest} days old.</> })

  return (
    <GenericReportShell
      title={`Unpaid ${labels.customerPlural.toLowerCase()}`}
      description={`Open ${labels.invoicePlural.toLowerCase()}, what is already late, and how to reach whoever owes it.`}
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => { setStatus("Overdue"); setFrom(""); setTo(""); setSearch("") }}
      filters={<>
        <FilterSelect id="unpaid-show" label="Show" value={status} onChange={(v) => setStatus(v as BalanceStatusFilter)}>
          {SHOW.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
        </FilterSelect>
        <div className="flex items-center gap-1.5">
          <Label htmlFor="unpaid-from" className="text-xs text-slate-600 whitespace-nowrap">Documents from</Label>
          <Input id="unpaid-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        </div>
        <div className="flex items-center gap-1.5">
          <Label htmlFor="unpaid-to" className="text-xs text-slate-600 whitespace-nowrap">to</Label>
          <Input id="unpaid-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        </div>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${labels.customer.toLowerCase()} or contact`} aria-label="Search"
          className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Show: SHOW.find((s) => s.v === status)?.label, "Documents from": from, "Documents to": to, Search: search }}
      summary={<>
        <KpiTile label={`${labels.customerPlural} owing`} value={rows.length.toLocaleString()} />
        <KpiTile label="Total owed" value={fmt(totalOwed)} tone={totalOwed > 0 ? "bad" : undefined} />
        <KpiTile label="Already overdue" value={fmt(totalOverdue)} tone={totalOverdue > 0 ? "bad" : undefined} />
        <KpiTile label="Oldest debt" value={oldest === null ? "—" : `${oldest} days`} />
      </>}
      pdf={() => grid.pdf({
        title: `Unpaid ${labels.customerPlural.toLowerCase()}`,
        recordLabel: labels.customerPlural.toLowerCase(),
        summaryCards: [
          { label: `${labels.customerPlural} owing`, value: String(rows.length) },
          { label: "Total owed", value: fmt(totalOwed), accent: "rose" },
          { label: "Already overdue", value: fmt(totalOverdue), accent: totalOverdue > 0 ? "rose" : undefined },
          { label: "Oldest debt", value: oldest === null ? "—" : `${oldest} days` },
        ],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Who owes the most" note="Bar = owed · dark part = overdue"
              data={top.map((r) => ({ label: r.partyName, value: r.totalBalance, inner: r.overdueAmount, display: fmt(r.totalBalance) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Everyone who owes has paid something and can be reached." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.partyId}
        empty={search ? "No one matches that search." : `Nothing outstanding. Every ${labels.invoice.toLowerCase()} in this range is settled.`} />
    </GenericReportShell>
  )
}
