"use client"

// Livestock Expenses -- poultry's Expenses page (app/expenses) on livestock's
// own data: header with Add Expense, This month / Total cards, search + date +
// group + category + cash account + records filters, CSV and PDF, a sortable
// table (phone cards on small screens) with Pay, Payment history, Edit,
// Receipt, Open source and Reverse.
//
// Rows come from splivestockexpense_listfull (471/494 + 595): typed-in
// expenses, bills and purchases, animals bought, stock used, stock lost, pay
// runs, loan interest, depreciation, feed collected. Stock used and
// depreciation are shown, as poultry does, but kept out of "Money spent" so
// feed is not counted twice. Only typed-in expenses are edited or reversed
// here; everything else opens the page that holds it.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  DollarSign, Download, Edit, ExternalLink, FileText as FileTextIcon, History, ImageIcon, Plus, Receipt, Search, Undo2, Wallet,
} from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { Textarea } from "@/components/ui/textarea"
import { DataPagination } from "@/components/ui/data-pagination"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { SortableHeader, sortData, toggleSort, type SortDirection } from "@/components/ui/sortable-header"
import { RepeatPreviousButton } from "@/components/repeat/repeat-previous"
import { ExpenseReceiptField } from "@/components/expense/expense-receipt-field"
import { RecordPaymentDialog, type CashAccountOption } from "@/components/balances/record-payment-dialog"
import { PaymentHistoryDialog } from "@/components/balances/payment-history-dialog"
import { SupplierSelect } from "@/components/livestock/supplier-select"
import { usePagination } from "@/hooks/use-pagination"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useIsMobile } from "@/hooks/use-mobile"
import { useAuthStore } from "@/lib/store/auth-store"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { exportTableToPdf } from "@/lib/utils/pdf-export"
import { livestockBalanceAccounts } from "@/lib/livestock/balance-accounts"
import {
  EXPENSE_CATEGORIES, createExpense, createExpenseBill, getExpenseReceipt, listCashAccounts, listExpenses, listGroups,
  reverseExpense, updateExpense,
  type CashAccount, type Expense, type ExpenseCategory, type LivestockGroup,
} from "@/lib/api/livestock"
import type { OpenDocumentRow, PartyBalanceRow } from "@/lib/api/balances"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const ALL = "all"
const NONE = "__none"
const METHODS = ["Cash", "MoMo", "Bank Transfer", "Cheque", "Card", "Other"]
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const firstOfMonth = () => todayIso().slice(0, 8) + "01"
const isMoney = (r: Expense) => r.costKind === "Spent" || r.costKind === "Bought"
const rowKey = (r: Expense) => `${r.source}-${r.id}`

/** Where a row came from, and the page that holds it. */
function origin(r: Expense): { label: string; href: string | null } {
  switch (r.source) {
    case "Paid": return { label: "Typed in", href: null }
    case "Bill": return { label: `Bill ${r.reference ?? ""}`.trim(), href: `/livestock-purchases/${r.purchaseId}` }
    case "Purchase": return { label: `Purchase ${r.reference ?? ""}`.trim(), href: `/livestock-purchases/${r.purchaseId}` }
    case "Batch": return { label: "Animal purchase", href: "/livestock-batches" }
    case "Animal": return { label: "Tagged animal", href: `/livestock-animals/${r.sourceId}` }
    case "StockUsed":
      if (r.reference === "ProductionRecord") return { label: "Daily record", href: `/livestock-production-records/${r.sourceId}` }
      if (r.reference === "TreatmentDay") return { label: "Treatment", href: "/livestock-treatments" }
      return { label: "Health record", href: "/livestock-health" }
    case "StockLost": return { label: "Stock lost", href: "/livestock-losses" }
    case "PayRun": return { label: "Payroll", href: "/livestock-payroll" }
    case "LoanInterest": return { label: "Loan", href: "/livestock-loans" }
    case "Depreciation": return { label: "Asset", href: "/livestock-assets" }
    case "ForageCollection": return { label: "Feed collected", href: "/livestock-items?tab=collected" }
    default: return { label: String(r.source), href: null }
  }
}

