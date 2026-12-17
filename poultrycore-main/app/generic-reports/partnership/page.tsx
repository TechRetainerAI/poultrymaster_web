"use client"

// Partnership Reports (Partners & Capital, 549). Fifteen reports, one page:
// every report reads the same partner ledger, so they always agree with the
// Partners & Capital page and with each other. Data comes from
// /partner-reports/* (Partnership Reports permission); exports go through the
// server's /export route so the export permission is enforced there.

import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useFmt } from "@/lib/currency"
import { useAuthStore } from "@/lib/store/auth-store"
import {
  getPartnerReport, listPartners,
  type Agreement, type Allocation, type Commitment, type Distribution, type LedgerRow, type Partner, type PartnerList,
  type PartnerLoans, type Performance, type Reconciliation,
} from "@/lib/api/generic-partners"
import { BALANCE_NOT_CASH, KIND_LABELS } from "@/lib/generic/partner-math"
import { StatementView } from "@/components/generic/partners/tabs-other"
import { ExportButtons, PartnerScopeFilter, PartnerSelect, usePartnerAccess, yearStartIso, todayIso } from "@/components/generic/partners/shared"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import type { PdfExportOptions } from "@/lib/utils/pdf-export"

type Col = { key: string; header: string; money?: boolean; total?: boolean }
type Built = { columns: Col[]; rows: Record<string, any>[]; note?: string }
type Filters = { project: string; from: string; to: string; partnerId: number | null; status: string }

const sumBy = (rows: LedgerRow[], keyOf: (r: LedgerRow) => string, init: (r: LedgerRow) => Record<string, any>, add: (acc: Record<string, any>, r: LedgerRow) => void) => {
  const m = new Map<string, Record<string, any>>()
  for (const r of rows) { const k = keyOf(r); if (!m.has(k)) m.set(k, init(r)); add(m.get(k)!, r) }
  return [...m.values()]
}

