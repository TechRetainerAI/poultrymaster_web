"use client"

// Report 7: what people cost.
//
// Counts BOTH ways this system pays a person: a staff payment (migration 249,
// for a contractor or a one-off) and a paid payroll run. A business that uses
// one for contractors and the other for employees would otherwise see half its
// wage bill. The two cannot double count -- they are different tables and
// neither writes the other.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, pctChange, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { CompareSelect, TopBars, comparisonRange, useReportRange, type CompareMode } from "@/components/generic/reports/report-parts"
import {
  getStaffCostReport, type GenericStaffCostReport, type GenericStaffCostPersonRow,
  type GenericStaffCostMonthRow, type GenericStaffCostRoleRow,
} from "@/lib/api/generic-reports"
import { fmtDate, fmtMonth, trailingMonthsRange } from "@/components/generic/report-shell"
import { useFmt } from "@/lib/currency"

const totalOf = (r: GenericStaffCostReport | null) => (r?.byPerson ?? []).reduce((s, p) => s + p.totalPaid, 0)

export default function StaffCostReportPage() {
  const fmt = useFmt()
  const initial = trailingMonthsRange(6)
  const range = useReportRange({ from: initial.fromDate, to: initial.toDate })
  const [compare, setCompare] = useState<CompareMode>("previous")
  const [data, setData] = useState<GenericStaffCostReport | null>(null)
  const [before, setBefore] = useState<GenericStaffCostReport | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const prev = comparisonRange(compare, range.from, range.to)
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return
    let alive = true
    setBusy(true); setError(null)
    Promise.all([
      getStaffCostReport(range.from, range.to),
      prev ? getStaffCostReport(prev.from, prev.to).catch(() => null) : Promise.resolve(null),
    ])
      .then(([now, then]) => { if (alive) { setData(now); setBefore(then) } })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.from, range.to, prev?.from, prev?.to])  // eslint-disable-line react-hooks/exhaustive-deps

  const people = data?.byPerson ?? []
  const months = data?.byMonth ?? []
  const roles = data?.byRole ?? []
  const total = people.reduce((s, p) => s + p.totalPaid, 0)
  const staffPayments = people.reduce((s, p) => s + p.staffPayments, 0)
  const payroll = people.reduce((s, p) => s + p.payrollPay, 0)
  const monthsWithPay = months.filter((m) => m.totalPaid > 0).length

  const personCols = useMemo<GridColumn<GenericStaffCostPersonRow>[]>(() => [
    { key: "name", header: "Person", value: (r) => r.staffName, primary: true },
    { key: "role", header: "Role", value: (r) => r.staffRole ?? null },
    { key: "worker", header: "Engaged as", value: (r) => r.workerType ?? null },
    { key: "count", header: "Payments", value: (r) => r.paymentCount, format: "int", total: "sum" },
    { key: "staff", header: "Staff payments", value: (r) => r.staffPayments, format: "money", total: "sum" },
    { key: "payroll", header: "Payroll", value: (r) => r.payrollPay, format: "money", total: "sum" },
    { key: "total", header: "Total", value: (r) => r.totalPaid, format: "money", total: "sum", cellClassName: "font-medium" },
    { key: "last", header: "Last paid", value: (r) => r.lastPaymentDate ?? null, render: (r) => fmtDate(r.lastPaymentDate) },
  ], [])
  const personGrid = useReportGrid(personCols, people, { sort: { key: "total", dir: "desc" }, totalsLabel: `Total · ${people.length} people` })

  const monthCols = useMemo<GridColumn<GenericStaffCostMonthRow>[]>(() => [
    { key: "month", header: "Month", value: (r) => r.monthStart, render: (r) => fmtMonth(r.monthStart), primary: true },
    { key: "people", header: "People paid", value: (r) => r.peoplePaid, format: "int" },
    { key: "staff", header: "Staff payments", value: (r) => r.staffPayments, format: "money", total: "sum" },
    { key: "payroll", header: "Payroll", value: (r) => r.payrollPay, format: "money", total: "sum" },
    { key: "total", header: "Total", value: (r) => r.totalPaid, format: "money", total: "sum", cellClassName: "font-medium" },
  ], [])
  const monthGrid = useReportGrid(monthCols, months, { sort: { key: "month", dir: "asc" }, totalsLabel: "Total" })

  const roleCols = useMemo<GridColumn<GenericStaffCostRoleRow>[]>(() => [
    { key: "role", header: "Role", value: (r) => r.staffRole, primary: true },
    { key: "people", header: "People", value: (r) => r.peopleCount, format: "int", total: "sum" },
    { key: "paid", header: "Paid", value: (r) => r.totalPaid, format: "money", total: "sum" },
    { key: "share", header: "Share", value: (r) => r.pctOfTotal, format: "pct",
      render: (r) => (
        <span className="inline-flex items-center gap-2 justify-end">
          <span className="hidden sm:block h-1.5 w-16 bg-slate-100 rounded">
            <span className="block h-1.5 bg-sky-500 rounded" style={{ width: `${Math.min(r.pctOfTotal, 100)}%` }} />
          </span>
          {`${r.pctOfTotal.toFixed(1)}%`}
        </span>
      ) },
  ], [])
  const roleGrid = useReportGrid(roleCols, roles, { sort: { key: "paid", dir: "desc" }, totalsLabel: "Total" })

  return (
    <GenericReportShell
      title="Staff & contractor cost"
      description="Everything paid to people in the period (staff payments and payroll together), by person, by month and by role."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => setCompare("previous")}
      filters={<CompareSelect value={compare} onChange={setCompare} />}
      filterSummary={{ "Compared with": prev ? `${prev.from} → ${prev.to}` : "" }}
      summary={<>
        <KpiTile label="Total paid" value={fmt(total)} change={prev ? pctChange(total, before ? totalOf(before) : null) : undefined} upIsGood={false} hint={`${people.length} person(s)`} />
        <KpiTile label="Staff payments" value={fmt(staffPayments)} />
        <KpiTile label="Payroll" value={fmt(payroll)} />
        <KpiTile label="Average a month" value={fmt(monthsWithPay ? total / monthsWithPay : 0)} hint={`${monthsWithPay} month(s) with pay`} />
      </>}
      pdf={() => personGrid.pdf({
        title: "Staff & contractor cost",
        filename: "staff-cost",
        recordLabel: "people",
        summaryCards: [
          { label: "Total paid", value: fmt(total) },
          { label: "Staff payments", value: fmt(staffPayments) },
          { label: "Payroll", value: fmt(payroll) },
        ],
      })}
      mobileCards={false}
    >
      {people.length > 1 && (
        <div className="mb-4 print:hidden">
          <TopBars title="Who was paid most" data={[...people].sort((a, b) => b.totalPaid - a.totalPaid).slice(0, 8)
            .map((p) => ({ label: p.staffName, value: p.totalPaid, display: fmt(p.totalPaid) }))} />
        </div>
      )}
      <div className="space-y-6">
        <ReportGrid grid={personGrid} caption="By person" rowKey={(r) => r.genericStaffId} empty="Nobody was paid in this period." />
        <ReportGrid grid={monthGrid} caption="By month" rowKey={(r) => r.monthStart} empty="No months in this range." />
        <ReportGrid grid={roleGrid} caption="By role" rowKey={(r) => r.staffRole} empty="No roles to group by." />
      </div>
    </GenericReportShell>
  )
}