type View = {
  r: Expense
  key: string
  date: string
  description: string
  category: string
  payee: string
  amount: number
  paid: number
  balance: number
  status: string
  method: string
}

function statusOf(r: Expense): string {
  if (r.reversedAt) return "Reversed"
  if (r.costKind === "Used") return "Stock used"
  if (r.costKind === "NonCash") return "No money moved"
  if (r.payStatus === "Unpaid") return "Unpaid"
  if (r.payStatus === "PartPaid") return "Partial"
  if (r.payStatus === "NotRecorded") return "Not recorded"
  return "Paid"
}

const STATUS_CLS: Record<string, string> = {
  Paid: "bg-emerald-100 text-emerald-700", Partial: "bg-amber-100 text-amber-700", Unpaid: "bg-rose-100 text-rose-700",
  Reversed: "bg-slate-100 text-slate-500 line-through", "Stock used": "bg-stone-100 text-stone-600",
  "No money moved": "bg-stone-100 text-stone-600", "Not recorded": "bg-slate-100 text-slate-600",
}

export default function LivestockExpensesPage() {
  const fmt = useFmt()
  const logout = useLogout()
  const isMobile = useIsMobile()
  const { toast } = useToast()
  const { can } = usePermissions()
  const farmName = useAuthStore((s) => s.activeFarmName) ?? ""

  const [rows, setRows] = useState<Expense[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [from, setFrom] = useState(firstOfMonth())
  const [to, setTo] = useState(todayIso())
  const [search, setSearch] = useState("")
  const [group, setGroup] = useState(ALL)
  const [category, setCategory] = useState(ALL)
  const [account, setAccount] = useState(ALL)
  const [records, setRecords] = useState<"all" | "active" | "reversed">("active")
  const [show, setShow] = useState<"all" | "money" | "used">("all")
  const [sortKey, setSortKey] = useState<string | null>("date")
  const [sortDir, setSortDir] = useState<SortDirection>("desc")
  const [monthTotal, setMonthTotal] = useState(0)

  const [groups, setGroups] = useState<LivestockGroup[]>([])
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [payAccounts, setPayAccounts] = useState<CashAccountOption[]>([])
  const [editing, setEditing] = useState<Expense | "new" | null>(null)
  const [reversing, setReversing] = useState<Expense | null>(null)
  const [paying, setPaying] = useState<Expense | null>(null)
  const [history, setHistory] = useState<Expense | null>(null)
  const [receipt, setReceipt] = useState<string | null>(null)

  const canCreate = can("livestock.expenses.create")
  const canEdit = can("livestock.expenses.edit") || canCreate
  const canReverse = can("livestock.expenses.reverse") || can("livestock.expenses.delete") || canCreate
  const canPay = can("livestock.supplier-payments.create")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setRows(await listExpenses({ from: from || undefined, to: to || undefined }))
      // "This month" is always this calendar month, whatever the filter.
      const month = await listExpenses({ from: firstOfMonth(), to: todayIso() })
      setMonthTotal(month.filter((r) => !r.reversedAt && isMoney(r)).reduce((t, r) => t + r.amount, 0))
    } catch (e: any) {
      toast({ title: "Could not load expenses", description: e?.message ?? String(e), variant: "destructive" })
      setRows([])
    } finally { setLoading(false) }
  }, [from, to, toast])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    listGroups().then(setGroups).catch(() => setGroups([]))
    listCashAccounts().then(setAccounts).catch(() => setAccounts([]))
    livestockBalanceAccounts().then(setPayAccounts).catch(() => setPayAccounts([]))
  }, [])

  const all = rows ?? []
  const categories = useMemo(() => [...new Set(all.map((r) => r.category))].sort(), [all])
  const views = useMemo<View[]>(() => all.map((r) => ({
    r, key: rowKey(r), date: r.date, description: r.description ?? r.category, category: r.category,
    payee: r.payee ?? r.paidTo ?? "", amount: r.amount,
    paid: r.payStatus === "Paid" ? r.amount : Number(r.paid ?? 0),
    balance: r.reversedAt ? 0 : Number(r.owed ?? 0),
    status: statusOf(r), method: r.paymentMethod ?? r.accountName ?? "",
  })), [all])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return views.filter((v) =>
      (records === "all" || (records === "reversed") === !!v.r.reversedAt) &&
      (show === "all" || (show === "money") === isMoney(v.r)) &&
      (group === ALL || String(v.r.groupId ?? "") === group) &&
      (category === ALL || v.category === category) &&
      (account === ALL || String(v.r.accountId ?? "") === account || v.r.accountName === accounts.find((a) => String(a.accountId) === account)?.name) &&
      (!q || [v.description, v.category, v.payee, v.r.reference ?? "", v.r.groupName ?? ""].some((x) => x.toLowerCase().includes(q))))
  }, [views, search, records, show, group, category, account, accounts])
  const sorted = useMemo(() => sortData(filtered, sortKey, sortDir, (x, k) => (x as unknown as Record<string, unknown>)[k]), [filtered, sortKey, sortDir])
  const pg = usePagination(sorted, 10)
  const onSort = (k: string) => { const n = toggleSort(k, sortKey, sortDir); setSortKey(n.key); setSortDir(n.direction) }

  const live = filtered.filter((v) => !v.r.reversedAt)
  const totalMoney = live.filter((v) => isMoney(v.r)).reduce((t, v) => t + v.amount, 0)
  const totalOwed = live.reduce((t, v) => t + v.balance, 0)
  const totalUsed = live.filter((v) => !isMoney(v.r)).reduce((t, v) => t + v.amount, 0)
  const lastTyped = useMemo(() => [...all].filter((r) => r.source === "Paid" && !r.reversedAt).sort((a, b) => b.id - a.id)[0] ?? null, [all])

  const exportCsv = () => {
    const head = ["Date", "Description", "Category", "Supplier / paid to", "From", "Total", "Paid", "Balance", "Status", "Method"]
    const lines = filtered.map((v) => [v.date, v.description, v.category, v.payee, origin(v.r).label, v.amount, v.paid, v.balance, v.status, v.method])
    const csv = [head, ...lines].map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n")
    const a = document.createElement("a")
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
    a.download = `livestock-expenses-${from || "all"}-${to || "all"}.csv`
    a.click()
  }
  const exportPdf = async () => {
    if (filtered.length === 0) { toast({ title: "Nothing to export", variant: "destructive" }); return }
    try {
      await exportTableToPdf({
        title: "Livestock Expenses", filename: "livestock-expenses", farmName, orientation: "landscape",
        fromDate: from || undefined, toDate: to || undefined,
        columns: [{ header: "Date" }, { header: "Description" }, { header: "Category" }, { header: "Supplier / paid to" },
          { header: "Total", align: "right" }, { header: "Paid", align: "right" }, { header: "Balance", align: "right" }, { header: "Status" }],
        rows: filtered.map((v) => [formatDateShort(v.date), v.description, v.category, v.payee, fmt(v.amount), fmt(v.paid), fmt(v.balance), v.status]),
        totalsRow: ["", "", "", "TOTALS", fmt(live.reduce((t, v) => t + v.amount, 0)), fmt(live.reduce((t, v) => t + v.paid, 0)), fmt(totalOwed), ""],
        summaryLines: [`Money spent: ${fmt(totalMoney)}  |  Still owed: ${fmt(totalOwed)}  |  Stock used & depreciation: ${fmt(totalUsed)}`],
        headFillColor: [180, 83, 9],
      })
    } catch { toast({ title: "PDF export failed", variant: "destructive" }) }
  }

  const openReceipt = async (r: Expense) => {
    try { const x = await getExpenseReceipt(r.id); setReceipt(x.receiptImage) } catch (e: any) {
      toast({ title: "Could not open the receipt", description: e?.message ?? String(e), variant: "destructive" })
    }
  }

  const billParty = (r: Expense): PartyBalanceRow => ({
    partyId: r.supplierId ?? 0, partyName: r.payee ?? "", paymentTermsDays: 0, totalBalance: r.owed ?? 0,
    openDocumentCount: 1, overdueAmount: 0, totalInvoiced: r.amount, totalPaid: r.paid ?? 0,
  })
  const billDoc = (r: Expense): OpenDocumentRow => ({
    documentType: "Purchase", documentId: r.purchaseId!, reference: r.reference, documentDate: r.date,
    label: r.reference ?? `Purchase #${r.purchaseId}`, totalAmount: r.amount, amountPaid: r.paid ?? 0, balance: r.owed ?? 0,
    dueDate: null, ageDays: 0, status: (r.paid ?? 0) > 0 ? "Partial" : "Unpaid", isOverdue: false,
  })

  const actions = (v: View, labelled: boolean) => {
    const r = v.r
    const o = origin(r)
    const btn = (key: string, icon: React.ReactNode, label: string, onClick: () => void, cls = "") => labelled
      ? <Button key={key} variant="outline" size="sm" className={cn("h-10 w-full", cls)} onClick={onClick}>{icon}<span className="ml-2">{label}</span></Button>
      : <Button key={key} variant="ghost" size="sm" className={cls} onClick={onClick} title={label} aria-label={label}>{icon}</Button>
    const out: React.ReactNode[] = []
    if (r.purchaseId && !r.reversedAt && v.balance > 0 && r.supplierId && canPay)
      out.push(btn("pay", <Wallet className="h-4 w-4" />, "Record payment", () => setPaying(r), "text-emerald-700 hover:bg-emerald-50"))
    if (r.purchaseId && r.supplierId) out.push(btn("hist", <History className="h-4 w-4" />, "Payment history", () => setHistory(r)))
    if (r.source === "Paid" && !r.reversedAt && canEdit) out.push(btn("edit", <Edit className="h-4 w-4" />, "Edit", () => setEditing(r)))
    if (r.source === "Paid" && r.hasReceipt) out.push(btn("rcpt", <ImageIcon className="h-4 w-4" />, "Receipt", () => openReceipt(r)))
    if (o.href) out.push(labelled
      ? <Button key="open" asChild variant="outline" size="sm" className="h-10 w-full"><Link href={o.href}><ExternalLink className="h-4 w-4 mr-2" />{o.label}</Link></Button>
      : <Button key="open" asChild variant="ghost" size="sm" title={`Open ${o.label}`}><Link href={o.href}><ExternalLink className="h-4 w-4" /></Link></Button>)
    const impact: [string, number | null | undefined] | null =
      r.source === "Paid" ? ["expense", r.id]
      : r.source === "Bill" || r.source === "Purchase" ? ["purchase", r.purchaseId]
      : r.source === "StockUsed" && r.reference === "ProductionRecord" ? ["production-record", r.sourceId]
      : r.source === "StockUsed" && r.reference === "TreatmentDay" ? ["treatment-day", r.sourceId]
      : null
    if (impact && impact[1] != null) out.push(<ViewImpactButton key="impact" type={impact[0]} id={impact[1]} label={labelled} className={labelled ? "h-10 w-full border" : undefined} />)
    if (r.source === "Paid" && !r.reversedAt && canReverse)
      out.push(btn("rev", <Undo2 className="h-4 w-4" />, "Reverse", () => setReversing(r), "text-red-600 hover:bg-red-50"))
    return out
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 sm:p-6 pb-16 lg:pb-4 min-w-0 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-100">
                <Receipt className="h-5 w-5 text-amber-700" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-xl font-bold text-slate-900 sm:text-2xl">Expenses</h1>
                <p className="text-sm text-slate-600">Every cost of the farm: what was paid, what is still owed, and stock used</p>
              </div>
            </div>
            {canCreate && (
              <Button className="h-11 w-full gap-2 sm:h-10 sm:w-auto bg-amber-700 hover:bg-amber-800" onClick={() => setEditing("new")}>
                <Plus className="h-4 w-4" /> Add Expense
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card><CardContent className="p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">This month</p>
              <p className="mt-1 text-lg sm:text-xl font-bold text-slate-900">{fmt(monthTotal)}</p>
              <p className="text-xs text-slate-500">Money spent since the 1st</p>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Total (filtered)</p>
              <p className="mt-1 text-lg sm:text-xl font-bold text-amber-800">{fmt(totalMoney)}</p>
              <p className="text-xs text-slate-500">{live.length} record(s)</p>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Still owed</p>
              <p className={cn("mt-1 text-lg sm:text-xl font-bold", totalOwed > 0 ? "text-rose-600" : "text-slate-900")}>{fmt(totalOwed)}</p>
              <p className="text-xs text-slate-500">On bills and purchases</p>
            </CardContent></Card>
            <Card><CardContent className="p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Stock used & depreciation</p>
              <p className="mt-1 text-lg sm:text-xl font-bold text-slate-600">{fmt(totalUsed)}</p>
              <p className="text-xs text-slate-500">Already bought — not a new payment</p>
            </CardContent></Card>
          </div>

          <Card>
            <CardContent className="p-3 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input placeholder="Search expenses..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" />
                </div>
                <Input type="date" className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
                <Input type="date" className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
                <Select value={group} onValueChange={setGroup}>
                  <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={ALL}>All groups</SelectItem>{groups.map((g) => <SelectItem key={g.groupId} value={String(g.groupId)}>{g.name}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={ALL}>All categories</SelectItem>{categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={account} onValueChange={setAccount}>
                  <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={ALL}>All cash accounts</SelectItem>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={show} onValueChange={(v) => setShow(v as typeof show)}>
                  <SelectTrigger className="w-[190px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Everything</SelectItem>
                    <SelectItem value="money">Money spent & owed</SelectItem>
                    <SelectItem value="used">Stock used & depreciation</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={records} onValueChange={(v) => setRecords(v as typeof records)}>
                  <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All records</SelectItem>
                    <SelectItem value="active">Active only</SelectItem>
                    <SelectItem value="reversed">Reversed only</SelectItem>
                  </SelectContent>
                </Select>
                <Button variant="outline" onClick={exportPdf}><FileTextIcon className="h-4 w-4 mr-2" />PDF</Button>
                <Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4 mr-2" />CSV</Button>
                <Button variant="ghost" onClick={() => { setSearch(""); setFrom(firstOfMonth()); setTo(todayIso()); setGroup(ALL); setCategory(ALL); setAccount(ALL); setShow("all"); setRecords("active") }}>Reset</Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><DollarSign className="h-4 w-4 text-amber-700" /> Expense Records</CardTitle></CardHeader>
            <CardContent className="p-0">
              {loading && !rows ? (
                <p className="p-6 text-sm text-slate-500">Loading…</p>
              ) : filtered.length === 0 ? (
                <p className="p-6 text-center text-sm text-slate-500">No expenses match these filters.</p>
              ) : isMobile ? (
                <div className="divide-y">
                  {pg.pageItems.map((v, i) => (
                    <div key={v.key} className={cn("p-3 space-y-2", i % 2 && "bg-slate-50/60", v.r.reversedAt && "opacity-60")}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 truncate">{v.description}</p>
                          <p className="text-xs text-slate-500">{formatDateShort(v.date)} · {v.category}{v.payee ? ` · ${v.payee}` : ""}</p>
                        </div>
                        <p className="font-semibold tabular-nums">{fmt(v.amount)}</p>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className={cn("rounded-full px-2 py-0.5 font-medium", STATUS_CLS[v.status])}>{v.status}</span>
                        {v.balance > 0 && <span className="text-rose-700">Owed {fmt(v.balance)}</span>}
                      </div>
                      <div className="grid grid-cols-2 gap-2">{actions(v, true)}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <SortableHeader label="Date" sortKey="date" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                        <SortableHeader label="Description" sortKey="description" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                        <SortableHeader label="Category" sortKey="category" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                        <SortableHeader label="Supplier / Paid to" sortKey="payee" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                        <SortableHeader label="Total" sortKey="amount" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                        <SortableHeader label="Paid" sortKey="paid" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                        <SortableHeader label="Balance" sortKey="balance" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} className="text-right" />
                        <SortableHeader label="Status" sortKey="status" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                        <SortableHeader label="Method" sortKey="method" currentSort={sortKey} currentDirection={sortDir} onSort={onSort} />
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pg.pageItems.map((v) => (
                        <TableRow key={v.key} className={v.r.reversedAt ? "opacity-60" : undefined}>
                          <TableCell className="whitespace-nowrap">{formatDateShort(v.date)}</TableCell>
                          <TableCell className="max-w-[260px]">
                            <span className={cn(v.r.reversedAt && "line-through")}>{v.description}</span>
                            <div className="text-[11px] text-slate-500">
                              {origin(v.r).label}{v.r.groupName ? ` · ${v.r.groupName}` : ""}
                              {v.r.costKind === "Used" && " · stock already bought"}
                            </div>
                          </TableCell>
                          <TableCell>{v.category}</TableCell>
                          <TableCell>{v.payee || "—"}</TableCell>
                          <TableCell className={cn("text-right tabular-nums", !isMoney(v.r) && "text-slate-500")}>{fmt(v.amount)}</TableCell>
                          <TableCell className="text-right tabular-nums">{isMoney(v.r) ? fmt(v.paid) : "—"}</TableCell>
                          <TableCell className={cn("text-right tabular-nums", v.balance > 0 && "text-rose-600 font-medium")}>{isMoney(v.r) ? fmt(v.balance) : "—"}</TableCell>
                          <TableCell><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", STATUS_CLS[v.status])}>{v.status}</span></TableCell>
                          <TableCell className="text-sm">{v.method || "—"}</TableCell>
                          <TableCell className="text-right whitespace-nowrap">{actions(v, false)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {filtered.length > 0 && <DataPagination {...pg.paginationProps} variant="records" />}
            </CardContent>
          </Card>
        </main>
      </div>

      {editing && (
        <ExpenseDialog
          expense={editing === "new" ? null : editing}
          repeatFrom={editing === "new" ? lastTyped : null}
          groups={groups}
          accounts={accounts}
          onClose={() => setEditing(null)}
          onDone={() => { setEditing(null); load() }}
        />
      )}

      <PromptDialog
        open={!!reversing}
        onOpenChange={(o) => !o && setReversing(null)}
        title="Reverse this expense?"
        description="It stays in the list marked Reversed, and the money goes back into the account it was paid from."
        label="Why"
        confirmLabel="Reverse"
        confirmVariant="destructive"
        onSubmit={async (reason) => { await reverseExpense(reversing!.id, reason); setReversing(null); load() }}
      />

      <RecordPaymentDialog
        open={!!paying}
        onOpenChange={(o) => { if (!o) setPaying(null) }}
        module="livestock"
        side="supplier"
        party={paying ? billParty(paying) : null}
        singleDocument={paying ? billDoc(paying) : null}
        cashAccounts={payAccounts}
        sourceType="PurchaseEntry"
        onPosted={() => { setPaying(null); load() }}
      />

      <PaymentHistoryDialog
        open={!!history}
        onOpenChange={(o) => { if (!o) setHistory(null) }}
        module="livestock"
        side="supplier"
        partyName={history?.payee ?? null}
        documentType="Purchase"
        documentId={history?.purchaseId ?? null}
        canReverse={can("livestock.supplier-payments.reverse")}
        onReversed={() => { load() }}
      />

      <Dialog open={!!receipt} onOpenChange={(o) => { if (!o) setReceipt(null) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><FormDialogTitle icon={ImageIcon} color="amber">Receipt</FormDialogTitle></DialogHeader>
          {receipt && <img src={receipt} alt="Receipt" className="max-h-[70vh] w-full rounded-md border object-contain" />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
}

/** Add / Edit an expense -- poultry's sectioned form. */
function ExpenseDialog({ expense, repeatFrom, groups, accounts, onClose, onDone }: {
  expense: Expense | null
  repeatFrom: Expense | null
  groups: LivestockGroup[]
  accounts: CashAccount[]
  onClose: () => void
  onDone: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const editing = !!expense
  const [date, setDate] = useState(expense?.date?.slice(0, 10) ?? todayIso())
  const [category, setCategory] = useState<ExpenseCategory>((expense?.category as ExpenseCategory) ?? "Labour")
  const [description, setDescription] = useState(expense?.description ?? "")
  const [amount, setAmount] = useState(expense ? String(expense.amount) : "")
  const [groupId, setGroupId] = useState<number | null>(expense?.groupId ?? null)
  const [status, setStatus] = useState<"Paid" | "Partially" | "Unpaid">("Paid")
  const [amountPaid, setAmountPaid] = useState("")
  const [dueDate, setDueDate] = useState("")
  const [method, setMethod] = useState(expense?.paymentMethod ?? "Cash")
  const [accountId, setAccountId] = useState<number | null>(expense?.accountId ?? accounts.find((a) => a.isDefault)?.accountId ?? accounts[0]?.accountId ?? null)
  const [supplierId, setSupplierId] = useState<number | null>(expense?.supplierId ?? null)
  const [paidTo, setPaidTo] = useState(expense?.paidTo ?? "")
  const [file, setFile] = useState<File | null>(null)
  const [removeReceipt, setRemoveReceipt] = useState(false)
  const [saving, setSaving] = useState(false)

  const amt = Number(amount) || 0
  const paidNow = status === "Paid" ? amt : status === "Unpaid" ? 0 : Number(amountPaid) || 0
  const acct = accounts.find((a) => a.accountId === accountId)
  const short = !!acct && !acct.allowNegative && paidNow > acct.balance + (editing && expense?.accountId === accountId ? expense!.amount : 0)
  const needsSupplier = status !== "Paid" && !supplierId
  const canSave = amt > 0 && !!date && (paidNow === 0 || !!accountId) && !short && !needsSupplier
    && (category !== "Other" || description.trim().length > 0) && (status !== "Partially" || (paidNow > 0 && paidNow < amt))

  const repeat = () => {
    if (!repeatFrom) return
    setCategory(repeatFrom.category as ExpenseCategory)
    setDescription(repeatFrom.description ?? "")
    setAmount(String(repeatFrom.amount))
    setGroupId(repeatFrom.groupId ?? null)
    if (repeatFrom.accountId) setAccountId(repeatFrom.accountId)
    if (repeatFrom.paymentMethod) setMethod(repeatFrom.paymentMethod)
    setSupplierId(repeatFrom.supplierId ?? null)
    setPaidTo(repeatFrom.paidTo ?? "")
  }

  const save = async () => {
    setSaving(true)
    try {
      const receiptImage = file ? await readFile(file) : removeReceipt ? "" : undefined
      if (editing) {
        await updateExpense(expense!.id, { date, category, description: description.trim() || null, amount: amt, groupId,
          accountId: accountId!, paidTo: paidTo.trim() || null, reference: expense!.reference, paymentMethod: method, supplierId, receiptImage })
        toast({ title: "Expense updated" })
      } else if (status === "Paid") {
        await createExpense({ date, category, description: description.trim() || null, amount: amt, groupId,
          accountId: accountId!, paidTo: paidTo.trim() || null, reference: null, paymentMethod: method, supplierId, receiptImage: receiptImage || null })
        toast({ title: "Expense recorded" })
      } else {
        await createExpenseBill({ date, category, description: description.trim() || null, amount: amt, groupId,
          supplierId: supplierId!, amountPaid: paidNow, accountId: paidNow > 0 ? accountId : null, dueDate: dueDate || null, notes: null })
        toast({ title: "Expense recorded", description: `${fmt(amt - paidNow)} is owed to the supplier (Supplier Balances).` })
      }
      onDone()
    } catch (e: any) {
      toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Receipt} color="amber">{editing ? "Edit Expense" : "Add Expense"}</FormDialogTitle>
          <DialogDescription>
            {editing
              ? "Changing the amount, account or date moves the money with it: the old payment is undone and the new one recorded."
              : "Running costs: labour, vet, transport, fuel, repairs. Buying feed, medicine or animals is a purchase (Inventory & Supply Purchases, Animal purchases)."}
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          {!editing && (
            <div className="flex justify-end">
              <RepeatPreviousButton available={!!repeatFrom} label={repeatFrom ? `${repeatFrom.category} · ${formatDateShort(repeatFrom.date)}` : null} onClick={repeat} />
            </div>
          )}
          <FormSection title="Expense" color="amber" tinted columns={2}>
            <FormField label="Date *"><Input type="date" className="bg-white" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
            <FormField label="Category *">
              <Select value={category} onValueChange={(v) => setCategory(v as ExpenseCategory)}>
                <SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
                <SelectContent>{EXPENSE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <FormField label="Amount *"><Input type="number" min={0} step="0.01" className="bg-white" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
            <FormField label="For a group">
              <Select value={groupId ? String(groupId) : NONE} onValueChange={(v) => setGroupId(v === NONE ? null : Number(v))}>
                <SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>The whole farm</SelectItem>{groups.map((g) => <SelectItem key={g.groupId} value={String(g.groupId)}>{g.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <div className="sm:col-span-2">
              <FormField label={`Description${category === "Other" ? " *" : ""}`}>
                <Textarea rows={2} className="bg-white" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What it was for" />
              </FormField>
            </div>
          </FormSection>

          <FormSection title="Payment" color="emerald" tinted columns={2}>
            {!editing && (
              <FormField label="Payment status">
                <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
                  <SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Paid">Paid</SelectItem>
                    <SelectItem value="Partially">Partially paid</SelectItem>
                    <SelectItem value="Unpaid">Unpaid (owed)</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
            )}
            {status === "Partially" && (
              <FormField label="Amount paid now *"><Input type="number" min={0} step="0.01" className="bg-white" value={amountPaid} onChange={(e) => setAmountPaid(e.target.value)} /></FormField>
            )}
            <FormField label={status === "Paid" ? "Supplier" : "Supplier *"}>
              <SupplierSelect value={supplierId} onChange={setSupplierId} allowNone={status === "Paid"} />
              {needsSupplier && <p className="mt-1 text-xs text-rose-700">Choose who will be owed {fmt(amt - paidNow)}.</p>}
            </FormField>
            {status === "Paid" && !supplierId && (
              <FormField label="Paid to"><Input className="bg-white" value={paidTo} onChange={(e) => setPaidTo(e.target.value)} placeholder="Name (optional)" /></FormField>
            )}
            {status !== "Paid" && (
              <FormField label="To be paid by"><Input type="date" className="bg-white" min={date} value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></FormField>
            )}
            {paidNow > 0 && (
              <>
                <FormField label="Payment method">
                  <Select value={method} onValueChange={setMethod}>
                    <SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
                    <SelectContent>{METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
                <FormField label="Paid from (cash account) *">
                  <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
                    <SelectTrigger className="bg-white"><SelectValue placeholder={accounts.length ? "Choose" : "Add a cash account first"} /></SelectTrigger>
                    <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {fmt(a.balance)}</SelectItem>)}</SelectContent>
                  </Select>
                  {short && <p className="mt-1 text-xs text-rose-700">{acct!.name} holds only {fmt(acct!.balance)}.</p>}
                </FormField>
              </>
            )}
          </FormSection>

          {status === "Paid" && (
            <FormSection title="Receipt" color="slate" tinted columns={1}>
              <ExpenseReceiptField
                existingPath={null}
                pendingFile={file}
                onPendingFileChange={(f) => { setFile(f); if (f) setRemoveReceipt(false) }}
                onRemoveExisting={expense?.hasReceipt ? () => setRemoveReceipt(true) : undefined}
              />
              {editing && expense?.hasReceipt && !file && (
                <p className="text-xs text-slate-500">{removeReceipt ? "The saved receipt will be removed." : "A receipt is saved. Choose a new photo to replace it."}</p>
              )}
            </FormSection>
          )}
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button className="px-6 bg-amber-700 text-white hover:bg-amber-800" disabled={saving || !canSave} onClick={save}>
            {saving ? "Saving…" : editing ? "Save changes" : `Record expense · ${fmt(amt)}`}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
