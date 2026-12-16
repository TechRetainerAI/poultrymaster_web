"use client"

// Customer / member payments received.
//
// No new endpoint. spgenericcustomerpayment_history (migration 244) already
// answers this, and lib/api/balances speaks it for all three company types, so
// this page is a view over the same data the Customer Balances page shows.
// A "reports" copy of the same query would have been a second definition of
// money received.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, TopBars, comparisonRange, useReportRange, type CompareMode } from "@/components/generic/reports/report-parts"
import { fmtDate } from "@/components/generic/report-shell"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { listPayments, type PaymentHistoryRow } from "@/lib/api/balances"
import { useFmt } from "@/lib/currency"

// A reversed payment is still shown -- it happened -- but it is not money the
// business kept, so every total leaves it out.
const kept = (rows: PaymentHistoryRow[]) => rows.filter((r) => r.status !== "Reversed")
const received = (rows: PaymentHistoryRow[]) => kept(rows).reduce((s, r) => s + r.totalAmount, 0)

export default function CustomerPaymentsReportPage() {
  const fmt = useFmt()
  const { labels } = useGenericModules()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [rows, setRows] = useState<PaymentHistoryRow[]>([])
  const [before, setBefore] = useState<PaymentHistoryRow[] | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      listPayments("generic", "customer", { from: range.from, to: range.to }),
      prev ? listPayments("generic", "customer", { from: prev.from, to: prev.to }).catch(() => null) : Promise.resolve(null),
    ])
      .then(([now, then]) => { if (alive) { setRows(now ?? []); setBefore(then) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? rows.filter((r) => `${r.paymentNumber ?? r.paymentId} ${r.partyName ?? ""} ${r.paymentMethod ?? ""} ${r.reference ?? ""}`.toLowerCase().includes(q)) : rows
  }, [rows, search])

  const invoices = labels.invoicePlural.toLowerCase()
  const columns = useMemo<GridColumn<PaymentHistoryRow>[]>(() => [
    { key: "date", header: "Date", value: (r) => (r.paymentDate ? String(r.paymentDate).slice(0, 10) : null), format: "date", render: (r) => fmtDate(r.paymentDate) },
    { key: "ref", header: "Payment", value: (r) => r.paymentNumber ?? String(r.paymentId), cellClassName: "font-mono text-xs" },
    { key: "who", header: labels.customer, value: (r) => r.partyName ?? (r.partyId ? `#${r.partyId}` : null), primary: true,
      render: (r) => (r.partyId
        ? <Link href={`/generic-customer-balances?customerId=${r.partyId}`} className="text-emerald-700 hover:underline">{r.partyName ?? `#${r.partyId}`}</Link>
        : (r.partyName ?? "—")) },
    { key: "method", header: "Method", value: (r) => r.paymentMethod ?? null },
    { key: "reference", header: "Reference", value: (r) => r.reference ?? null },
    { key: "applied", header: "Applied to", value: (r) => Number(r.allocationCount ?? 0), format: "int", render: (r) => `${r.allocationCount} ${invoices}` },
    { key: "amount", header: "Amount", value: (r) => r.totalAmount, format: "money", total: (all) => received(all),
      render: (r) => <span className={r.status === "Reversed" ? "line-through text-slate-400" : "font-medium"}>{fmt(r.totalAmount)}</span> },
    { key: "status", header: "Status", value: (r) => r.status ?? null,
      render: (r) => <Badge variant={r.status === "Reversed" ? "outline" : "secondary"}>{r.status}</Badge> },
  ], [labels.customer, invoices, fmt])

  const grid = useReportGrid(columns, filtered, { sort: { key: "date", dir: "desc" }, totalsLabel: `Total received · ${kept(filtered).length} payments` })

  const live = kept(rows)
  const total = received(rows)
  const reversed = rows.length - live.length
  const byMethod = new Map<string, number>()
  live.forEach((r) => { const m = r.paymentMethod || "Unspecified"; byMethod.set(m, (byMethod.get(m) ?? 0) + r.totalAmount) })
  const methods = [...byMethod.entries()].sort((a, b) => b[1] - a[1])
  const cmp = prev ? (now: number, then: number | null) => pctChange(now, then) : () => undefined

  return (
    <GenericReportShell
      title={`${labels.customer} payments`}
      description={`Every payment received in the period, how it was paid, and how many ${invoices} it settled. Reversed payments are listed but not counted.`}
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setSearch(""); setCompare("previous") }}
      filters={<>
        <CompareSelect value={compare} onChange={setCompare} />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search payment, ${labels.customer.toLowerCase()}, method`} aria-label="Search payments"
          className="h-9 w-60 rounded-md border border-slate-300 bg-white px-2 text-sm" />
      </>}
      filterSummary={{ Search: search, "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Received" value={fmt(total)} tone="good" change={cmp(total, before ? received(before) : null)} hint={`${live.length} payments`} />
        <KpiTile label="Reversed" value={reversed.toLocaleString()} tone={reversed > 0 ? "bad" : undefined} hint="Left out of the total" />
        <KpiTile label="Most used method" value={methods[0]?.[0] ?? "—"} hint={methods[0] ? fmt(methods[0][1]) : undefined} />
        <KpiTile label="Average payment" value={fmt(live.length ? total / live.length : 0)} />
      </>}
      pdf={() => grid.pdf({
        title: `${labels.customer} payments`,
        recordLabel: "payments",
        summaryCards: [
          { label: "Received", value: fmt(total), accent: "green" },
          { label: "Payments", value: String(live.length) },
          { label: "Reversed", value: String(reversed), accent: reversed > 0 ? "rose" : undefined },
          { label: "Average", value: fmt(live.length ? total / live.length : 0) },
        ],
      })}
      mobileCards={false}
    >
      {methods.length > 1 && (
        <div className="mb-4 print:hidden">
          <TopBars title="Received by payment method" data={methods.map(([m, v]) => ({ label: m, value: v, display: fmt(v) }))} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => String(r.paymentId)}
        empty={search ? "No payment matches that search." : "No payments in this period."} />
    </GenericReportShell>
  )
}
