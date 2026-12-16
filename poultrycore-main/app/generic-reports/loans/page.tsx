"use client"

// Loans: money the business has borrowed: amount received, principal repaid,
// interest and fees paid, and what is still outstanding, per loan. Same
// figures as the Loans page. Payments in the period come from the payments
// list (posted only), so "paid this period" is exact; balances are as of today.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, TopBars, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { getAllLoanPayments, getLoans, type GenericLoan, type GenericLoanPayment } from "@/lib/api/generic"
import { useFmt } from "@/lib/currency"

const MONEY_STATUSES = new Set(["Active", "PaidOff", "Paid", "Overdue"])
type Row = GenericLoan & { periodPrincipal: number; periodInterest: number; periodFees: number }

export default function LoansReportPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [status, setStatus] = useState("open")
  const [loans, setLoans] = useState<GenericLoan[]>([])
  const [payments, setPayments] = useState<GenericLoanPayment[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    Promise.all([getLoans(), getAllLoanPayments().catch(() => [] as GenericLoanPayment[])])
      .then(([l, p]) => { if (alive) { setLoans(l ?? []); setPayments(p ?? []) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const rows = useMemo<Row[]>(() => {
    const inPeriod = payments.filter((p) => p.status !== "Reversed" && !p.isReversed && p.paymentDate.slice(0, 10) >= range.from && p.paymentDate.slice(0, 10) <= range.to)
    return loans
      .filter((l) => MONEY_STATUSES.has(l.status) && (status === "all" || (status === "open" ? Number(l.outstandingBalance) > 0 : Number(l.outstandingBalance) <= 0)))
      .map((l) => {
        const mine = inPeriod.filter((p) => p.genericLoanId === l.genericLoanId)
        return { ...l,
          periodPrincipal: mine.reduce((a, p) => a + Number(p.principalAmount || 0), 0),
          periodInterest: mine.reduce((a, p) => a + Number(p.interestAmount || 0), 0),
          periodFees: mine.reduce((a, p) => a + Number(p.feeAmount || 0) + Number(p.otherAmount || 0), 0) }
      })
  }, [loans, payments, status, range.from, range.to])

  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "loan", header: "Loan", value: (r) => r.lenderName, primary: true,
      render: (r) => <span className="font-medium text-slate-900">{r.lenderName}<span className="block text-xs font-normal text-slate-500">{[r.loanNumber, r.lenderType, r.interestRate ? `${r.interestRate}% ${r.interestType ?? ""}`.trim() : null].filter(Boolean).join(" · ")}</span></span> },
    { key: "date", header: "Taken on", value: (r) => r.loanDate, format: "date" },
    { key: "received", header: "Received", value: (r) => Number(r.amountReceived || 0), format: "money", total: "sum" },
    { key: "principalPaid", header: "Principal repaid", value: (r) => Number(r.totalPrincipalPaid || 0), format: "money", total: "sum" },
    { key: "interestPaid", header: "Interest & fees paid", value: (r) => Number(r.totalInterestPaid || 0) + Number(r.totalFeesPaid || 0), format: "money", total: "sum" },
    { key: "outstanding", header: "Outstanding", value: (r) => Number(r.outstandingBalance || 0), format: "money", total: "sum",
      cellClassName: (r) => (r.isOverdue ? "text-rose-700 font-semibold" : "font-semibold") },
    { key: "paidPeriod", header: "Paid in period", value: (r) => r.periodPrincipal + r.periodInterest + r.periodFees, format: "money", total: "sum" },
    { key: "next", header: "Next payment", value: (r) => r.nextPaymentDate ?? null, format: "date", cellClassName: (r) => (r.isOverdue ? "text-rose-700" : undefined) },
    { key: "due", header: "Final due", value: (r) => r.dueDate ?? null, format: "date" },
    { key: "account", header: "Account", value: (r) => r.accountName ?? "", format: "text" },
  ], [])
  const grid = useReportGrid(columns, rows, { sort: { key: "outstanding", dir: "desc" }, totalsLabel: `Total · ${rows.length} loans` })

  const outstanding = rows.reduce((a, r) => a + Number(r.outstandingBalance || 0), 0)
  const received = rows.reduce((a, r) => a + Number(r.amountReceived || 0), 0)
  const pPrincipal = rows.reduce((a, r) => a + r.periodPrincipal, 0)
  const pCost = rows.reduce((a, r) => a + r.periodInterest + r.periodFees, 0)
  const overdue = rows.filter((r) => r.isOverdue)

  const findings: Finding[] = []
  if (overdue.length) findings.push({ tone: "warn", text: <>{overdue.length} {overdue.length === 1 ? "loan is" : "loans are"} overdue: <b>{overdue.map((r) => r.lenderName).slice(0, 3).join(", ")}</b>.</> })
  if (pPrincipal + pCost > 0 && pCost / (pPrincipal + pCost) >= 0.4) findings.push({ tone: "info", text: <>{Math.round((pCost / (pPrincipal + pCost)) * 100)}% of loan payments this period went to interest and fees, not the loan itself.</> })
  const soon = rows.filter((r) => r.nextPaymentDate && !r.isOverdue && r.nextPaymentDate.slice(0, 10) <= new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10))
  if (soon.length) findings.push({ tone: "info", text: <>{soon.length} {soon.length === 1 ? "payment is" : "payments are"} due in the next 14 days.</> })
  const drafts = loans.filter((l) => l.status === "Draft").length
  if (drafts) findings.push({ tone: "info", text: <>{drafts} draft {drafts === 1 ? "loan is" : "loans are"} not approved yet and not counted.</> })

  return (
    <GenericReportShell
      title="Loans"
      description="Money the business borrowed: received, repaid, interest paid and still outstanding."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setStatus("open")}
      filters={<>
        <FilterSelect id="loan-status" label="Show" value={status} onChange={setStatus}>
          <option value="open">Still owed</option>
          <option value="closed">Paid off</option>
          <option value="all">All approved loans</option>
        </FilterSelect>
        <span className="text-xs text-slate-500">The dates pick &quot;paid in period&quot;; balances are as of today.</span>
      </>}
      filterSummary={{ Show: status === "open" ? "Still owed" : status === "closed" ? "Paid off" : "All" }}
      summary={<>
        <KpiTile label="Outstanding" value={fmt(outstanding)} tone={overdue.length ? "bad" : undefined} hint={`${rows.filter((r) => Number(r.outstandingBalance) > 0).length} loans`} />
        <KpiTile label="Received" value={fmt(received)} hint="Over the life of these loans" />
        <KpiTile label="Repaid in period" value={fmt(pPrincipal)} hint="Principal" tone="good" />
        <KpiTile label="Interest & fees in period" value={fmt(pCost)} />
      </>}
      pdf={() => grid.pdf({
        title: "Loans", recordLabel: "loans", orientation: "landscape",
        summaryCards: [{ label: "Outstanding", value: fmt(outstanding) }, { label: "Repaid in period", value: fmt(pPrincipal), accent: "green" }, { label: "Interest & fees in period", value: fmt(pCost) }],
      })}
      mobileCards={false}
    >
      {rows.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Outstanding by lender" note="Bar = received · dark part = still owed"
              data={[...rows].sort((a, b) => b.outstandingBalance - a.outstandingBalance).slice(0, 8)
                .map((r) => ({ label: r.lenderName, value: Math.max(Number(r.amountReceived || 0), Number(r.outstandingBalance || 0)), inner: Number(r.outstandingBalance || 0), display: fmt(Number(r.outstandingBalance || 0)) }))} />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "No loan is overdue." }]} />
        </div>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.genericLoanId} empty="No loans match these filters." />
    </GenericReportShell>
  )
}
