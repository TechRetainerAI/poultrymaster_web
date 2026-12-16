"use client"

// Invoice aging: unpaid balances on issued invoices, by how long each has been
// overdue.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { useFmt } from "@/lib/currency"
import { getInvoiceDocuments, type InvoiceDocumentRow } from "@/lib/api/generic-invoice-documents"

type AgingBucket = "notDue" | "1-30" | "31-60" | "61-90" | "90+"
const BUCKETS: AgingBucket[] = ["notDue", "1-30", "31-60", "61-90", "90+"]

function bucket(daysUntilDue: number | null): AgingBucket {
  if (daysUntilDue === null || daysUntilDue >= 0) return "notDue"
  const overdue = Math.abs(daysUntilDue)
  if (overdue <= 30) return "1-30"
  if (overdue <= 60) return "31-60"
  if (overdue <= 90) return "61-90"
  return "90+"
}

const BUCKET_LABELS: Record<AgingBucket, string> = {
  notDue: "Not yet due", "1-30": "1–30 days", "31-60": "31–60 days", "61-90": "61–90 days", "90+": "Over 90 days",
}
const BUCKET_COLORS: Record<AgingBucket, string> = {
  notDue: "bg-emerald-100 text-emerald-800 hover:bg-emerald-100",
  "1-30": "bg-amber-100 text-amber-800 hover:bg-amber-100",
  "31-60": "bg-orange-100 text-orange-800 hover:bg-orange-100",
  "61-90": "bg-rose-100 text-rose-800 hover:bg-rose-100",
  "90+": "bg-red-100 text-red-900 hover:bg-red-100",
}

const daysOverdue = (r: InvoiceDocumentRow) => (r.daysUntilDue !== null && r.daysUntilDue < 0 ? Math.abs(r.daysUntilDue) : 0)

export default function InvoiceAgingReportPage() {
  const fmt = useFmt()
  const [rows, setRows] = useState<InvoiceDocumentRow[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    // Only issued invoices with something still unpaid matter for aging.
    getInvoiceDocuments({ documentStatus: "Issued" })
      .then((all) => { if (alive) setRows(all.filter((r) => r.balance > 0)) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? rows.filter((r) => `${r.invoiceNumber} ${r.customerBillingName ?? ""} ${r.projectName ?? ""}`.toLowerCase().includes(q)) : rows
  }, [rows, search])

  const columns = useMemo<GridColumn<InvoiceDocumentRow>[]>(() => [
    { key: "invoice", header: "Invoice #", value: (r) => r.invoiceNumber,
      render: (r) => <Link href={`/generic-invoice-documents/${r.genericInvoiceDocumentId}`} className="text-emerald-700 hover:underline font-mono text-xs">{r.invoiceNumber}</Link> },
    { key: "customer", header: "Customer", value: (r) => r.customerBillingName ?? null, primary: true },
    { key: "project", header: "Project", value: (r) => r.projectName ?? null, cellClassName: "text-xs text-slate-500" },
    { key: "issued", header: "Issued", value: (r) => r.issueDate, format: "date" },
    { key: "due", header: "Due", value: (r) => r.dueDate ?? null, format: "date", cellClassName: (r) => r.isOverdue ? "text-rose-700 font-medium" : undefined },
    { key: "days", header: "Days overdue", value: (r) => daysOverdue(r), format: "int", align: "right" },
    { key: "total", header: "Invoice total", value: (r) => r.totalAmount, format: "money", total: "sum" },
    { key: "balance", header: "Unpaid", value: (r) => r.balance, format: "money", total: "sum",
      cellClassName: (r) => r.isOverdue ? "text-rose-700 font-semibold" : "font-semibold" },
    { key: "aging", header: "Aging", value: (r) => BUCKET_LABELS[bucket(r.daysUntilDue)],
      render: (r) => { const b = bucket(r.daysUntilDue); return <Badge className={BUCKET_COLORS[b]}>{BUCKET_LABELS[b]}</Badge> } },
  ], [])

  const grid = useReportGrid(columns, filtered, { sort: { key: "days", dir: "desc" }, totalsLabel: `Total · ${filtered.length} invoices` })

  const totals: Record<AgingBucket, number> = { notDue: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }
  const counts: Record<AgingBucket, number> = { notDue: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }
  for (const r of rows) { const b = bucket(r.daysUntilDue); totals[b] += r.balance; counts[b]++ }
  const totalOutstanding = rows.reduce((s, r) => s + r.balance, 0)
  const overdue = totalOutstanding - totals.notDue

  const findings: Finding[] = []
  if (totals["90+"] > 0) findings.push({ tone: "warn", text: <><b>{counts["90+"]} invoice{counts["90+"] === 1 ? " is" : "s are"}</b> more than 90 days overdue ({fmt(totals["90+"])}). These are the hardest to collect.</> })
  if (totalOutstanding > 0) findings.push({ tone: overdue > 0 ? "info" : "good", text: <>{Math.round((overdue / totalOutstanding) * 100)}% of what is unpaid is already past its due date.</> })
  const oldest = [...rows].sort((a, b) => daysOverdue(b) - daysOverdue(a))[0]
  if (oldest && daysOverdue(oldest) > 0) findings.push({ tone: "info", text: <>Oldest: <b>{oldest.invoiceNumber}</b> to {oldest.customerBillingName ?? "a walk-in customer"}, {daysOverdue(oldest)} days overdue.</> })

  return (
    <GenericReportShell
      title="Invoice aging"
      description="Unpaid balances on issued invoices, grouped by how long they have been overdue."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => setSearch("")}
      filters={<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice #, customer, project" aria-label="Search invoice, customer or project"
        className="h-9 w-64 rounded-md border border-slate-300 bg-white px-2 text-sm" />}
      filterSummary={{ Search: search }}
      summary={<>
        <KpiTile label="Unpaid" value={fmt(totalOutstanding)} tone={totalOutstanding > 0 ? "bad" : undefined} hint={`${rows.length} invoices`} />
        <KpiTile label="Not yet due" value={fmt(totals.notDue)} tone="good" hint={`${counts.notDue} invoices`} />
        <KpiTile label="Overdue" value={fmt(overdue)} tone={overdue > 0 ? "bad" : undefined} hint={`${rows.length - counts.notDue} invoices`} />
        <KpiTile label="Over 90 days" value={fmt(totals["90+"])} tone={totals["90+"] > 0 ? "bad" : undefined} hint={`${counts["90+"]} invoices`} />
      </>}
      pdf={() => grid.pdf({
        title: "Invoice aging",
        filename: "invoice-aging",
        recordLabel: "invoices",
        summaryCards: [
          { label: "Unpaid", value: fmt(totalOutstanding), accent: "rose" },
          ...BUCKETS.map((b) => ({ label: BUCKET_LABELS[b], value: `${fmt(totals[b])} (${counts[b]})`, accent: (b === "notDue" ? "green" : totals[b] > 0 ? "rose" : undefined) as "green" | "rose" | undefined })),
        ],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Unpaid by age"
              data={BUCKETS.map((b) => ({ label: `${BUCKET_LABELS[b]} (${counts[b]})`, value: totals[b], display: fmt(totals[b]) }))} />
          </div>
          <Findings items={findings} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.genericInvoiceDocumentId}
        empty={search ? "No invoice matches that search." : "No unpaid invoices."} />
    </GenericReportShell>
  )
}
