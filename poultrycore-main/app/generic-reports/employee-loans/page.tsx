"use client"

// Employee loans & advances: for each staff member, what was given, what has
// been repaid and what is still owed, from the loans list (same figures as the
// Employee Loans page). Drafts are not money yet; cancelled and reversed loans
// never happened; both are left out of the money.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, TopBars, type Finding } from "@/components/generic/reports/report-parts"
import { EMPLOYEE_LOAN_TYPE_LABELS, EMPLOYEE_LOAN_STATUS_LABELS, listGenericEmployeeLoans, type GenericEmployeeLoan } from "@/lib/api/generic-employee-loans"
import { useFmt } from "@/lib/currency"

const COUNTS = new Set(["Active", "Paid", "WrittenOff"])
type View = "person" | "loan"
type PersonRow = { staffId: number; name: string; role: string; loans: number; given: number; repaid: number; owed: number; last: string; overdue: number }

const today = () => new Date().toISOString().slice(0, 10)
const isLate = (l: GenericEmployeeLoan) => l.status === "Active" && !!l.expectedEndDate && l.expectedEndDate.slice(0, 10) < today() && l.outstandingBalance > 0

async function loadAll(): Promise<GenericEmployeeLoan[]> {
  const out: GenericEmployeeLoan[] = []
  for (let offset = 0; offset < 5000; offset += 200) {
    const page = await listGenericEmployeeLoans({ limit: 200, offset })
    out.push(...(page?.items ?? []))
    if (!page || out.length >= page.totalCount || (page.items ?? []).length === 0) break
  }
  return out
}