const REPORTS: { key: string; title: string; purpose: string; statusFilter?: string[]; load: (f: Filters) => Promise<Built> }[] = [
  { key: "capital", title: "Partner Capital Summary", purpose: "Contributions, withdrawals and net capital.", statusFilter: ["Active", "Inactive", "Retired", "Exited"],
    load: async (f) => {
      const d = await getPartnerReport<PartnerList>("positions", { project: f.project, to: f.to })
      return { columns: [{ key: "name", header: "Partner" }, { key: "opening", header: "Opening capital", money: true, total: true }, { key: "contributed", header: "Contributed", money: true, total: true },
        { key: "withdrawn", header: "Withdrawn", money: true, total: true }, { key: "settled", header: "Settlements", money: true, total: true }, { key: "net", header: "Net capital", money: true, total: true }],
        rows: d.partners.map((p) => ({ partnerId: p.partnerId, status: p.status, name: p.name, opening: p.openingCapital, contributed: p.contributed, withdrawn: p.capitalWithdrawn, settled: p.settlements, net: p.netCapital })),
        note: `Capital as at ${f.to}.` }
    } },
  { key: "balances", title: "Partner Account Balances", purpose: "Each partner's financial position.", statusFilter: ["Active", "Inactive", "Retired", "Exited"],
    load: async (f) => {
      const d = await getPartnerReport<PartnerList>("positions", { project: f.project, to: f.to })
      return { columns: [{ key: "name", header: "Partner" }, { key: "own", header: "Ownership %" }, { key: "share", header: "Profit share %" }, { key: "capital", header: "Net capital", money: true, total: true },
        { key: "profit", header: "Allocated profit", money: true, total: true }, { key: "loss", header: "Allocated losses", money: true, total: true },
        { key: "paid", header: "Distributed", money: true, total: true }, { key: "balance", header: "Account balance", money: true, total: true }, { key: "loans", header: "Loans owed to partner", money: true, total: true }],
        rows: d.partners.map((p) => ({ partnerId: p.partnerId, status: p.status, name: p.name, own: p.ownershipPct ?? "", share: p.profitPct ?? "", capital: p.netCapital, profit: p.profitAllocated, loss: p.lossAllocated,
          paid: (p.distributed ?? 0) + (p.drawings ?? 0), balance: p.balance, loans: p.loanFromPartner })), note: BALANCE_NOT_CASH }
    } },
  { key: "statement", title: "Partner Financial Statement", purpose: "Detailed transaction history with running balance.", load: async () => ({ columns: [], rows: [] }) },
  { key: "allocations", title: "Profit Allocation Report", purpose: "Approved profit and loss allocations.", statusFilter: ["Approved", "Draft", "Reversed", "Cancelled"],
    load: async (f) => {
      const d = await getPartnerReport<Allocation[]>("allocations", { project: f.project })
      const rows = d.filter((a) => a.to >= f.from && a.from <= f.to).flatMap((a) => a.partners.map((p) => ({ partnerId: p.partnerId, status: a.status, number: a.allocationNumber,
        kind: a.kind === "Period" ? "Period" : a.kind === "Adjustment" ? "Correction" : "Retained released", scope: a.scope === "Company" ? "Company" : a.projectLabel,
        period: `${a.from} – ${a.to}`, name: p.partnerName, amount: p.amount, approvedBy: a.approvedBy ?? "" })))
      return { columns: [{ key: "number", header: "Allocation" }, { key: "kind", header: "Kind" }, { key: "scope", header: "Scope" }, { key: "period", header: "Period" }, { key: "name", header: "Partner" },
        { key: "status", header: "Status" }, { key: "amount", header: "Profit (+) / loss (−)", money: true, total: true }, { key: "approvedBy", header: "Approved by" }], rows }
    } },
  { key: "distributions", title: "Profit Distribution Report", purpose: "Actual distributions paid.", statusFilter: ["Paid", "Pending", "Cancelled", "PaymentReversed"],
    load: async (f) => {
      const d = await getPartnerReport<Distribution[]>("distributions", { project: f.project })
      const rows = d.filter((x) => x.payDate >= f.from && x.payDate <= f.to).flatMap((x) => x.lines.map((l) => ({ partnerId: l.partnerId, status: l.status, number: x.distributionNumber,
        date: x.payDate, name: l.partnerName, from: x.allocationNumber ?? "", account: x.cashAccount ?? "", amount: l.amount, ahead: l.excessReason ?? "" })))
      return { columns: [{ key: "number", header: "Distribution" }, { key: "date", header: "Pay date" }, { key: "name", header: "Partner" }, { key: "from", header: "Allocation" },
        { key: "account", header: "Paid from" }, { key: "status", header: "Status" }, { key: "amount", header: "Amount", money: true, total: true }, { key: "ahead", header: "Paid ahead of profit" }], rows }
    } },
  { key: "undistributed", title: "Undistributed Profit Report", purpose: "Allocated profit not yet paid.", statusFilter: ["Active", "Inactive", "Retired", "Exited"],
    load: async (f) => {
      const d = await getPartnerReport<PartnerList>("positions", { project: f.project, to: f.to })
      return { columns: [{ key: "name", header: "Partner" }, { key: "opening", header: "Opening undistributed", money: true, total: true }, { key: "profit", header: "Allocated profit", money: true, total: true },
        { key: "loss", header: "Allocated losses", money: true, total: true }, { key: "paid", header: "Distributed & drawn", money: true, total: true },
        { key: "und", header: "Undistributed", money: true, total: true }, { key: "ahead", header: "Drawn ahead", money: true, total: true }],
        rows: d.partners.map((p) => ({ partnerId: p.partnerId, status: p.status, name: p.name, opening: p.openingCurrent, profit: p.profitAllocated, loss: p.lossAllocated,
          paid: (p.distributed ?? 0) + (p.drawings ?? 0), und: p.undistributedProfit, ahead: p.drawnAhead })) }
    } },
  { key: "retained", title: "Retained Profit Report", purpose: "Company profits retained for future use.",
    load: async (f) => {
      const d = await getPartnerReport<Allocation[]>("allocations", { project: f.project })
      const rows = d.filter((a) => a.status === "Approved" && (a.retained > 0 || a.kind === "RetainedRelease") && a.to >= f.from && a.from <= f.to)
        .map((a) => ({ number: a.allocationNumber, scope: a.scope === "Company" ? "Company" : a.projectLabel, period: `${a.from} – ${a.to}`,
          retained: a.kind === "RetainedRelease" ? 0 : a.retained, released: a.kind === "RetainedRelease" ? a.allocated : 0 }))
      return { columns: [{ key: "number", header: "Allocation" }, { key: "scope", header: "Scope" }, { key: "period", header: "Period" },
        { key: "retained", header: "Retained", money: true, total: true }, { key: "released", header: "Released to partners", money: true, total: true }], rows,
        note: "Retained profit stays in the company, unallocated, until an approved release shares it." }
    } },
  { key: "project-partnership", title: "Project Partnership Report", purpose: "Partner participation by project.",
    load: async (f) => {
      const d = await getPartnerReport<LedgerRow[]>("transactions", { project: f.project, from: f.from, to: f.to })
      const rows = sumBy(d.filter((r) => r.posted && r.account !== "Loan"), (r) => `${r.projectLabel}|${r.partnerId}`,
        (r) => ({ partnerId: r.partnerId, project: r.projectLabel, name: r.partnerName, capital: 0, profit: 0, paid: 0, net: 0 }),
        (a, r) => { if (r.account === "Capital") a.capital += r.amount; if (r.kind === "ProfitAllocation" || r.kind === "LossAllocation") a.profit += r.amount; if (r.kind === "ProfitDistribution" || r.kind === "Drawing") a.paid -= r.amount; a.net += r.amount })
      return { columns: [{ key: "project", header: "Project" }, { key: "name", header: "Partner" }, { key: "capital", header: "Capital movement", money: true, total: true },
        { key: "profit", header: "Profit / loss", money: true, total: true }, { key: "paid", header: "Distributed", money: true, total: true }, { key: "net", header: "Net change", money: true, total: true }], rows }
    } },
  { key: "project-capital", title: "Project Capital Contribution Report", purpose: "Contributions per partner per project.",
    load: async (f) => {
      const d = await getPartnerReport<LedgerRow[]>("transactions", { project: f.project, from: f.from, to: f.to, kinds: "Contribution,CapitalWithdrawal,Settlement" })
      const rows = sumBy(d.filter((r) => r.posted), (r) => `${r.projectLabel}|${r.partnerId}`, (r) => ({ partnerId: r.partnerId, project: r.projectLabel, name: r.partnerName, in: 0, out: 0, net: 0 }),
        (a, r) => { if (r.amount > 0) a.in += r.amount; else a.out -= r.amount; a.net += r.amount })
      return { columns: [{ key: "project", header: "Project" }, { key: "name", header: "Partner" }, { key: "in", header: "Contributed", money: true, total: true },
        { key: "out", header: "Withdrawn", money: true, total: true }, { key: "net", header: "Net capital", money: true, total: true }], rows }
    } },
  { key: "project-profit", title: "Project Profit Sharing Report", purpose: "Allocated project profits.",
    load: async (f) => {
      const d = await getPartnerReport<LedgerRow[]>("transactions", { project: f.project, from: f.from, to: f.to, kinds: "ProfitAllocation,LossAllocation" })
      const rows = sumBy(d.filter((r) => r.posted), (r) => `${r.projectLabel}|${r.partnerId}`, (r) => ({ partnerId: r.partnerId, project: r.projectLabel, name: r.partnerName, profit: 0, loss: 0, net: 0 }),
        (a, r) => { if (r.amount > 0) a.profit += r.amount; else a.loss -= r.amount; a.net += r.amount })
      return { columns: [{ key: "project", header: "Project" }, { key: "name", header: "Partner" }, { key: "profit", header: "Profit allocated", money: true, total: true },
        { key: "loss", header: "Loss allocated", money: true, total: true }, { key: "net", header: "Net", money: true, total: true }], rows }
    } },
  { key: "loans", title: "Partner Loan Report", purpose: "Outstanding financing balances.", statusFilter: ["Active", "Paid", "Repaid", "Draft", "Reversed", "Cancelled"],
    load: async (f) => {
      const d = await getPartnerReport<PartnerLoans>("loans", { partnerId: f.partnerId ?? undefined })
      const rows = [
        ...d.fromPartners.map((l) => ({ partnerId: l.partnerId, status: l.status, direction: "Borrowed from partner", loan: l.loanNumber ?? `#${l.loanId}`, name: l.partnerName, date: l.loanDate?.slice(0, 10), principal: l.principal, repaid: l.principalPaid, outstanding: l.outstanding })),
        ...d.toPartners.map((l) => ({ partnerId: l.partnerId, status: l.status, direction: "Lent to partner", loan: l.loanNumber, name: l.partnerName, date: l.loanDate, principal: l.principal, repaid: l.principal - l.outstanding, outstanding: l.outstanding })),
      ]
      return { columns: [{ key: "direction", header: "Direction" }, { key: "loan", header: "Loan" }, { key: "name", header: "Partner" }, { key: "date", header: "Date" }, { key: "status", header: "Status" },
        { key: "principal", header: "Principal", money: true }, { key: "repaid", header: "Principal repaid", money: true }, { key: "outstanding", header: "Outstanding", money: true }], rows,
        note: "Loans are kept apart from capital and profit shares; the two directions are not netted." }
    } },
  { key: "commitments", title: "Capital Commitment Report", purpose: "Promised versus actual funding.",
    load: async (f) => {
      const d = await getPartnerReport<Commitment[]>("commitments", { project: f.project })
      return { columns: [{ key: "project", header: "Project" }, { key: "name", header: "Partner" }, { key: "status", header: "Status" }, { key: "committed", header: "Committed", money: true, total: true },
        { key: "contributed", header: "Contributed", money: true, total: true }, { key: "remaining", header: "Remaining", money: true, total: true }],
        rows: d.map((c) => ({ partnerId: c.partnerId, status: c.status, project: c.projectLabel, name: c.partnerName, committed: c.committed, contributed: c.contributed, remaining: c.remaining })),
        note: "A commitment is a promise: it moves no cash and no capital until money is contributed." }
    } },
  { key: "agreements", title: "Partnership Agreement History", purpose: "Historical agreements and ratios.", statusFilter: ["Approved", "Draft", "Cancelled"],
    load: async (f) => {
      const d = await getPartnerReport<Agreement[]>("agreements", { project: f.project })
      return { columns: [{ key: "number", header: "Agreement" }, { key: "scope", header: "Scope" }, { key: "method", header: "Method" }, { key: "from", header: "From" }, { key: "to", header: "To" },
        { key: "version", header: "Version" }, { key: "status", header: "Status" }, { key: "name", header: "Partner" }, { key: "own", header: "Ownership %" }, { key: "profit", header: "Profit %" }, { key: "loss", header: "Loss %" }],
        rows: d.flatMap((a) => a.lines.map((l) => ({ partnerId: l.partnerId, status: a.status, number: `${a.agreementNumber} ${a.name}`, scope: a.scope === "Company" ? "Company" : a.projectLabel, method: a.method,
          from: a.effectiveFrom, to: a.effectiveTo ?? "", version: a.version, name: l.partnerName, own: l.ownershipPct ?? "", profit: l.profitPct ?? "", loss: l.lossPct ?? "" }))) }
    } },
  { key: "reconciliation", title: "Profit Allocation Reconciliation", purpose: "Allocated versus unallocated profits.",
    load: async (f) => {
      const d = await getPartnerReport<Reconciliation>("reconciliation", { from: f.from, to: f.to })
      return { columns: [{ key: "label", header: "Slice" }, { key: "result", header: "Result", money: true, total: true }, { key: "sharedInProjectRuns", header: "Shared in project runs", money: true, total: true },
        { key: "sharedInCompanyRuns", header: "Shared in company runs", money: true, total: true }, { key: "unshared", header: "Shared automatically", money: true, total: true },
        { key: "allocatedToPartners", header: "To partners", money: true, total: true }, { key: "retained", header: "Retained", money: true, total: true }],
        rows: d.rows, note: `Retained available: ${d.totals.retainedAvailable}.` }
    } },
  { key: "performance", title: "Partner Investment Performance", purpose: "Profit earned on the capital invested.",
    load: async (f) => {
      const d = await getPartnerReport<Performance>("performance", { project: f.project, from: f.from, to: f.to })
      return { columns: [{ key: "partnerName", header: "Partner" }, { key: "averageCapital", header: "Average net capital", money: true }, { key: "contributedInPeriod", header: "Contributed in period", money: true, total: true },
        { key: "withdrawnInPeriod", header: "Withdrawn in period", money: true, total: true }, { key: "netProfit", header: "Net profit allocated", money: true, total: true },
        { key: "distributed", header: "Distributed", money: true, total: true }, { key: "returnPct", header: "Return on capital %" }], rows: d.rows, note: d.formula }
    } },
]

