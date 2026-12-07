"use client"

// Livestock Financial Activity -- poultry's page (app/poultry-financial-activity):
// every money event with its cash side (money in / out, running cash) and its
// profit side (revenue / expense / profit impact) on one row, and what it
// changed (customer and supplier balances, stock, loans, owner funding,
// assets, staff advances, employee credit). The bridge between Cash Flow and
// Profit & Loss: the three read the same ledgers. Migration 587.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Activity, ChevronDown, ChevronRight, Download, RefreshCw, Search, TrendingUp, Wallet } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DataPagination } from "@/components/ui/data-pagination"
import { SortableHeader, sortData, toggleSort, type SortDirection } from "@/components/ui/sortable-header"
import { usePagination } from "@/hooks/use-pagination"
import { useLogout } from "@/hooks/use-logout"
import { useFmt } from "@/lib/currency"
import { defaultReportRange, rangeToPeriod } from "@/lib/date-ranges"
import { PeriodSelect } from "@/components/ui/period-select"
import { cn, formatDateShort } from "@/lib/utils"
import { getFinancialActivity, type FinancialActivity, type FaRow } from "@/lib/api/livestock"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const FILTERS = [
  { value: "all", label: "All activity" }, { value: "cash", label: "Cash" }, { value: "pl", label: "Profit & loss" },
  { value: "Operating", label: "Operating" }, { value: "Financing", label: "Financing" }, { value: "Owner", label: "Owner" },
  { value: "Capital", label: "Capital" }, { value: "Inventory", label: "Inventory" }, { value: "InternalTransfer", label: "Internal transfers" },
  { value: "EmployeeLoan", label: "Employee loan" },
]
const SOURCE_HREF: Record<string, (id: number) => string> = {
  Sale: (id) => `/livestock-sales/${id}`, Purchase: (id) => `/livestock-purchases/${id}`, PayRun: () => "/livestock-payroll",
  Expense: () => "/livestock-expenses", Loan: () => "/livestock-loans", LoanRepayment: () => "/livestock-loans", OwnerMoney: () => "/livestock-owner-money",
  Asset: () => "/livestock-assets", AssetCost: () => "/livestock-assets", AssetSale: () => "/livestock-assets", Depreciation: () => "/livestock-assets",
  Transfer: () => "/livestock-cash-transfers", StaffLoan: () => "/livestock-employee-loans", StaffLoanRepayment: () => "/livestock-employee-loans",
  EmployeeCredit: () => "/livestock-employee-credit", InternalUse: () => "/livestock-internal-use", CustomerPayment: () => "/livestock-customer-payments",
  SupplierPayment: () => "/livestock-supplier-payments", Reconciliation: () => "/livestock-cash-reconciliation",
}

