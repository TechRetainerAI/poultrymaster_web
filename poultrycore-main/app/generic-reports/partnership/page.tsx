"use client"

// Partnership Reports (Partners & Capital, 549). Fifteen reports, one page:
// every report reads the same partner ledger, so they always agree with the
// Partners & Capital page and with each other. Data comes from
// /partner-reports/* (Partnership Reports permission); exports go through the
// server's /export route so the export permission is enforced there.

import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Handshake, Loader2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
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
        { key: "sharedInCompanyRuns", header: "Shared in company runs", money: true, total: true }, { key: "unshared", header: "Unshared", money: true, total: true },
        { key: "allocatedToPartners", header: "To partners", money: true, total: true }, { key: "retained", header: "Retained", money: true, total: true }],
        rows: d.rows, note: `Inventory purchases left out of the shared result (counted once, as cost of goods sold): ${d.totals.excludedInventoryPurchases}. Retained available: ${d.totals.retainedAvailable}.` }
    } },
  { key: "performance", title: "Partner Investment Performance", purpose: "Profit earned on the capital invested.",
    load: async (f) => {
      const d = await getPartnerReport<Performance>("performance", { project: f.project, from: f.from, to: f.to })
      return { columns: [{ key: "partnerName", header: "Partner" }, { key: "averageCapital", header: "Average net capital", money: true }, { key: "contributedInPeriod", header: "Contributed in period", money: true, total: true },
        { key: "withdrawnInPeriod", header: "Withdrawn in period", money: true, total: true }, { key: "netProfit", header: "Net profit allocated", money: true, total: true },
        { key: "distributed", header: "Distributed", money: true, total: true }, { key: "returnPct", header: "Return on capital %" }], rows: d.rows, note: d.formula }
    } },
]

function ReportsPage() {
  const router = useRouter()
  const params = useSearchParams()
  const logout = useLogout()
  const { toast } = useToast()
  const fmt = useFmt()
  const access = usePartnerAccess()
  const farmName = useAuthStore((s) => s.activeFarmName)
  const key = params.get("report") ?? "balances"
  const report = REPORTS.find((r) => r.key === key) ?? REPORTS[1]
  const [f, setF] = useState<Filters>({ project: "all", from: yearStartIso(), to: todayIso(), partnerId: null, status: "all" })
  const [partners, setPartners] = useState<Partner[]>([])
  const [built, setBuilt] = useState<Built | null>(null)
  const [loading, setLoading] = useState(false)
  useEffect(() => { listPartners().then((l) => setPartners(l.partners)).catch(() => {}) }, [])
  useEffect(() => {
    if (report.key === "statement") return
    setLoading(true); setBuilt(null)
    report.load(f).then(setBuilt).catch((e) => toast({ title: "Could not run the report", description: e?.message ?? String(e), variant: "destructive" })).finally(() => setLoading(false))
  }, [report, f.project, f.from, f.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (built?.rows ?? []).filter((r) => (f.partnerId == null || r.partnerId == null || r.partnerId === f.partnerId) && (f.status === "all" || r.status === f.status)), [built, f.partnerId, f.status])
  const cell = (c: Col, v: any) => (c.money ? fmt(Number(v ?? 0)) : v ?? "")
  const totals = built?.columns.some((c) => c.total)
  const pdf = built ? {
    title: report.title, filename: report.key, farmName: farmName ?? undefined, fromDate: f.from, toDate: f.to, orientation: "landscape" as const,
    columns: built.columns.map((c) => ({ header: c.header, key: c.key, align: c.money ? "right" as const : "left" as const })),
    rows: rows.map((r) => Object.fromEntries(built.columns.map((c) => [c.key, cell(c, r[c.key])]))),
    totalsRow: totals ? built.columns.map((c, i) => i === 0 ? "Total" : c.total ? fmt(rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0)) : "") : undefined,
  } : null
  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
          <Link href="/generic-reports" className="text-sm text-slate-600 hover:underline inline-flex items-center gap-1 print:hidden"><ArrowLeft className="h-4 w-4" />Reports</Link>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><Handshake className="h-6 w-6 text-emerald-600" />Partnership Reports</h1>
          <div className="flex flex-wrap items-end gap-2 rounded border bg-white p-2 print:hidden">
            <div className="space-y-1">
              <Label className="text-xs">Report</Label>
              <Select value={report.key} onValueChange={(v) => router.replace(`/generic-reports/partnership?report=${v}`)}>
                <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
                <SelectContent>{REPORTS.map((r) => <SelectItem key={r.key} value={r.key}>{r.title}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {report.key !== "statement" && (
              <>
                <PartnerScopeFilter value={f.project} onChange={(v) => setF({ ...f, project: v })} />
                <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className="w-40" /></div>
                <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className="w-40" /></div>
                <div className="w-56 space-y-1"><Label className="text-xs">Partner</Label><PartnerSelect partners={partners} value={f.partnerId} onChange={(v) => setF({ ...f, partnerId: v })} allowAll="All partners" includeExited /></div>
                {report.statusFilter && (
                  <div className="space-y-1"><Label className="text-xs">Status</Label>
                    <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v })}><SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="all">All</SelectItem>{report.statusFilter.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
                )}
                {pdf && <ExportButtons pdf={pdf} canExport={access.exportReports} check={() => getPartnerReport(report.key === "balances" || report.key === "capital" || report.key === "undistributed" ? "positions" : "dashboard", { project: f.project }, true)} />}
              </>
            )}
          </div>
          <p className="text-sm text-slate-600">{report.purpose}</p>
          {report.key === "statement" ? <StatementView partners={partners} /> : (
            <Card>
              <CardContent className="pt-4 overflow-x-auto">
                {loading && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}
                {built && (
                  <Table>
                    <TableHeader><TableRow>{built.columns.map((c) => <TableHead key={c.key} className={c.money ? "text-right" : ""}>{c.header}</TableHead>)}</TableRow></TableHeader>
                    <TableBody>
                      {rows.length === 0 && <TableRow><TableCell colSpan={built.columns.length} className="text-center text-slate-500 py-6">Nothing for these filters.</TableCell></TableRow>}
                      {rows.map((r, i) => (
                        <TableRow key={i}>{built.columns.map((c) => (
                          <TableCell key={c.key} className={c.money ? `text-right tabular-nums ${Number(r[c.key]) < 0 ? "text-rose-700" : ""}` : ""}>
                            {c.key === "name" && r.partnerId ? <Link className="hover:underline" href={`/generic-partners/${r.partnerId}`}>{r[c.key]}</Link> : c.key === "kind" ? (KIND_LABELS[r[c.key]] ?? r[c.key]) : cell(c, r[c.key])}
                          </TableCell>))}
                        </TableRow>
                      ))}
                    </TableBody>
                    {totals && rows.length > 0 && (
                      <TableFooter><TableRow>{built.columns.map((c, i) => <TableCell key={c.key} className={c.money ? "text-right tabular-nums" : ""}>{i === 0 ? "Total" : c.total ? fmt(rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0)) : ""}</TableCell>)}</TableRow></TableFooter>
                    )}
                  </Table>
                )}
                {built?.note && <p className="mt-2 text-xs text-slate-500">{built.note}</p>}
              </CardContent>
            </Card>
          )}
        </main>
      </div>
    </div>
  )
}

export default function Page() {
  return <Suspense fallback={null}><ReportsPage /></Suspense>
}
