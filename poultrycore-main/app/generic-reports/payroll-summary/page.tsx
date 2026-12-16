"use client"

// Payroll summary: one line per payroll run whose period ends in the chosen
// dates: gross, deductions, net, which account paid it and whether it is paid.
// Cancelled runs are left out. What each person was paid, including staff
// payments outside payroll, is in Staff & contractor cost.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, FilterSelect, Findings, comparisonRange, useReportRange, type CompareMode, type Finding } from "@/components/generic/reports/report-parts"
import { fmtDate } from "@/components/generic/report-shell"
import { listGenericPayrollRuns, type GenericPayrollRun } from "@/lib/api/generic-payroll"
import { useFmt } from "@/lib/currency"

const STATUS_LABEL: Record<string, string> = { Draft: "Draft", Approved: "Approved, not paid", Paid: "Paid", Reopened: "Reopened" }
const day = (s?: string | null) => (s ?? "").slice(0, 10)
const inRange = (r: GenericPayrollRun, from: string, to: string) => day(r.periodEnd) >= from && day(r.periodEnd) <= to

export default function PayrollSummaryPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [status, setStatus] = useState("all")
  const [all, setAll] = useState<GenericPayrollRun[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    listGenericPayrollRuns()
      .then((r) => { if (alive) setAll((r ?? []).filter((x) => x.status !== "Cancelled")) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const prev = comparisonRange(compare, range.from, range.to)
  const period = useMemo(() => all.filter((r) => inRange(r, range.from, range.to)), [all, range.from, range.to])
  const before = useMemo(() => (prev ? all.filter((r) => inRange(r, prev.from, prev.to)) : null), [all, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => period.filter((r) => status === "all" || r.status === status), [period, status])

  const columns = useMemo<GridColumn<GenericPayrollRun>[]>(() => [
    { key: "period", header: "Pay period", value: (r) => r.periodEnd, primary: true,
      render: (r) => <Link href={`/generic-payroll/${r.genericPayrollRunId}`} className="font-medium text-slate-900 hover:text-emerald-700 hover:underline">
        {fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}</Link> },
    { key: "people", header: "People", value: (r) => r.items?.length ?? null, format: "int" },
    { key: "gross", header: "Gross pay", value: (r) => Number(r.totalGrossPay || 0), format: "money", total: "sum" },
    { key: "deductions", header: "Deductions", value: (r) => Number(r.totalDeductions || 0), format: "money", total: "sum" },
    { key: "net", header: "Net pay", value: (r) => Number(r.totalNetPay || 0), format: "money", total: "sum", cellClassName: () => "font-semibold" },
    { key: "status", header: "Status", value: (r) => STATUS_LABEL[r.status] ?? r.status, format: "text",
      cellClassName: (r) => (r.status === "Approved" ? "text-amber-700 font-medium" : r.status === "Paid" ? "text-emerald-700" : "text-slate-600") },
    { key: "payDate", header: "Paid on", value: (r) => (r.status === "Paid" ? r.payDate ?? r.paidAt ?? null : null), format: "date" },
    { key: "account", header: "Paid from", value: (r) => r.cashAccountName ?? "", format: "text" },
    { key: "approvedBy", header: "Approved by", value: (r) => r.approvedBy ?? "", format: "text" },
  ], [])
  const grid = useReportGrid(columns, rows, { sort: { key: "period", dir: "desc" }, totalsLabel: `Total · ${rows.length} runs` })

  const sum = (rs: GenericPayrollRun[], f: (r: GenericPayrollRun) => number) => rs.reduce((a, r) => a + Number(f(r) || 0), 0)
  const gross = sum(period, (r) => r.totalGrossPay), net = sum(period, (r) => r.totalNetPay), ded = sum(period, (r) => r.totalDeductions)
  const unpaid = period.filter((r) => r.status === "Approved")
  const drafts = period.filter((r) => r.status === "Draft" || r.status === "Reopened")
  const bGross = before ? sum(before, (r) => r.totalGrossPay) : null
  const cmp = prev ? (n: number, b: number | null) => pctChange(n, b) : () => undefined

  const findings: Finding[] = []
  if (unpaid.length) findings.push({ tone: "warn", text: <>{unpaid.length} approved {unpaid.length === 1 ? "run is" : "runs are"} not paid yet: <b>{fmt(sum(unpaid, (r) => r.totalNetPay))}</b> still to pay staff.</> })
  if (drafts.length) findings.push({ tone: "info", text: <>{drafts.length} {drafts.length === 1 ? "run is" : "runs are"} still in draft or reopened, so {drafts.length === 1 ? "it is" : "they are"} not in the books yet.</> })
  if (gross > 0 && ded / gross >= 0.25) findings.push({ tone: "info", text: <>Deductions took {Math.round((ded / gross) * 100)}% of gross pay (loan repayments, advances, taxes).</> })
  const noAccount = period.filter((r) => r.status === "Paid" && !r.genericCashAccountId)
  if (noAccount.length) findings.push({ tone: "info", text: <>{noAccount.length} paid {noAccount.length === 1 ? "run has" : "runs have"} no cash account set. Pick one on the run so the cash book matches.</> })

  return (
    <GenericReportShell
      title="Payroll summary"
      description="Each payroll run: gross pay, deductions, net pay, which account paid it and what is still to pay."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setStatus("all"); setCompare("previous") }}
      filters={<>
        <FilterSelect id="payroll-status" label="Status" value={status} onChange={setStatus}>
          <option value="all">All (not cancelled)</option>
          {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </FilterSelect>
        <CompareSelect value={compare} onChange={setCompare} />
        <span className="text-xs text-slate-500">Runs whose pay period ends in these dates.</span>
      </>}
      filterSummary={{ Status: status === "all" ? "" : STATUS_LABEL[status] ?? status, "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Gross pay" value={fmt(gross)} change={cmp(gross, bGross)} upIsGood={false} hint={`${period.length} runs`} />
        <KpiTile label="Deductions" value={fmt(ded)} />
        <KpiTile label="Net pay" value={fmt(net)} />
        <KpiTile label="Still to pay" value={fmt(sum(unpaid, (r) => r.totalNetPay))} tone={unpaid.length ? "bad" : undefined} hint={unpaid.length ? `${unpaid.length} approved runs` : "Nothing waiting"} />
      </>}
      pdf={() => grid.pdf({
        title: "Payroll summary", recordLabel: "payroll runs", orientation: "landscape",
        summaryCards: [{ label: "Gross pay", value: fmt(gross) }, { label: "Deductions", value: fmt(ded) }, { label: "Net pay", value: fmt(net) }],
      })}
      mobileCards={false}
    >
      {period.length > 0 && <div className="mb-4 print:hidden"><Findings items={findings.length ? findings : [{ tone: "good", text: "Every run in this period is approved and paid." }]} /></div>}
      <ReportGrid grid={grid} rowKey={(r) => r.genericPayrollRunId} empty="No payroll runs in this period." />
    </GenericReportShell>
  )
}