function Tile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "good" | "bad" }) {
  return <Card><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wider text-slate-500 truncate">{label}</p>
    <div className={cn("text-lg sm:text-xl font-bold mt-1 truncate", tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-rose-600" : "text-slate-900")}>{value}</div>
    {hint && <p className="text-xs text-slate-500">{hint}</p>}</CardContent></Card>
}

export default function LivestockFinancialActivityPage() {
  const fmt = useFmt()
  const logout = useLogout()
  // Poultry's default: the last 30 days.
  const [from, setFrom] = useState(() => defaultReportRange().from)
  const [to, setTo] = useState(() => defaultReportRange().to)
  const [data, setData] = useState<FinancialActivity | null>(null)
  const [filter, setFilter] = useState("all")
  const [search, setSearch] = useState("")
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<SortDirection>(null)

  const load = useCallback(async () => { setData(null); try { setData(await getFinancialActivity(from, to)) } catch { setData({ from, to, summary: { moneyIn: 0, moneyOut: 0, openingCash: 0, closingCash: 0, revenue: 0, expenses: 0, netProfit: 0, cashEvents: 0, nonCashEvents: 0 }, rows: [] }) } }, [from, to])
  useEffect(() => { load() }, [load])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data?.rows ?? []).filter((r) => (filter === "all" || (filter === "cash" ? r.isCash : filter === "pl" ? r.isPL : r.activity === filter))
      && (!q || [r.description ?? "", r.category, r.type].some((x) => x.toLowerCase().includes(q))))
  }, [data, filter, search])
  const sorted = useMemo(() => sortData(rows, sortKey, sortDir, (x, k) => (x as unknown as Record<string, unknown>)[k]), [rows, sortKey, sortDir])
  const pg = usePagination(sorted, 20)
  const onSort = (k: string) => { const n = toggleSort(k, sortKey, sortDir); setSortKey(n.key); setSortDir(n.direction) }
  const s = data?.summary

  const exportCsv = () => {
    const head = ["Date", "Type", "Category", "Description", "Money in", "Money out", "Revenue", "Expense", "Profit impact", "Running cash"]
    const lines = rows.map((r) => [r.date, r.type, r.category, r.description ?? "", r.moneyIn, r.moneyOut, r.revenue, r.expense, r.profitImpact, r.runningCash])
    const csv = [head, ...lines].map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n")
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `livestock-financial-activity-${from}-${to}.csv`; a.click()
  }
  const link = (r: FaRow) => r.sourceId && SOURCE_HREF[r.sourceType] ? SOURCE_HREF[r.sourceType](r.sourceId) : null

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100"><Activity className="h-5 w-5 text-amber-700" /></div>
              <div><h1 className="text-xl font-bold text-slate-900 sm:text-2xl">Financial Activity</h1>
                <p className="text-sm text-slate-600">Every money event — what it did to cash and what it did to profit</p></div>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button asChild variant="outline"><Link href="/livestock-cash-flow"><Wallet className="h-4 w-4 mr-1" /> Cash Flow</Link></Button>
              <Button asChild variant="outline"><Link href="/livestock-profit-loss"><TrendingUp className="h-4 w-4 mr-1" /> Profit & Loss</Link></Button>
              <Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4 mr-1" /> Export CSV</Button>
              <Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-7 gap-3">
            <Tile label="Money in" value={fmt(s?.moneyIn ?? 0)} tone="good" />
            <Tile label="Money out" value={fmt(s?.moneyOut ?? 0)} tone="bad" />
            <Tile label="Net cash flow" value={fmt((s?.moneyIn ?? 0) - (s?.moneyOut ?? 0))} />
            <Tile label="Closing cash" value={fmt(s?.closingCash ?? 0)} hint={`Opening ${fmt(s?.openingCash ?? 0)}`} />
            <Tile label="Revenue" value={fmt(s?.revenue ?? 0)} tone="good" />
            <Tile label="Expenses" value={fmt(s?.expenses ?? 0)} tone="bad" />
            <Tile label="Net profit" value={fmt(s?.netProfit ?? 0)} tone={(s?.netProfit ?? 0) >= 0 ? "good" : "bad"} hint={`${s?.cashEvents ?? 0} cash · ${s?.nonCashEvents ?? 0} non-cash events`} />
          </div>
          <Card><CardContent className="p-3 flex flex-wrap gap-2 items-center">
            {/* Poultry's Period dropdown: picks the From / To dates. */}
            <PeriodSelect label={null} className="w-44" value={rangeToPeriod(from, to)}
              onChange={(_p, rg) => { if (rg) { setFrom(rg.from); setTo(rg.to) } }} />
            <Input type="date" className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <span className="text-sm text-slate-500">to</span>
            <Input type="date" className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input className="pl-10" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Select value={filter} onValueChange={setFilter}><SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>{FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent></Select>
          </CardContent></Card>
          <Card><CardContent className="p-0 overflow-x-auto">
            {!data ? <p className="p-6 text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">Nothing happened in these dates.</p> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="w-8" />
                  <SortableHeader label="Date" sortKey="date" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                  <SortableHeader label="Type" sortKey="type" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                  <SortableHeader label="Category" sortKey="category" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                  <TableHead>Description</TableHead>
                  <SortableHeader label="Money in" sortKey="moneyIn" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                  <SortableHeader label="Money out" sortKey="moneyOut" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                  <SortableHeader label="Revenue" sortKey="revenue" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                  <SortableHeader label="Expense" sortKey="expense" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                  <SortableHeader label="Profit impact" sortKey="profitImpact" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                  <SortableHeader label="Running cash" sortKey="runningCash" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                  <TableHead />
                </TableRow></TableHeader>
                <TableBody>
                  {pg.pageItems.map((r) => (
                    <Fragment key={r.key}>
                      <TableRow>
                        <TableCell>{r.positionChanges.length > 0 && <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setOpen((x) => { const n = new Set(x); n.has(r.key) ? n.delete(r.key) : n.add(r.key); return n })}>
                          {open.has(r.key) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</Button>}</TableCell>
                        <TableCell className="whitespace-nowrap">{formatDateShort(r.date)}</TableCell>
                        <TableCell className="text-xs">{r.type}</TableCell>
                        <TableCell>{r.category}</TableCell>
                        <TableCell className="max-w-[260px] truncate">{r.description ?? "—"}</TableCell>
                        <TableCell className="text-right tabular-nums text-emerald-700">{r.moneyIn ? fmt(r.moneyIn) : ""}</TableCell>
                        <TableCell className="text-right tabular-nums text-rose-600">{r.moneyOut ? fmt(r.moneyOut) : ""}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.revenue ? fmt(r.revenue) : ""}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.expense ? fmt(r.expense) : ""}</TableCell>
                        <TableCell className={cn("text-right tabular-nums font-medium", r.profitImpact < 0 ? "text-rose-600" : r.profitImpact > 0 ? "text-emerald-700" : "text-slate-400")}>{r.profitImpact ? fmt(r.profitImpact) : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(r.runningCash)}</TableCell>
                        <TableCell>{link(r) && <Link className="text-xs text-amber-800 hover:underline" href={link(r)!}>Open</Link>}</TableCell>
                      </TableRow>
                      {open.has(r.key) && (
                        <TableRow className="hover:bg-transparent"><TableCell colSpan={12} className="bg-slate-50/70 p-3">
                          <Table>
                            <TableHeader><TableRow><TableHead>Position</TableHead><TableHead className="text-right">Increase</TableHead><TableHead className="text-right">Decrease</TableHead><TableHead>Explanation</TableHead></TableRow></TableHeader>
                            <TableBody>
                              {r.positionChanges.map((p, i) => (
                                <TableRow key={i}><TableCell>{p.position}</TableCell><TableCell className="text-right tabular-nums">{p.increase ? fmt(p.increase) : ""}</TableCell>
                                  <TableCell className="text-right tabular-nums">{p.decrease ? fmt(p.decrease) : ""}</TableCell><TableCell className="text-slate-600">{p.explanation}</TableCell></TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </TableCell></TableRow>
                      )}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            )}
            {rows.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
          </CardContent></Card>
        </main>
      </div>
    </div>
  )
}
