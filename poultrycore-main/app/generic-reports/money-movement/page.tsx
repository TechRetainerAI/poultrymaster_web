"use client"

// Generic Money Movement report.
//
// Four sections on one page: cash transfers, owner money, loans and loan
// repayments. None of this is income or expense -- except interest and fees on
// repayments, which are the only part that reaches P&L. Each section's totals
// leave out cancelled / reversed rows, the same rule as its tiles.

import { useEffect, useMemo, useState } from "react"
import { ArrowLeftRight, ArrowRight, Banknote, Wallet } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { useReportRange } from "@/components/generic/reports/report-parts"
import { useFmt } from "@/lib/currency"
import {
  getCashTransfers, getLoans, getLoanPayments,
  type GenericCashTransfer, type GenericLoan, type GenericLoanPayment,
} from "@/lib/api/generic"
import { getOwnerEntries, type GenericOwnerEntry } from "@/lib/api/generic-money-out"
import { fmtDateTime } from "@/lib/utils/company-datetime"

type Repayment = GenericLoanPayment & { lenderName?: string }

function inRange(iso: string | null | undefined, from: string, to: string) {
  if (!iso) return false
  const d = iso.slice(0, 10)
  return (!from || d >= from) && (!to || d <= to)
}

// 509: a Draft loan has posted nothing, so only approved loans count.
const isLiveLoan = (l: GenericLoan) => l.status !== "Cancelled" && l.status !== "Draft"

const sumWhere = <T,>(keep: (x: T) => boolean, pick: (x: T) => number) => (xs: T[]) => xs.filter(keep).reduce((t, x) => t + pick(x), 0)

