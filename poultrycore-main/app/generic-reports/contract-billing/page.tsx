"use client"

// Contract billing & collections: for each contract, its value, what has been
// billed (income recorded), what is still to bill, what the customer has paid
// and what they still owe. Same figures as Compare projects (spgenericproject_compare).

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { KindFilter, StatusFilter, projectLabel, statusMatches } from "@/components/generic/reports/project-filters"
import { compareProjects, statusLabel, type ProjectSummary } from "@/lib/api/generic-projects"
import { useFmt } from "@/lib/currency"

type Row = ProjectSummary & { value: number | null; toBill: number | null; collectedPct: number | null; late: boolean }

const today = () => new Date().toISOString().slice(0, 10)

export default function ContractBillingPage() {
  const fmt = useFmt()
  const [status, setStatus] = useState("open")
  const [kind, setKind] = useState("Contract")
  const [all, setAll] = useState<ProjectSummary[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    compareProjects(null, {})
      .then((c) => { if (alive) setAll(c.projects ?? []) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const rows = useMemo<Row[]>(() => all
    .filter((p) => statusMatches(status, p.status) && (kind === "all" || p.kind === kind))
    .map((p) => {
      const value = p.awardValue ?? null
      const toBill = value == null ? null : p.remainingAwardValue ?? Math.max(0, value - p.revenue)
      const due = p.actualEndDate ?? p.expectedEndDate
      return { ...p, value, toBill,
        collectedPct: p.revenue ? (p.customerCashReceived / p.revenue) * 100 : null,
        late: !p.actualEndDate && !!due && due.slice(0, 10) < today() && p.status !== "Completed" }
    }), [all, status, kind])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "contract", header: "Contract", value: (r) => projectLabel(r), primary: true,
      render: (r) => <Link href={`/generic-projects/${r.projectId}`} className="font-medium text-slate-900 hover:text-emerald-700 hover:underline">
        {projectLabel(r)}<span className="block text-xs font-normal text-slate-500">{r.customerName ?? "No customer"}{r.status ? ` · ${statusLabel(r.status)}` : ""}</span></Link> },
    { key: "value", header: "Contract value", value: (r) => r.value, format: "money", total: "sum" },
    { key: "billed", header: "Billed", value: (r) => r.revenue, format: "money", total: "sum" },
    { key: "toBill", header: "Still to bill", value: (r) => r.toBill, format: "money", total: "sum" },
    { key: "received", header: "Received", value: (r) => r.customerCashReceived, format: "money", total: "sum" },
    { key: "owed", header: "Customer owes", value: (r) => r.receivable, format: "money", total: "sum",
      cellClassName: (r) => (r.receivable > 0 ? "font-semibold" : undefined) },
    { key: "overdue", header: "Overdue", value: (r) => r.overdueReceivable, format: "money", total: "sum",
      cellClassName: (r) => (r.overdueReceivable > 0 ? "text-rose-700 font-semibold" : undefined) },
    { key: "advance", header: "Paid in advance", value: (r) => r.customerAdvances, format: "money", total: "sum" },
    { key: "collected", header: "Collected", value: (r) => r.collectedPct, format: "pct",
      total: (rs) => { const b = rs.reduce((a, r) => a + r.revenue, 0); return b ? (rs.reduce((a, r) => a + r.customerCashReceived, 0) / b) * 100 : null } },
    { key: "due", header: "Due", value: (r) => r.actualEndDate ?? r.expectedEndDate ?? null, format: "date",
      cellClassName: (r) => (r.late ? "text-rose-700" : undefined) },
  ], [])
  const grid = useReportGrid(columns, rows, { sort: { key: "owed", dir: "desc" }, totalsLabel: `Total · ${rows.length} ${kind === "Contract" ? "contracts" : "projects"}` })

  const sum = (f: (r: Row) => number | null) => rows.reduce((a, r) => a + (f(r) ?? 0), 0)
  const value = sum((r) => r.value), billed = sum((r) => r.revenue), received = sum((r) => r.customerCashReceived)
  const owed = sum((r) => r.receivable), overdue = sum((r) => r.overdueReceivable), toBill = sum((r) => r.toBill)

  const findings: Finding[] = []
  const od = rows.filter((r) => r.overdueReceivable > 0)
  if (od.length) findings.push({ tone: "warn", text: <><b>{fmt(overdue)}</b> is overdue on {od.length} {od.length === 1 ? "contract" : "contracts"}, most on {projectLabel([...od].sort((a, b) => b.overdueReceivable - a.overdueReceivable)[0])}.</> })
  const late = rows.filter((r) => r.late && (r.toBill ?? 0) > 0)
  if (late.length) findings.push({ tone: "warn", text: <>{late.length} {late.length === 1 ? "contract is" : "contracts are"} past the due date with {fmt(late.reduce((a, r) => a + (r.toBill ?? 0), 0))} still to bill.</> })
  const noValue = rows.filter((r) => r.value == null)
  if (noValue.length) findings.push({ tone: "info", text: <>{noValue.length} {noValue.length === 1 ? "has" : "have"} no contract value, so "still to bill" is blank. Set it on the project's details.</> })
  const over = rows.filter((r) => r.value != null && r.revenue > r.value)
  if (over.length) findings.push({ tone: "info", text: <>{over.length} billed more than the contract value (extra work or a value not updated).</> })

  return (
    <GenericReportShell
      title="Contract billing & collections"
      description="Each contract's value, what has been billed, what is still to bill, what has been received and what is owed."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => { setStatus("open"); setKind("Contract") }}
      filters={<>
        <KindFilter value={kind} onChange={setKind} />
        <StatusFilter value={status} onChange={setStatus} />
        <span className="text-xs text-slate-500">Whole life of each contract, balances as of today.</span>
      </>}
      filterSummary={{ Kind: kind === "all" ? "Projects and contracts" : kind === "Contract" ? "Contracts" : "Projects", Status: status === "open" ? "Open" : status }}
      summary={<>
        <KpiTile label="Contract value" value={fmt(value)} hint={`${fmt(toBill)} still to bill`} />
        <KpiTile label="Billed" value={fmt(billed)} hint={value ? `${((billed / value) * 100).toFixed(0)}% of value` : undefined} />
        <KpiTile label="Received" value={fmt(received)} hint={billed ? `${((received / billed) * 100).toFixed(0)}% of billed` : undefined} tone="good" />
        <KpiTile label="Customers owe" value={fmt(owed)} tone={overdue > 0 ? "bad" : undefined} hint={overdue > 0 ? `${fmt(overdue)} overdue` : "Nothing overdue"} />
      </>}
      pdf={() => grid.pdf({
        title: "Contract billing & collections", recordLabel: "contracts", orientation: "landscape",
        summaryCards: [{ label: "Contract value", value: fmt(value) }, { label: "Billed", value: fmt(billed) }, { label: "Received", value: fmt(received), accent: "green" }, { label: "Customers owe", value: fmt(owed), accent: overdue > 0 ? "rose" : undefined }],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Owed by customer, per contract" note="Red part = overdue"
              data={[...rows].filter((r) => r.receivable > 0).sort((a, b) => b.receivable - a.receivable).slice(0, 8)
                .map((r) => ({ label: projectLabel(r), value: r.receivable, inner: r.overdueReceivable > 0 ? -r.overdueReceivable : undefined, display: fmt(r.receivable) }))}
              empty="No customer owes anything on these contracts." />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Nothing overdue and nothing late." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r, i) => r.projectId ?? i} empty={kind === "Contract" ? "No contracts match these filters." : "No projects match these filters."} />
    </GenericReportShell>
  )
}
