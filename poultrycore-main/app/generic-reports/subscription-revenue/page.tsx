"use client"

// Report 1: subscription / membership / contract revenue.
//
// Three cuts of the same window -- by month, by plan, by customer -- from one
// request, because they are three result sets of one command.
//
// INVOICED is what was billed in the month. COLLECTED is what has been paid
// against those invoices as of now, not cash received in that month: an invoice
// raised in March and paid in May is March revenue, and filing the payment
// under May would leave the month unable to reconcile with its own invoices.
// Cash by month is the Payments report.

import { useEffect, useMemo, useState } from "react"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { getSubscriptionRevenue, type GenericSubRevenueReport } from "@/lib/api/generic-reports"
import { fmtDate, fmtMonth, trailingMonthsRange } from "@/components/generic/report-shell"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { Findings, TopBars, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { useFmt } from "@/lib/currency"

type MonthRow = GenericSubRevenueReport["byMonth"][number]
type PlanRow = GenericSubRevenueReport["byPlan"][number]
type CustomerRow = GenericSubRevenueReport["byCustomer"][number]

const initialRange = () => { const r = trailingMonthsRange(12); return { from: r.fromDate, to: r.toDate } }
const owed = (n: number) => (n > 0 ? "text-rose-600" : undefined)

export default function SubscriptionRevenuePage() {
  const fmt = useFmt()
  const { labels } = useGenericModules()
  const range = useReportRange(initialRange())
  const [data, setData] = useState<GenericSubRevenueReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    getSubscriptionRevenue(range.from, range.to)
      .then((d) => { if (alive) setData(d) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to])

  const months = data?.byMonth ?? []
  const plans = data?.byPlan ?? []
  const customers = data?.byCustomer ?? []
  const invoiced = months.reduce((s, m) => s + m.invoicedAmount, 0)
  const collected = months.reduce((s, m) => s + m.collectedAmount, 0)
  const outstanding = months.reduce((s, m) => s + m.outstanding, 0)
  const invoiceCount = months.reduce((s, m) => s + m.invoiceCount, 0)
  const latestMrr = months.length ? months[months.length - 1].activeMrr : 0

  const monthCols = useMemo<GridColumn<MonthRow>[]>(() => [
    { key: "m", header: "Month", value: (r) => r.monthStart?.slice(0, 7), render: (r) => fmtMonth(r.monthStart), primary: true },
    { key: "n", header: labels.invoicePlural, value: (r) => r.invoiceCount, format: "int", total: "sum" },
    { key: "inv", header: "Invoiced", value: (r) => r.invoicedAmount, format: "money", total: "sum" },
    { key: "col", header: "Collected", value: (r) => r.collectedAmount, format: "money", total: "sum", cellClassName: "text-emerald-700" },
    { key: "out", header: "Outstanding", value: (r) => r.outstanding, format: "money", total: "sum", cellClassName: (r) => owed(r.outstanding),
      render: (r) => (r.outstanding > 0 ? fmt(r.outstanding) : "—") },
    // Active MRR is a month-end level, not a flow: never added up.
    { key: "mrr", header: "Active MRR", value: (r) => r.activeMrr, format: "money" },
    { key: "new", header: "New", value: (r) => r.newCount, format: "int", total: "sum", render: (r) => (r.newCount ? `+${r.newCount}` : "—") },
    { key: "lost", header: "Lost", value: (r) => r.lostCount, format: "int", total: "sum", render: (r) => (r.lostCount ? `-${r.lostCount}` : "—") },
  ], [labels.invoicePlural, fmt])

  const planCols = useMemo<GridColumn<PlanRow>[]>(() => [
    { key: "p", header: labels.plan, value: (r) => r.serviceName, primary: true },
    { key: "f", header: "Billing", value: (r) => r.billingFrequency || null },
    { key: "a", header: "Active", value: (r) => r.activeSubscriptions, format: "int", total: "sum" },
    { key: "mrr", header: "MRR", value: (r) => r.activeMrr, format: "money", total: "sum" },
    { key: "inv", header: "Invoiced", value: (r) => r.invoicedAmount, format: "money", total: "sum" },
    { key: "col", header: "Collected", value: (r) => r.collectedAmount, format: "money", total: "sum" },
    { key: "out", header: "Outstanding", value: (r) => r.outstanding, format: "money", total: "sum", cellClassName: (r) => owed(r.outstanding),
      render: (r) => (r.outstanding > 0 ? fmt(r.outstanding) : "—") },
  ], [labels.plan, fmt])

  const customerCols = useMemo<GridColumn<CustomerRow>[]>(() => [
    { key: "c", header: labels.customer, value: (r) => r.customerName, primary: true },
    { key: "a", header: "Active", value: (r) => r.activeSubscriptions, format: "int", total: "sum" },
    { key: "mrr", header: "MRR", value: (r) => r.activeMrr, format: "money", total: "sum" },
    { key: "inv", header: "Invoiced", value: (r) => r.invoicedAmount, format: "money", total: "sum" },
    { key: "col", header: "Collected", value: (r) => r.collectedAmount, format: "money", total: "sum" },
    { key: "out", header: "Outstanding", value: (r) => r.outstanding, format: "money", total: "sum", cellClassName: (r) => owed(r.outstanding),
      render: (r) => (r.outstanding > 0 ? fmt(r.outstanding) : "—") },
    { key: "last", header: "Last payment", value: (r) => r.lastPaymentDate?.slice(0, 10) ?? null, render: (r) => fmtDate(r.lastPaymentDate) },
  ], [labels.customer, fmt])

  const monthGrid = useReportGrid(monthCols, months, { sort: { key: "m", dir: "asc" }, totalsLabel: `Total · ${months.length} months` })
  const planGrid = useReportGrid(planCols, plans, { sort: { key: "mrr", dir: "desc" }, totalsLabel: `Total · ${plans.length} ${labels.planPlural.toLowerCase()}` })
  const customerGrid = useReportGrid(customerCols, customers, { sort: { key: "out", dir: "desc" }, totalsLabel: `Total · ${customers.length} ${labels.customerPlural.toLowerCase()}` })

  const topPlans = [...plans].sort((a, b) => b.activeMrr - a.activeMrr).slice(0, 6)
  const findings: Finding[] = []
  if (invoiced > 0) findings.push({ tone: collected / invoiced >= 0.9 ? "good" : "info", text: <>{Math.round((collected / invoiced) * 100)}% of what was billed in this range has been collected.</> })
  const owing = customers.filter((c) => c.outstanding > 0)
  if (owing.length) {
    const biggest = [...owing].sort((a, b) => b.outstanding - a.outstanding)[0]
    findings.push({ tone: "warn", text: <><b>{owing.length}</b> {owing.length === 1 ? labels.customer.toLowerCase() : labels.customerPlural.toLowerCase()} still owe{owing.length === 1 ? "s" : ""} money; the largest is <b>{biggest.customerName}</b> ({fmt(biggest.outstanding)}).</> })
  }
  const idlePlans = plans.filter((p) => p.activeSubscriptions > 0 && p.invoicedAmount === 0)
  if (idlePlans.length) findings.push({ tone: "warn", text: <><b>{idlePlans.map((p) => p.serviceName).join(", ")}</b> {idlePlans.length === 1 ? "has" : "have"} active {labels.subscriptionPlural.toLowerCase()} but nothing was billed in this range.</> })

  return (
    <GenericReportShell
      title={`${labels.subscription} revenue`}
      description={`What was billed, what has been collected, and how it splits by ${labels.plan.toLowerCase()} and by ${labels.customer.toLowerCase()}.`}
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      summary={<>
        <KpiTile label="Invoiced" value={fmt(invoiced)} hint={`${invoiceCount} ${labels.invoicePlural.toLowerCase()}`} />
        <KpiTile label="Collected" value={fmt(collected)} tone="good" />
        <KpiTile label="Still owed" value={fmt(outstanding)} tone={outstanding > 0 ? "bad" : undefined} />
        <KpiTile label="MRR now" value={fmt(latestMrr)} hint="Latest month in range" />
      </>}
      pdf={() => monthGrid.pdf({
        title: `${labels.subscription} revenue by month`,
        recordLabel: "months",
        summaryCards: [
          { label: "Invoiced", value: fmt(invoiced) },
          { label: "Collected", value: fmt(collected), accent: "green" },
          { label: "Still owed", value: fmt(outstanding), accent: outstanding > 0 ? "rose" : undefined },
          { label: "MRR now", value: fmt(latestMrr) },
        ],
      })}
      mobileCards={false}
    >
      {(plans.length > 0 || findings.length > 0) && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title={`${labels.planPlural} by MRR`} note="Bar = monthly recurring revenue"
              data={topPlans.map((p) => ({ label: p.serviceName, value: p.activeMrr, display: fmt(p.activeMrr) }))} />
          </div>
          <Findings items={findings} />
        </div>
      )}
      <div className="space-y-4">
        <ReportGrid grid={monthGrid} caption="By month" rowKey={(r) => r.monthStart} empty="No months in this range." />
        {/* A plan with live subscriptions and no invoices still appears --
            that row is usually the reason someone opened this report. */}
        <ReportGrid grid={planGrid} caption={`By ${labels.plan.toLowerCase()}`} rowKey={(r, i) => `${r.serviceName}-${i}`}
          empty={`No ${labels.planPlural.toLowerCase()} yet.`} />
        <ReportGrid grid={customerGrid} caption={`By ${labels.customer.toLowerCase()}`} rowKey={(r, i) => `${r.customerName}-${i}`}
          empty={`No ${labels.customerPlural.toLowerCase()} billed in this range.`} />
      </div>
    </GenericReportShell>
  )
}