export default function GenericMoneyMovementPage() {
  const fmt = useFmt()
  const range = useReportRange()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [transfers, setTransfers] = useState<GenericCashTransfer[]>([])
  const [owner, setOwner] = useState<GenericOwnerEntry[]>([])
  const [loans, setLoans] = useState<GenericLoan[]>([])
  const [repayments, setRepayments] = useState<Repayment[]>([])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [t, o, l] = await Promise.all([getCashTransfers(), getOwnerEntries(), getLoans()])
        if (!alive) return
        setTransfers(t); setOwner(o); setLoans(l)
        const allPayments: Repayment[] = []
        for (const loan of l) {
          try {
            const payments = await getLoanPayments(loan.genericLoanId)
            for (const p of payments) allPayments.push({ ...p, lenderName: loan.lenderName })
          } catch { /* one loan's payments failing should not hide the rest */ }
        }
        if (alive) setRepayments(allPayments)
      } catch (e: any) {
        if (alive) setError(e?.message ?? String(e))
      } finally {
        if (alive) setBusy(false)
      }
    })()
    return () => { alive = false }
  }, [])

  const xf = useMemo(() => transfers.filter((r) => inRange(r.transferDate, range.from, range.to)), [transfers, range.from, range.to])
  const om = useMemo(() => owner.filter((r) => inRange(r.entryDate, range.from, range.to)), [owner, range.from, range.to])
  const rp = useMemo(() => repayments.filter((r) => inRange(r.paymentDate, range.from, range.to)), [repayments, range.from, range.to])

  const xfLive = xf.filter((r) => r.status === "Approved")
  const omLive = om.filter((r) => r.status !== "Reversed")
  const rpLive = rp.filter((r) => !r.isReversed)
  const sum = <T,>(xs: T[], pick: (x: T) => number) => xs.reduce((t, x) => t + pick(x), 0)

  const contributions = sum(omLive.filter((r) => r.entryType === "Contribution"), (r) => r.amount)
  const draws = sum(omLive.filter((r) => r.entryType === "Draw"), (r) => r.amount)
  const liveLoans = loans.filter(isLiveLoan)
  const moved = sum(xfLive, (r) => r.amount)
  const owed = sum(liveLoans, (l) => l.outstandingBalance)
  const costOfBorrowing = sum(rpLive, (r) => r.interestAmount + r.feeAmount)

  const xfCols = useMemo<GridColumn<GenericCashTransfer>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.transferDate, render: (r) => fmtDateTime(r.transferDate, r), cellClassName: "whitespace-nowrap" },
    { key: "from", header: "From", value: (r) => r.fromAccountName ?? null },
    { key: "to", header: "To", value: (r) => r.toAccountName ?? null,
      render: (r) => <span className="inline-flex items-center gap-1"><ArrowRight className="h-3 w-3 text-slate-400" aria-hidden />{r.toAccountName ?? "–"}</span> },
    { key: "amount", header: "Amount", value: (r) => r.amount, format: "money", total: sumWhere((r) => r.status === "Approved", (r) => r.amount),
      render: (r) => <Struck on={r.status === "Cancelled"}>{fmt(r.amount)}</Struck> },
    { key: "status", header: "Status", value: (r) => r.status, render: (r) => <StatusBadge status={r.status} /> },
  ], [fmt])

  const omCols = useMemo<GridColumn<GenericOwnerEntry>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.entryDate, render: (r) => fmtDateTime(r.entryDate, r), cellClassName: "whitespace-nowrap" },
    { key: "owner", header: "Owner", value: (r) => r.ownerName ?? null },
    { key: "type", header: "Type", value: (r) => r.entryType },
    { key: "account", header: "Account", value: (r) => r.cashAccountName ?? null },
    // Signed so the column total is the net funding: put in minus taken out.
    { key: "amount", header: "Amount", value: (r) => (r.entryType === "Draw" ? -r.amount : r.amount), format: "money",
      total: sumWhere((r) => r.status !== "Reversed", (r) => (r.entryType === "Draw" ? -r.amount : r.amount)),
      render: (r) => <Struck on={r.status === "Reversed"}>{r.entryType === "Draw" ? "−" : "+"}{fmt(r.amount)}</Struck> },
    { key: "status", header: "Status", value: (r) => r.status, render: (r) => <StatusBadge status={r.status} /> },
  ], [fmt])

  const loanCols = useMemo<GridColumn<GenericLoan>[]>(() => [
    { key: "lender", header: "Lender", value: (l) => l.lenderName ?? null, primary: true },
    { key: "borrowed", header: "Borrowed", value: (l) => l.originalPrincipal, format: "money", total: sumWhere(isLiveLoan, (l) => l.originalPrincipal) },
    { key: "received", header: "Received", value: (l) => l.amountReceived, format: "money", total: sumWhere(isLiveLoan, (l) => l.amountReceived) },
    { key: "repaid", header: "Repaid", value: (l) => l.totalPrincipalPaid, format: "money", total: sumWhere(isLiveLoan, (l) => l.totalPrincipalPaid) },
    { key: "owed", header: "Still owed", value: (l) => l.outstandingBalance, format: "money", total: sumWhere(isLiveLoan, (l) => l.outstandingBalance), cellClassName: "font-medium" },
    { key: "interest", header: "Interest", value: (l) => l.totalInterestPaid, format: "money", total: sumWhere(isLiveLoan, (l) => l.totalInterestPaid), cellClassName: "text-amber-700" },
    { key: "fees", header: "Fees", value: (l) => l.totalFeesPaid, format: "money", total: sumWhere(isLiveLoan, (l) => l.totalFeesPaid), cellClassName: "text-amber-700" },
    { key: "status", header: "Status", value: (l) => l.status, render: (l) => <StatusBadge status={l.status} /> },
  ], [])

  const rpCols = useMemo<GridColumn<Repayment>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.paymentDate, render: (r) => fmtDateTime(r.paymentDate, r), cellClassName: "whitespace-nowrap" },
    { key: "lender", header: "Lender", value: (r) => r.lenderName ?? null },
    { key: "principal", header: "Principal", value: (r) => r.principalAmount, format: "money", total: sumWhere((r) => !r.isReversed, (r) => r.principalAmount) },
    { key: "interest", header: "Interest", value: (r) => r.interestAmount, format: "money", total: sumWhere((r) => !r.isReversed, (r) => r.interestAmount), cellClassName: "text-amber-700" },
    { key: "fees", header: "Fees", value: (r) => r.feeAmount, format: "money", total: sumWhere((r) => !r.isReversed, (r) => r.feeAmount), cellClassName: "text-amber-700" },
    { key: "total", header: "Total paid", value: (r) => r.totalPayment, format: "money", total: sumWhere((r) => !r.isReversed, (r) => r.totalPayment),
      render: (r) => <Struck on={r.isReversed}>{fmt(r.totalPayment)}</Struck>, cellClassName: "font-medium" },
    { key: "status", header: "Status", value: (r) => (r.isReversed ? "Reversed" : "Posted"), render: (r) => <StatusBadge status={r.isReversed ? "Reversed" : "Posted"} /> },
  ], [fmt])

  const xfGrid = useReportGrid(xfCols, xf, { sort: { key: "date", dir: "desc" }, totalsLabel: "Total · cancelled left out" })
  const omGrid = useReportGrid(omCols, om, { sort: { key: "date", dir: "desc" }, totalsLabel: "Net funding · reversed left out" })
  const loanGrid = useReportGrid(loanCols, loans, { sort: { key: "owed", dir: "desc" }, totalsLabel: "Total · drafts and cancelled left out" })
  const rpGrid = useReportGrid(rpCols, rp, { sort: { key: "date", dir: "desc" }, totalsLabel: "Total · reversed left out" })

  const summaryRows: [string, string, string][] = [
    ["Cash transfers", "Moved between your accounts", fmt(moved)],
    ["Cash transfers", "Transfers", String(xfLive.length)],
    ["Owner money", "Contributions", fmt(contributions)],
    ["Owner money", "Draws", fmt(draws)],
    ["Owner money", "Net funding", fmt(contributions - draws)],
    ["Loans (today)", "Still owed", fmt(owed)],
    ["Loans (today)", "Borrowed", fmt(sum(liveLoans, (l) => l.originalPrincipal))],
    ["Loans (today)", "Received", fmt(sum(liveLoans, (l) => l.amountReceived))],
    ["Loans (today)", "Principal repaid", fmt(sum(liveLoans, (l) => l.totalPrincipalPaid))],
    ["Loan repayments", "Total paid", fmt(sum(rpLive, (r) => r.totalPayment))],
    ["Loan repayments", "Of which principal", fmt(sum(rpLive, (r) => r.principalAmount))],
    ["Loan repayments", "Cost of borrowing (interest + fees)", fmt(costOfBorrowing)],
  ]

  return (
    <GenericReportShell
      title="Money movement"
      description="Transfers between your own accounts, money the owner put in or took out, and borrowed money. None of this is income or expense, except the interest and fees on a repayment."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      summary={<>
        <KpiTile label="Moved between accounts" value={fmt(moved)} hint={`${xfLive.length} transfer${xfLive.length === 1 ? "" : "s"}`} />
        <KpiTile label="Owner net funding" value={fmt(contributions - draws)} tone={contributions - draws >= 0 ? "good" : "bad"} hint={`In ${fmt(contributions)} · out ${fmt(draws)}`} />
        <KpiTile label="Loans still owed" value={fmt(owed)} hint="As it stands today" />
        <KpiTile label="Cost of borrowing" value={fmt(costOfBorrowing)} hint="Interest and fees paid this period" />
      </>}
      pdf={() => ({
        title: "Money movement",
        filename: "money-movement",
        recordLabel: "figures",
        columns: [{ header: "Section" }, { header: "Figure" }, { header: "Value", align: "right" }],
        rows: summaryRows,
      })}
      mobileCards={false}
    >
      <div className="space-y-6">
        <Section icon={ArrowLeftRight} title="Cash transfers"
          note="Moving money between your own accounts. Never income or spending: the same money is simply in a different place.">
          <ReportGrid grid={xfGrid} rowKey={(r) => r.genericCashTransferId} empty="No transfers in this period." />
        </Section>
        <Section icon={Wallet} title="Owner money"
          note="What the owner put in and took out. A contribution is not revenue and a draw is not an expense; neither touches profit.">
          <ReportGrid grid={omGrid} rowKey={(r) => r.genericOwnerEntryId} empty="No owner money in this period." />
        </Section>
        <Section icon={Banknote} title="Loans"
          note="Borrowed money. Receiving it is not income, and the debt is what was borrowed, which can be more than what arrived if the lender kept a fee."
          footnote="Loan figures are as they stand today, not cut to the period: an outstanding balance is a position, not a flow.">
          <ReportGrid grid={loanGrid} rowKey={(l) => l.genericLoanId} empty="No loans on record." />
        </Section>
        <Section icon={Banknote} title="Loan repayments"
          note="What left the bank, and what it was for. Only interest and fees are an expense; principal reduces the debt.">
          <ReportGrid grid={rpGrid} rowKey={(r) => r.genericLoanPaymentId} empty="No repayments in this period." />
        </Section>
      </div>
    </GenericReportShell>
  )
}

function Struck({ on, children }: { on: boolean; children: React.ReactNode }) {
  return on ? <span className="line-through text-slate-400">{children}</span> : <>{children}</>
}

function StatusBadge({ status }: { status: string }) {
  const cls =
    status === "Reversed" || status === "Cancelled" ? "bg-slate-100 text-slate-700 hover:bg-slate-100"
    : status === "Overdue" ? "bg-rose-100 text-rose-800 hover:bg-rose-100"
    : status === "PaidOff" ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
    : "bg-sky-100 text-sky-800 hover:bg-sky-100"
  return <Badge className={cls}>{status}</Badge>
}

function Section({ icon: Icon, title, note, footnote, children }: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  note: string
  footnote?: string
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="flex items-start gap-2 mb-2">
        <Icon className="h-5 w-5 text-slate-500 mt-0.5 shrink-0" />
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500 max-w-3xl">{note}</p>
        </div>
      </div>
      {children}
      {footnote && <p className="text-xs text-slate-500 mt-2">{footnote}</p>}
    </section>
  )
}
