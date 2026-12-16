"use client"

// Collections: invoiced against collected against still outstanding, per
// customer, over all non-voided invoices.

import { useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { useFmt } from "@/lib/currency"
import { getInvoiceDocuments, type InvoiceDocumentRow } from "@/lib/api/generic-invoice-documents"

interface CustomerSummary {
  customerName: string
  invoiceCount: number
  totalInvoiced: number
  totalCollected: number
  totalOutstanding: number
  overdueAmount: number
  hasOverdue: boolean
}

const status = (r: CustomerSummary) => r.totalOutstanding <= 0 ? "Collected" : r.hasOverdue ? "Overdue" : "Owing"
const badge: Record<string, string> = {
  Collected: "bg-emerald-100 text-emerald-800 hover:bg-emerald-100",
  Overdue: "bg-rose-100 text-rose-800 hover:bg-rose-100",
  Owing: "bg-amber-100 text-amber-800 hover:bg-amber-100",
}

export default function CollectionsReportPage() {
  const fmt = useFmt()
  const [rows, setRows] = useState<InvoiceDocumentRow[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    getInvoiceDocuments()
      .then((all) => { if (alive) setRows(all.filter((r) => r.documentStatus !== "Voided")) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const customers = useMemo(() => {
    const map = new Map<string, CustomerSummary>()
    for (const r of rows) {
      const name = r.customerBillingName || "Walk-in"
      const c = map.get(name) ?? { customerName: name, invoiceCount: 0, totalInvoiced: 0, totalCollected: 0, totalOutstanding: 0, overdueAmount: 0, hasOverdue: false }
      c.invoiceCount++
      c.totalInvoiced += r.totalAmount
      c.totalCollected += r.amountPaid
      c.totalOutstanding += r.balance
      if (r.isOverdue) { c.overdueAmount += r.balance; c.hasOverdue = true }
      map.set(name, c)
    }
    return Array.from(map.values())
  }, [rows])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? customers.filter((c) => c.customerName.toLowerCase().includes(q)) : customers
  }, [customers, search])

  const columns = useMemo<GridColumn<CustomerSummary>[]>(() => [
    { key: "customer", header: "Customer", value: (r) => r.customerName, primary: true },
    { key: "invoices", header: "Invoices", value: (r) => r.invoiceCount, format: "int", total: "sum" },
    { key: "invoiced", header: "Invoiced", value: (r) => r.totalInvoiced, format: "money", total: "sum" },
    { key: "collected", header: "Collected", value: (r) => r.totalCollected, format: "money", total: "sum", cellClassName: "text-emerald-700" },
    { key: "outstanding", header: "Outstanding", value: (r) => r.totalOutstanding, format: "money", total: "sum",
      cellClassName: (r) => r.totalOutstanding > 0 ? "text-rose-700 font-semibold" : "font-semibold" },
    { key: "overdue", header: "Overdue", value: (r) => r.overdueAmount, format: "money", total: "sum",
      cellClassName: (r) => r.overdueAmount > 0 ? "text-rose-700" : undefined },
    { key: "status", header: "Status", value: (r) => status(r), render: (r) => <Badge className={badge[status(r)]}>{status(r)}</Badge> },
  ], [])

  const grid = useReportGrid(columns, filtered, { sort: { key: "outstanding", dir: "desc" }, totalsLabel: `Total · ${filtered.length} customers` })

  const invoiced = rows.reduce((s, r) => s + r.totalAmount, 0)
  const collected = rows.reduce((s, r) => s + r.amountPaid, 0)
  const outstanding = rows.reduce((s, r) => s + r.balance, 0)
  const overdue = rows.filter((r) => r.isOverdue).reduce((s, r) => s + r.balance, 0)
  const rate = invoiced > 0 ? Math.round((collected / invoiced) * 100) : 0

  const topOwing = [...customers].filter((c) => c.totalOutstanding > 0).sort((a, b) => b.totalOutstanding - a.totalOutstanding).slice(0, 8)
  const findings: Finding[] = []
  const overdueCustomers = customers.filter((c) => c.hasOverdue && c.totalOutstanding > 0)
  if (overdueCustomers.length) findings.push({ tone: "warn", text: <><b>{overdueCustomers.length} customer{overdueCustomers.length === 1 ? " has" : "s have"}</b> overdue invoices worth {fmt(overdue)}.</> })
  if (invoiced > 0) findings.push({ tone: rate >= 80 ? "good" : "info", text: <>You have collected {rate}% of everything invoiced.</> })
  if (outstanding > 0 && topOwing[0] && topOwing[0].totalOutstanding / outstanding >= 0.3)
    findings.push({ tone: "info", text: <><b>{topOwing[0].customerName}</b> holds {Math.round((topOwing[0].totalOutstanding / outstanding) * 100)}% of what is still to collect.</> })

  return (
    <GenericReportShell
      title="Collections"
      description="How much has been invoiced, collected, and what is still to collect, by customer."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => setSearch("")}
      filters={<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer" aria-label="Search customer"
        className="h-9 w-56 rounded-md border border-slate-300 bg-white px-2 text-sm" />}
      filterSummary={{ Search: search }}
      summary={<>
        <KpiTile label="Invoiced" value={fmt(invoiced)} hint={`${rows.length} invoices · ${customers.length} customers`} />
        <KpiTile label="Collected" value={fmt(collected)} tone="good" hint={`${rate}% of invoiced`} />
        <KpiTile label="Still to collect" value={fmt(outstanding)} tone={outstanding > 0 ? "bad" : "good"} />
        <KpiTile label="Overdue" value={fmt(overdue)} tone={overdue > 0 ? "bad" : undefined} />
      </>}
      pdf={() => grid.pdf({
        title: "Collections",
        filename: "collections",
        recordLabel: "customers",
        summaryCards: [
          { label: "Invoiced", value: fmt(invoiced) },
          { label: "Collected", value: `${fmt(collected)} (${rate}%)`, accent: "green" },
          { label: "Still to collect", value: fmt(outstanding), accent: outstanding > 0 ? "rose" : "green" },
          { label: "Overdue", value: fmt(overdue), accent: overdue > 0 ? "rose" : undefined },
        ],
      })}
      mobileCards={false}
    >
      {customers.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Most still to collect" note="Bar = outstanding · dark part = overdue"
              data={topOwing.map((c) => ({ label: c.customerName, value: c.totalOutstanding, inner: c.overdueAmount, display: fmt(c.totalOutstanding) }))}
              empty="Everything invoiced has been collected." />
          </div>
          <Findings items={findings} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.customerName} empty={search ? "No customer matches that search." : "No invoices yet."} />
    </GenericReportShell>
  )
}