export default function EmployeeLoansReportPage() {
  const fmt = useFmt()
  const [view, setView] = useState<View>("person")
  const [type, setType] = useState("all")
  const [status, setStatus] = useState("open")
  const [all, setAll] = useState<GenericEmployeeLoan[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setBusy(true); setError(null)
    loadAll()
      .then((r) => { if (alive) setAll(r) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [])

  const loans = useMemo(() => all.filter((l) => COUNTS.has(l.status)
    && (type === "all" || l.loanType === type)
    && (status === "all" || (status === "open" ? l.status === "Active" : l.status === status))), [all, type, status])

  const people = useMemo<PersonRow[]>(() => {
    const m = new Map<number, PersonRow>()
    for (const l of loans) {
      const r = m.get(l.genericStaffId) ?? { staffId: l.genericStaffId, name: l.staffName ?? `Staff #${l.genericStaffId}`, role: l.staffRole ?? "", loans: 0, given: 0, repaid: 0, owed: 0, last: "", overdue: 0 }
      r.loans++; r.given += Number(l.totalRepayable || l.principalAmount || 0); r.repaid += Number(l.totalRepaid || 0); r.owed += Number(l.outstandingBalance || 0)
      if (l.disbursementDate.slice(0, 10) > r.last) r.last = l.disbursementDate.slice(0, 10)
      if (isLate(l)) r.overdue += Number(l.outstandingBalance || 0)
      m.set(l.genericStaffId, r)
    }
    return [...m.values()]
  }, [loans])

  const personCols = useMemo<GridColumn<PersonRow>[]>(() => [
    { key: "name", header: "Staff member", value: (r) => r.name, primary: true,
      render: (r) => <span className="font-medium text-slate-900">{r.name}{r.role ? <span className="block text-xs font-normal text-slate-500">{r.role}</span> : null}</span> },
    { key: "loans", header: "Loans", value: (r) => r.loans, format: "int", total: "sum" },
    { key: "given", header: "To repay", value: (r) => r.given, format: "money", total: "sum" },
    { key: "repaid", header: "Repaid", value: (r) => r.repaid, format: "money", total: "sum" },
    { key: "owed", header: "Still owed", value: (r) => r.owed, format: "money", total: "sum", cellClassName: (r) => (r.owed > 0 ? "font-semibold" : undefined) },
    { key: "overdue", header: "Past end date", value: (r) => r.overdue, format: "money", total: "sum", cellClassName: (r) => (r.overdue > 0 ? "text-rose-700 font-semibold" : undefined) },
    { key: "last", header: "Last given", value: (r) => r.last, format: "date" },
  ], [])
  const loanCols = useMemo<GridColumn<GenericEmployeeLoan>[]>(() => [
    { key: "loan", header: "Loan", value: (r) => r.loanNumber ?? String(r.genericEmployeeLoanId), primary: true,
      render: (r) => <Link href="/generic-employee-loans" className="font-medium text-slate-900 hover:text-emerald-700 hover:underline">
        {r.loanNumber ?? `#${r.genericEmployeeLoanId}`}<span className="block text-xs font-normal text-slate-500">{r.staffName}</span></Link> },
    { key: "type", header: "Type", value: (r) => EMPLOYEE_LOAN_TYPE_LABELS[r.loanType] ?? r.loanType, format: "text" },
    { key: "date", header: "Given on", value: (r) => r.disbursementDate, format: "date" },
    { key: "principal", header: "Amount given", value: (r) => Number(r.principalAmount || 0), format: "money", total: "sum" },
    { key: "interest", header: "Interest", value: (r) => Number(r.interestAmount || 0), format: "money", total: "sum" },
    { key: "repaid", header: "Repaid", value: (r) => Number(r.totalRepaid || 0), format: "money", total: "sum" },
    { key: "owed", header: "Still owed", value: (r) => Number(r.outstandingBalance || 0), format: "money", total: "sum", cellClassName: (r) => (isLate(r) ? "text-rose-700 font-semibold" : undefined) },
    { key: "end", header: "Expected end", value: (r) => r.expectedEndDate ?? null, format: "date", cellClassName: (r) => (isLate(r) ? "text-rose-700" : undefined) },
    { key: "status", header: "Status", value: (r) => EMPLOYEE_LOAN_STATUS_LABELS[r.status] ?? r.status, format: "text" },
  ], [])
  const pGrid = useReportGrid(personCols, people, { sort: { key: "owed", dir: "desc" }, totalsLabel: `Total · ${people.length} people` })
  const lGrid = useReportGrid(loanCols, loans, { sort: { key: "owed", dir: "desc" }, totalsLabel: `Total · ${loans.length} loans` })

  const given = loans.reduce((a, l) => a + Number(l.principalAmount || 0), 0)
  const repaid = loans.reduce((a, l) => a + Number(l.totalRepaid || 0), 0)
  const owed = loans.reduce((a, l) => a + Number(l.outstandingBalance || 0), 0)
  const late = loans.filter(isLate)

  const findings: Finding[] = []
  if (late.length) findings.push({ tone: "warn", text: <>{late.length} {late.length === 1 ? "loan is" : "loans are"} past the expected end date with <b>{fmt(late.reduce((a, l) => a + l.outstandingBalance, 0))}</b> still owed.</> })
  const noRepay = loans.filter((l) => l.status === "Active" && l.repaymentCount === 0 && l.disbursementDate.slice(0, 10) < new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10))
  if (noRepay.length) findings.push({ tone: "info", text: <>{noRepay.length} {noRepay.length === 1 ? "loan has" : "loans have"} had no repayment in the 45 days since {noRepay.length === 1 ? "it was" : "they were"} given.</> })
  const top = [...people].sort((a, b) => b.owed - a.owed)[0]
  if (top && owed > 0 && top.owed / owed >= 0.5 && people.length > 1) findings.push({ tone: "info", text: <><b>{top.name}</b> owes {Math.round((top.owed / owed) * 100)}% of everything staff owe.</> })
  const drafts = all.filter((l) => l.status === "Draft").length
  if (drafts) findings.push({ tone: "info", text: <>{drafts} draft {drafts === 1 ? "loan is" : "loans are"} not given yet and not counted.</> })

  const grid = view === "person" ? pGrid : lGrid
  return (
    <GenericReportShell
      title="Employee loans & advances"
      description="What each staff member was given, has repaid and still owes."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      onClearFilters={() => { setView("person"); setType("all"); setStatus("open") }}
      filters={<>
        <FilterSelect id="el-view" label="Show" value={view} onChange={(v) => setView(v as View)}>
          <option value="person">By staff member</option>
          <option value="loan">Each loan</option>
        </FilterSelect>
        <FilterSelect id="el-type" label="Type" value={type} onChange={setType}>
          <option value="all">Loans and advances</option>
          {Object.entries(EMPLOYEE_LOAN_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </FilterSelect>
        <FilterSelect id="el-status" label="Status" value={status} onChange={setStatus}>
          <option value="open">Still being repaid</option>
          <option value="Paid">Paid off</option>
          <option value="WrittenOff">Written off</option>
          <option value="all">All given</option>
        </FilterSelect>
        <span className="text-xs text-slate-500">Balances as of today.</span>
      </>}
      filterSummary={{ Show: view === "person" ? "By staff member" : "Each loan", Type: type === "all" ? "" : EMPLOYEE_LOAN_TYPE_LABELS[type], Status: status === "open" ? "Still being repaid" : status }}
      summary={<>
        <KpiTile label="Given" value={fmt(given)} hint={`${loans.length} loans`} />
        <KpiTile label="Repaid" value={fmt(repaid)} tone="good" />
        <KpiTile label="Still owed" value={fmt(owed)} hint={`${people.filter((p) => p.owed > 0).length} people`} />
        <KpiTile label="Past end date" value={fmt(late.reduce((a, l) => a + l.outstandingBalance, 0))} tone={late.length ? "bad" : undefined} hint={late.length ? `${late.length} loans` : "None"} />
      </>}
      pdf={() => grid.pdf({
        title: "Employee loans & advances", recordLabel: view === "person" ? "staff" : "loans", orientation: view === "loan" ? "landscape" : undefined,
        summaryCards: [{ label: "Given", value: fmt(given) }, { label: "Repaid", value: fmt(repaid), accent: "green" }, { label: "Still owed", value: fmt(owed) }],
      })}
      mobileCards={false}
    >
      {loans.length > 0 && (
        <div className="mb-4 grid gap-4 lg:grid-cols-3 print:hidden">
          <div className="lg:col-span-2">
            <TopBars title="Owed by staff member" note="Red part = past end date"
              data={[...people].filter((p) => p.owed > 0).sort((a, b) => b.owed - a.owed).slice(0, 8).map((p) => ({ label: p.name, value: p.owed, inner: p.overdue > 0 ? -p.overdue : undefined, display: fmt(p.owed) }))}
              empty="No staff member owes anything." />
          </div>
          <Findings items={findings.length ? findings : [{ tone: "good", text: "Every loan is being repaid on time." }]} />
        </div>
      )}
      {view === "person"
        ? <ReportGrid grid={pGrid} rowKey={(r) => r.staffId} onRowClick={() => setView("loan")} empty="No loans or advances match these filters." />
        : <ReportGrid grid={lGrid} rowKey={(r) => r.genericEmployeeLoanId} empty="No loans or advances match these filters." />}
    </GenericReportShell>
  )
}