type Row = Record<string, any>

const emptyFilters = (): Filters => ({ project: "all", from: yearStartIso(), to: todayIso(), partnerId: null, status: "all" })

function ReportsPage() {
  const router = useRouter()
  const params = useSearchParams()
  const fmt = useFmt()
  const access = usePartnerAccess()
  const farmName = useAuthStore((s) => s.activeFarmName)
  const key = params.get("report") ?? "balances"
  const report = REPORTS.find((r) => r.key === key) ?? REPORTS[1]
  const isStatement = report.key === "statement"
  const [f, setF] = useState<Filters>(emptyFilters)
  const [partners, setPartners] = useState<Partner[]>([])
  const [built, setBuilt] = useState<Built | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { listPartners().then((l) => setPartners(l.partners)).catch(() => {}) }, [])
  useEffect(() => {
    if (isStatement) return
    let alive = true
    setLoading(true); setBuilt(null); setError(null)
    report.load(f)
      .then((b) => { if (alive) setBuilt(b) })
      .catch((e) => { if (alive) setError(`Could not run the report: ${e?.message ?? String(e)}`) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [report, f.project, f.from, f.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo<Row[]>(() => (built?.rows ?? []).filter((r) => (f.partnerId == null || r.partnerId == null || r.partnerId === f.partnerId) && (f.status === "all" || r.status === f.status)), [built, f.partnerId, f.status])

  // The report's own column list, as grid columns: same values, same totals.
  const columns = useMemo<GridColumn<Row>[]>(() => (built?.columns ?? []).map((c, i) => ({
    key: c.key,
    header: c.header,
    value: (r: Row) => (c.money ? Number(r[c.key] ?? 0) : c.key === "kind" ? (KIND_LABELS[r[c.key]] ?? r[c.key]) : (r[c.key] === "" ? null : r[c.key])),
    format: c.money ? "money" as const : undefined,
    total: c.total ? "sum" as const : undefined,
    primary: i === 0,
    cellClassName: c.money ? (r: Row) => (Number(r[c.key]) < 0 ? "text-rose-700" : undefined) : undefined,
    render: c.key === "name" ? (r: Row) => (r.partnerId ? <Link className="hover:underline text-slate-900" href={`/generic-partners/${r.partnerId}`}>{r[c.key]}</Link> : r[c.key]) : undefined,
  })), [built])
  const grid = useReportGrid(columns, rows, { totalsLabel: "Total" })

  // Exports keep going through the partner ExportButtons: they check the
  // export permission and ask the server first. The shell's own PDF / Excel /
  // email would skip that check, so the shell is not handed a PDF definition.
  const pdf: PdfExportOptions | null = built ? {
    ...grid.pdf({ title: report.title, filename: report.key, farmName: farmName ?? undefined, fromDate: f.from, toDate: f.to, orientation: "landscape" }),
  } : null

  // Headline figures: the report's last few totalled money columns (the
  // "net" / "balance" / "outstanding" end of each table), plus a count.
  const totalled = (built?.columns ?? []).filter((c) => c.money && c.total).slice(-3)
  const partnerCount = new Set(rows.map((r) => r.partnerId).filter((x) => x != null)).size

  return (
    <GenericReportShell
      reportId={`/generic-reports/partnership?report=${report.key}`}
      // Its own ExportButtons check the partnership export permission first.
      hideExports
      title={report.title}
      description={report.purpose}
      busy={!isStatement && loading && !built}
      error={error}
      onClearError={() => setError(null)}
      {...(isStatement ? {} : {
        fromDate: f.from, toDate: f.to,
        onFromDateChange: (from: string) => setF((p) => ({ ...p, from })),
        onToDateChange: (to: string) => setF((p) => ({ ...p, to })),
        onClearFilters: () => setF(emptyFilters()),
      })}
      filters={<>
        <div className="flex items-center gap-1.5">
          <Label className="text-xs text-slate-600 whitespace-nowrap">Report</Label>
          <Select value={report.key} onValueChange={(v) => router.replace(`/generic-reports/partnership?report=${v}`)}>
            <SelectTrigger className="w-64 h-9"><SelectValue /></SelectTrigger>
            <SelectContent>{REPORTS.map((r) => <SelectItem key={r.key} value={r.key}>{r.title}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {!isStatement && (
          <>
            <PartnerScopeFilter value={f.project} onChange={(v) => setF((p) => ({ ...p, project: v }))} />
            <div className="w-56"><PartnerSelect partners={partners} value={f.partnerId} onChange={(v) => setF((p) => ({ ...p, partnerId: v }))} allowAll="All partners" includeExited /></div>
            {report.statusFilter && (
              <div className="flex items-center gap-1.5"><Label className="text-xs text-slate-600">Status</Label>
                <Select value={f.status} onValueChange={(v) => setF((p) => ({ ...p, status: v }))}><SelectTrigger className="w-40 h-9"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">All</SelectItem>{report.statusFilter.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
            )}
          </>
        )}
      </>}
      filterSummary={isStatement ? undefined : {
        Project: f.project === "all" ? "" : f.project,
        Partner: f.partnerId == null ? "" : partners.find((p) => p.partnerId === f.partnerId)?.name ?? String(f.partnerId),
        Status: f.status,
      }}
      actions={!isStatement && pdf ? (
        <ExportButtons pdf={pdf} canExport={access.exportReports}
          check={() => getPartnerReport(report.key === "balances" || report.key === "capital" || report.key === "undistributed" ? "positions" : "dashboard", { project: f.project }, true)} />
      ) : undefined}
      summary={!isStatement && built && totalled.length > 0 ? <>
        {partnerCount > 0 && <KpiTile label="Partners" value={partnerCount.toLocaleString()} hint={`${rows.length} line${rows.length === 1 ? "" : "s"}`} />}
        {totalled.map((c) => {
          const v = rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0)
          return <KpiTile key={c.key} label={c.header} value={fmt(v)} tone={v < 0 ? "bad" : undefined} />
        })}
      </> : undefined}
      mobileCards={false}
    >
      {isStatement ? <StatementView partners={partners} /> : (
        <>
          {built && <ReportGrid grid={grid} rowKey={(_r, i) => i} empty="Nothing for these filters." />}
          {built?.note && <p className="mt-2 text-xs text-slate-500">{built.note}</p>}
        </>
      )}
    </GenericReportShell>
  )
}

export default function Page() {
  return <Suspense fallback={null}><ReportsPage /></Suspense>
}
