"use client"

// Livestock Cash Flow -- poultry's page (app/cash-flow): the money that moved
// in a period, with poultry's eight tiles (opening, in, out, cash at hand, net,
// net from running the farm, customer and supplier balances), the shared
// Insights dialog (money in by source, out by use) and Add Adjustment, and
// every cash entry with its flow group and a running balance (601).

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Lightbulb, Plus, Search, Wallet, Waves } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DataPagination } from "@/components/ui/data-pagination"
import { SortableHeader, sortData, toggleSort, type SortDirection } from "@/components/ui/sortable-header"
import { CashFlowInsightsDialog } from "@/components/cash/cash-flow-insights-dialog"
import { CashAdjustmentDialog } from "@/components/cash/cash-adjustment-dialog"
import { buildCashFlowAnalysis } from "@/lib/cash/cash-flow-analysis"
import type { FlowBucket } from "@/lib/cash/cash-flow"
import { usePagination } from "@/hooks/use-pagination"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { CASH_CATEGORY_LABEL } from "@/components/livestock/money-bits"
import {
  adjustCash, createLoan, getCashFlowRows, listCashAccounts, recordOwnerMoney,
  type CashAccount, type CashFlowRows, type FlowGroup,
} from "@/lib/api/livestock"

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
const todayIso = () => iso(new Date())
const monthStart = () => todayIso().slice(0, 8) + "01"
const GROUP_LABEL: Record<FlowGroup, string> = {
  OperatingIn: "Operating income", OperatingOut: "Operating expense", CapitalIn: "Capital received", CapitalOut: "Capital withdrawn",
  FinancingIn: "Loan received", FinancingOut: "Loan repaid", InvestingIn: "Asset sold", InvestingOut: "Asset bought",
  OtherIn: "Other money in", OtherOut: "Other money out", Transfer: "Between accounts",
}
const label = (c: string) => CASH_CATEGORY_LABEL[c] ?? c

