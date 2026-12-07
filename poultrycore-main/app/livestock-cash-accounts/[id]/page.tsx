"use client"

// One livestock cash account -- poultry's /poultry-cash-accounts/[id]: the
// account's ledger with a running balance, a Cleared tick per entry (601),
// what came in and went out over the dates chosen, and Count / Adjust.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { ArrowLeft, Calculator, Search, SlidersHorizontal, Wallet } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DataPagination } from "@/components/ui/data-pagination"
import { RecordCashAdjustmentDialog } from "@/components/cash/record-cash-adjustment-dialog"
import { usePagination } from "@/hooks/use-pagination"
import { usePermissions } from "@/hooks/use-permissions"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { CASH_CATEGORY_LABEL } from "@/components/livestock/money-bits"
import { adjustCash, getCashFlowRows, listCashAccountsFull, setCleared, type CashAccountFull, type CashFlowRows } from "@/lib/api/livestock"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const ADJUST_REASONS = [
  { value: "Money found", label: "Money found" }, { value: "Money missing", label: "Money missing" },
  { value: "Bank charges", label: "Bank / MoMo charges" }, { value: "Interest earned", label: "Interest earned" },
  { value: "Entry error", label: "An entry was wrong" }, { value: "Other", label: "Other" },
]

function Stat({ label, value }: { label: string; value: string }) {
  return <Card><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</p><p className="mt-1 text-lg font-bold text-slate-900">{value}</p></CardContent></Card>
}

export default function LivestockCashAccountPage() {
  const { id } = useParams<{ id: string }>()
  const accountId = Number(id)
  const fmt = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const { can } = usePermissions()
  const [account, setAccount] = useState<CashAccountFull | null>(null)
  const [data, setData] = useState<CashFlowRows | null>(null)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState("all")
  const [adjusting, setAdjusting] = useState(false)
  const canManage = can("livestock.cash.create") || can("livestock.cash.edit")

  const load = useCallback(async () => {
    try {
      const [accounts, rows] = await Promise.all([listCashAccountsFull(true), getCashFlowRows({ accountId, from: from || undefined, to: to || undefined })])
      setAccount(accounts.find((a) => a.accountId === accountId) ?? null); setData(rows)
    } catch (e: any) { toast({ title: "Could not load", description: e?.message ?? String(e), variant: "destructive" }) }
  }, [accountId, from, to, toast])
  useEffect(() => { load() }, [load])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data?.rows ?? []).filter((r) => (category === "all" || r.category === category) && (!q || (r.description ?? "").toLowerCase().includes(q)))
  }, [data, search, category])
  const pg = usePagination(rows, 20)
  const categories = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.category))].sort(), [data])

  const toggle = async (txId: number, cleared: boolean) => {
    try { await setCleared(txId, cleared); setData((d) => d && { ...d, rows: d.rows.map((r) => (r.txId === txId ? { ...r, cleared } : r)) }) }
    catch (e: any) { toast({ title: "Not changed", description: e?.message ?? String(e), variant: "destructive" }) }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
          <Link href="/livestock-cash-accounts" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-amber-800"><ArrowLeft className="h-4 w-4" /> Cash Account</Link>
          <div className="flex items-end justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Wallet className="h-6 w-6 text-amber-700" /> {account?.name ?? "Account"}</h1>
              <p className="text-sm text-slate-500">{account ? `Opened ${formatDateShort(account.openingDate)}${account.isActive ? "" : " · closed"}` : ""}</p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button asChild variant="outline"><Link href={`/livestock-cash-reconciliation?accountId=${accountId}`}><Calculator className="h-4 w-4 mr-1" /> Count</Link></Button>
              {canManage && <Button variant="outline" onClick={() => setAdjusting(true)}><SlidersHorizontal className="h-4 w-4 mr-1" /> Adjust balance</Button>}
            </div>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label={from ? "Balance at start" : "Opening balance"} value={fmt(data?.summary.opening ?? account?.openingBalance ?? 0)} />
            <Stat label="Total money in" value={fmt(data?.summary.moneyIn ?? 0)} />
            <Stat label="Total money out" value={fmt(data?.summary.moneyOut ?? 0)} />
            <Stat label="Current balance" value={fmt(account?.balance ?? 0)} />
          </div>
          <Card><CardContent className="p-3 flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input className="pl-10" placeholder="Search description…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Input type="date" className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <Input type="date" className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            <Select value={category} onValueChange={setCategory}><SelectTrigger className="w-[200px]"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All types</SelectItem>{categories.map((c) => <SelectItem key={c} value={c}>{CASH_CATEGORY_LABEL[c] ?? c}</SelectItem>)}</SelectContent></Select>
          </CardContent></Card>
          <Card><CardContent className="p-0 overflow-x-auto">
            {!data ? <p className="p-6 text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">No entries.</p> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Money in</TableHead>
                  <TableHead className="text-right">Money out</TableHead><TableHead className="text-right">Running balance</TableHead><TableHead>Cleared</TableHead><TableHead>Description</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {pg.pageItems.map((r) => (
                    <TableRow key={r.txId}>
                      <TableCell className="whitespace-nowrap">{formatDateShort(r.date)}</TableCell>
                      <TableCell>{CASH_CATEGORY_LABEL[r.category] ?? r.category}</TableCell>
                      <TableCell className="text-xs text-slate-500">{r.sourceType ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700">{r.moneyIn ? fmt(r.moneyIn) : ""}</TableCell>
                      <TableCell className="text-right tabular-nums text-rose-600">{r.moneyOut ? fmt(r.moneyOut) : ""}</TableCell>
                      <TableCell className={cn("text-right tabular-nums font-medium", r.running < 0 && "text-rose-600")}>{fmt(r.running)}</TableCell>
                      <TableCell><Checkbox checked={r.cleared} disabled={!canManage} onCheckedChange={(v) => toggle(r.txId, !!v)} aria-label="Cleared" /></TableCell>
                      <TableCell className="max-w-[320px] truncate">{r.description ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {rows.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
          </CardContent></Card>
        </main>
      </div>
      <RecordCashAdjustmentDialog
        open={adjusting}
        onOpenChange={setAdjusting}
        accounts={account ? [{ accountId: account.accountId, accountName: account.name, accountType: account.accountType, isActive: account.isActive }] : []}
        reasons={ADJUST_REASONS}
        fmtMoney={fmt}
        reconcileHref={`/livestock-cash-reconciliation?accountId=${accountId}`}
        onSubmit={(i) => adjustCash({ accountId: i.accountId, date: todayIso(), kind: "Correction", amount: i.amount, reason: i.reason })}
        onDone={() => { setAdjusting(false); load() }}
      />
    </div>
  )
}