function Tile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "good" | "bad" }) {
  return (
    <Card><CardContent className="p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p>
      <div className={cn("text-lg sm:text-xl font-bold mt-1 truncate", tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-rose-600" : "text-slate-900")}>{value}</div>
      {hint && <p className="text-xs text-slate-500 truncate">{hint}</p>}
    </CardContent></Card>
  )
}

function buckets(list: { category: string; amount: number }[]): FlowBucket[] {
  const total = list.reduce((t, x) => t + x.amount, 0) || 1
  return list.map((x) => ({ key: x.category, label: label(x.category), amount: x.amount, count: 0, percent: Math.round((x.amount / total) * 1000) / 10 }))
}

export default function LivestockCashFlowPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const { can } = usePermissions()
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(todayIso())
  const [data, setData] = useState<CashFlowRows | null>(null)
  const [prev, setPrev] = useState<CashFlowRows | null>(null)
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [search, setSearch] = useState("")
  const [group, setGroup] = useState("all")
  const [account, setAccount] = useState("all")
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<SortDirection>(null)
  const [insightsOpen, setInsightsOpen] = useState(false)
  const [adjusting, setAdjusting] = useState(false)

  const days = Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000) + 1)
  const load = useCallback(async () => {
    const pTo = new Date(from); pTo.setDate(pTo.getDate() - 1)
    const pFrom = new Date(pTo); pFrom.setDate(pFrom.getDate() - (days - 1))
    const [cur, before] = await Promise.all([getCashFlowRows({ from, to }), getCashFlowRows({ from: iso(pFrom), to: iso(pTo) })]).catch(() => [null, null])
    setData(cur); setPrev(before)
  }, [from, to, days])
  useEffect(() => { load() }, [load])
  useEffect(() => { listCashAccounts().then(setAccounts).catch(() => {}) }, [])

  const s = data?.summary
  const net = (s?.moneyIn ?? 0) - (s?.moneyOut ?? 0)
  const operatingNet = (s?.operatingIn ?? 0) - (s?.operatingOut ?? 0)
  const inB = useMemo(() => buckets(data?.inByCategory ?? []), [data])
  const outB = useMemo(() => buckets(data?.outByCategory ?? []), [data])
  const insights = useMemo(() => !s ? [] : buildCashFlowAnalysis({
    moneyIn: s.moneyIn, moneyOut: s.moneyOut, netCashFlow: net, operatingIn: s.operatingIn, operatingOut: s.operatingOut,
    financingIn: s.financingIn, financingOut: s.financingOut, cashAtHand: s.cashAtHand, offLedgerIn: 0, offLedgerOut: 0,
    transferVolume: s.transferVolume, movementCount: data?.rows.length ?? 0, daysInPeriod: days,
    previousMoneyIn: prev?.summary.moneyIn ?? 0, previousMoneyOut: prev?.summary.moneyOut ?? 0,
    previousNetCashFlow: (prev?.summary.moneyIn ?? 0) - (prev?.summary.moneyOut ?? 0),
    moneyInByCategory: inB.map((b) => ({ label: b.label, amount: b.amount, sharePercent: b.percent })),
    moneyOutByCategory: outB.map((b) => ({ label: b.label, amount: b.amount, sharePercent: b.percent })),
  }, fmt).map((a) => ({ id: a.id, tone: (a.tone === "good" ? "good" : a.tone === "watch" ? "warn" : "neutral") as "good" | "warn" | "neutral", headline: a.title, detail: a.detail })),
  [s, net, data, prev, days, inB, outB, fmt])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data?.rows ?? []).filter((r) => (group === "all" || r.flowGroup === group) && (account === "all" || String(r.accountId) === account)
      && (!q || [r.description ?? "", label(r.category), r.accountName].some((x) => x.toLowerCase().includes(q))))
      .map((r) => ({ ...r, type: GROUP_LABEL[r.flowGroup], categoryLabel: label(r.category) }))
  }, [data, group, account, search])
  const sorted = useMemo(() => sortData(rows, sortKey, sortDir, (x, k) => (x as unknown as Record<string, unknown>)[k]), [rows, sortKey, sortDir])
  const pg = usePagination(sorted, 15)
  const onSort = (k: string) => { const n = toggleSort(k, sortKey, sortDir); setSortKey(n.key); setSortDir(n.direction) }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100"><Waves className="h-5 w-5 text-amber-700" /></div>
              <div>
                <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">Cash Flow</h1>
                <p className="text-sm text-slate-600">Money that actually came in and went out of the farm's accounts</p>
              </div>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button variant="outline" onClick={() => setInsightsOpen(true)}><Lightbulb className="h-4 w-4 mr-1" /> Cash Flow Insights</Button>
              {(can("livestock.cash.create") || can("livestock.owner-money.create")) && <Button variant="outline" onClick={() => setAdjusting(true)}><Plus className="h-4 w-4 mr-1" /> Add Adjustment</Button>}
              <Button asChild className="bg-amber-700 hover:bg-amber-800"><Link href="/livestock-cash-accounts"><Wallet className="h-4 w-4 mr-1" /> Cash Accounts</Link></Button>
            </div>
          </div>

          <Card><CardContent className="p-3 flex flex-wrap gap-2 items-center">
            <Input type="date" className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <span className="text-sm text-slate-500">to</span>
            <Input type="date" className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input className="pl-10" placeholder="Search description, type, account…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </CardContent></Card>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tile label="Opening cash" value={fmt(s?.opening ?? 0)} />
            <Tile label="Money in" value={fmt(s?.moneyIn ?? 0)} tone="good" />
            <Tile label="Money out" value={fmt(s?.moneyOut ?? 0)} tone="bad" />
            <Tile label="Cash at hand" value={fmt(s?.cashAtHand ?? 0)} hint="All accounts, now" />
            <Tile label="Net cash flow" value={fmt(net)} tone={net >= 0 ? "good" : "bad"} />
            <Tile label="Net cash flow (strictly business)" value={fmt(operatingNet)} tone={operatingNet >= 0 ? "good" : "bad"} hint="Leaving out owner money, loans and assets" />
            <Tile label="Customer balances" value={fmt(s?.customerBalances ?? 0)} hint="Still owed to the farm" />
            <Tile label="Supplier balances" value={fmt(s?.supplierBalances ?? 0)} hint="The farm still owes" />
          </div>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Transaction History</CardTitle></CardHeader>
            <CardContent className="p-0">
              <div className="flex flex-wrap gap-2 px-4 pb-3">
                <Select value={group} onValueChange={setGroup}><SelectTrigger className="w-[200px]"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">All flows</SelectItem>{(Object.keys(GROUP_LABEL) as FlowGroup[]).map((g) => <SelectItem key={g} value={g}>{GROUP_LABEL[g]}</SelectItem>)}</SelectContent></Select>
                <Select value={account} onValueChange={setAccount}><SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">All accounts</SelectItem>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent></Select>
              </div>
              {!data ? <p className="p-6 text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">No money moved in these dates.</p> : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader><TableRow>
                      <SortableHeader label="Date" sortKey="date" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                      <SortableHeader label="Type" sortKey="type" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                      <SortableHeader label="Category" sortKey="categoryLabel" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                      <TableHead>Description</TableHead>
                      <SortableHeader label="Account" sortKey="accountName" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                      <SortableHeader label="Money in" sortKey="moneyIn" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                      <SortableHeader label="Money out" sortKey="moneyOut" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                      <SortableHeader label="Running cash" sortKey="running" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                    </TableRow></TableHeader>
                    <TableBody>
                      {pg.pageItems.map((r) => (
                        <TableRow key={r.txId}>
                          <TableCell className="whitespace-nowrap">{formatDateShort(r.date)}</TableCell>
                          <TableCell className="text-xs">{r.type}</TableCell>
                          <TableCell>{r.categoryLabel}</TableCell>
                          <TableCell className="max-w-[300px] truncate">{r.description ?? "—"}</TableCell>
                          <TableCell>{r.accountName}</TableCell>
                          <TableCell className="text-right tabular-nums text-emerald-700">{r.moneyIn ? fmt(r.moneyIn) : ""}</TableCell>
                          <TableCell className="text-right tabular-nums text-rose-600">{r.moneyOut ? fmt(r.moneyOut) : ""}</TableCell>
                          <TableCell className="text-right tabular-nums font-medium">{fmt(r.running)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {rows.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
            </CardContent>
          </Card>
        </main>
      </div>

      <CashFlowInsightsDialog
        open={insightsOpen}
        onOpenChange={setInsightsOpen}
        periodLabel={`${formatDateShort(from)} to ${formatDateShort(to)}`}
        totals={{ moneyIn: s?.moneyIn ?? 0, moneyOut: s?.moneyOut ?? 0, net, transferVolume: s?.transferVolume ?? 0, transferCount: 0, entryCount: data?.rows.length ?? 0 }}
        insights={insights}
        inBuckets={inB}
        outBuckets={outB}
        fmtMoney={fmt}
      />
      <CashAdjustmentDialog
        open={adjusting}
        onOpenChange={setAdjusting}
        accounts={accounts.map((a) => ({ accountId: a.accountId, accountName: a.name, isActive: a.isActive !== false }))}
        fmtMoney={fmt}
        onSubmit={async (i) => {
          if (!i.accountId) throw new Error("Choose the cash account.")
          if (i.adjustmentType === "OwnerInjection" || i.adjustmentType === "Withdrawal") {
            return recordOwnerMoney({ date: i.adjustmentDate, direction: i.adjustmentType === "OwnerInjection" ? "In" : "Out", amount: Math.abs(i.amount),
              accountId: i.accountId, notes: i.description || null, ownerName: i.ownerName })
          }
          if (i.adjustmentType === "LoanReceived" && i.amount > 0) {
            return createLoan({ lender: i.lenderName || "Lender", lenderType: "Other", accountNumber: null, amount: i.amount, amountReceived: i.amount, accountId: i.accountId,
              date: i.adjustmentDate, nextPaymentDue: null, interestRate: null, interestType: "Unknown", termMonths: null, frequency: null, notes: i.description || null, asDraft: false })
          }
          return adjustCash({ accountId: i.accountId, date: i.adjustmentDate, kind: i.adjustmentType === "OpeningBalance" ? "OpeningBalance" : "Correction", amount: i.amount, reason: i.description || i.adjustmentType })
        }}
        onDone={() => { setAdjusting(false); load() }}
      />
    </div>
  )
}
