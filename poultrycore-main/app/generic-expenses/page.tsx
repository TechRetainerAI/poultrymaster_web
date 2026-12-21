"use client"

// Generic Expenses (Purchasing → Expenses). Report 40.
//
// The Poultry Expenses page (app/expenses/page.tsx), the same words, layout and
// actions, on Generic's own logic:
//   * an expense is saved as a Draft and moves money only when it is Approved
//     (Approve / Reject stay, with the Approval column and filter);
//   * the payment status (Paid / Partially paid / Unpaid) and due date work as
//     on Poultry (migration 448): the part paid now leaves the chosen cash
//     account, the part still owed goes on the supplier and shows on Supplier
//     Balances, where it is paid;
//   * Drafts are edited and deleted. An APPROVED expense is final (504): no
//     Edit or Delete -- it is Reversed (reason, refund or supplier credit) and a
//     corrected one is entered. A paid expense with a supplier makes an
//     ExpenseEntry Supplier Payment on approval.
// Poultry-only parts are left out: flock / batch, feed rule, cost breakdown.
// The Add / Edit form is shared with the full page /generic-expenses/new
// (components/generic/expenses/generic-expense-form); the eye opens the
// expense's own page /generic-expenses/[id]. 689: any number of receipts.

export const dynamic = "force-dynamic"

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { SortableHeader, type SortDirection, toggleSort, sortData } from "@/components/ui/sortable-header"
import { DataPagination } from "@/components/ui/data-pagination"
import { PERIOD_GROUPS, periodToRange, rangeToPeriod } from "@/lib/date-ranges"
import { DateTimeCell } from "@/components/ui/date-time-cell"
import {
  MOBILE_FILTER_SHEET_CONTENT_CLASS, MOBILE_FILTER_SELECT_CONTENT_CLASS, MOBILE_FILTERS_TOOLBAR_ROW_CLASS,
  MOBILE_FILTERS_TRIGGER_BUTTON_CLASS, MobileFilterSheetBody, MobileFilterSheetFooter, MobileFilterSheetHeader,
} from "@/components/dashboard/mobile-filters"
import { RecordPaymentDialog, type CashAccountOption } from "@/components/balances/record-payment-dialog"
import { PaymentHistoryDialog } from "@/components/balances/payment-history-dialog"
import type { OpenDocumentRow } from "@/lib/api/balances"
import {
  Banknote, Calendar, Check, ChevronDown, ChevronUp, DollarSign, Download, Eye, FileText as FileTextIcon, Filter,
  Briefcase, History, Link2, Loader2, Package, Pencil, Plus, RotateCcw, Search, Trash2, Truck, Undo2, X,
} from "lucide-react"
import { AddInventoryCostDialog, type SourceExpense } from "@/components/generic/inventory-costs/add-inventory-cost-dialog"
import { useInventoryCostAccess } from "@/components/generic/inventory-costs/additional-costs-panel"
import { ExpenseStockLinkDialog } from "@/components/generic/inventory-costs/expense-stock-link-dialog"
import { ChangeProjectDialog, type ChangeProjectTarget } from "@/components/generic/projects/change-project-dialog"
import { ReversePurchaseDialog } from "@/components/purchases/reverse-purchase-dialog"
import { getSelectedCurrency } from "@/lib/utils/currency"
import { useAuthStore } from "@/lib/store/auth-store"
import { expenseSourceLabel, isRecognitionAdjustmentRow, listRecognitionAdjustments, policyShortLabel, type RecognitionAdjustment } from "@/lib/api/generic-costing"
import { RecognitionAdjustmentDialog } from "@/components/generic/cost-recognition"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useIsMobile } from "@/hooks/use-mobile"
import { usePagination } from "@/hooks/use-pagination"
import { usePermissions } from "@/hooks/use-permissions"
import { formatCurrency } from "@/lib/utils/currency"
import { formatDateShort, cn } from "@/lib/utils"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { exportTableToPdf } from "@/lib/utils/pdf-export"
import { RepeatPreviousButton } from "@/components/repeat/repeat-previous"
import { latestEntry } from "@/lib/repeat/repeat-previous"
import { genericExpensePolicy } from "@/lib/repeat/policies"
import { GenericExpenseForm } from "@/components/generic/expenses/generic-expense-form"
import { ExpenseReceiptsButton } from "@/components/expense/expense-receipts-field"
import { getUserContext } from "@/lib/api/config"
import { Maximize2 } from "lucide-react"
import {
  approveExpense, rejectExpense, getExpenses, deleteExpense,
  getCashAccounts, getExpenseCategories, getSuppliers,
  type GenericExpense, type GenericCashAccount, type GenericExpenseCategory, type GenericSupplier,
} from "@/lib/api/generic"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { companyToday } from "@/lib/regional/business-time"
import { ProjectFilter } from "@/components/generic/projects/project-filter"
import { useProjectLabels } from "@/hooks/use-project-labels"
import { ProjectCell, ProjectHead, ProjectLabels, PROJECT_COLUMN_TITLE } from "@/components/generic/projects/project-column"
import { ALL_PROJECTS, type ProjectFilterValue } from "@/lib/generic/project-math"

import { companyCurrency } from "@/lib/currency"

// Generic's methods. "Credit" is not offered: an expense with nothing paid is
// "Unpaid" (stored as Credit, owed to the supplier).
const PAY_METHODS: Array<{ value: string; label: string }> = [
  { value: "Cash", label: "Cash" },
  { value: "MoMo", label: "Mobile Money" },
  { value: "Bank", label: "Bank" },
  { value: "Card", label: "Card" },
]
const methodLabel = (m?: string | null) =>
  m === "Credit" ? "Credit" : PAY_METHODS.find((x) => x.value === m)?.label ?? (m || "N/A")

const APPROVAL_FILTERS = ["all", "Draft", "Approved", "Rejected"] as const
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

type Row = GenericExpense & { amountPaidN: number; balance: number }

const today = () => companyToday()

function approvalBadge(s: string) {
  switch (s) {
    case "Approved": return "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
    case "Rejected": return "bg-rose-100 text-rose-800 hover:bg-rose-100"
    case "Submitted": return "bg-sky-100 text-sky-800 hover:bg-sky-100"
    default: return "bg-slate-100 text-slate-800 hover:bg-slate-100"
  }
}

function GenericExpensesPageInner() {
  const router = useRouter()
  const sp = useSearchParams()
  const focusExpenseId = sp.get("expenseId")
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const modules = useGenericModules()
  const logout = useLogout()
  const { toast } = useToast()
  const isMobile = useIsMobile()
  const { can } = usePermissions()
  const canCreate = can("generic.expenses.create" as any)
  const canEdit = can("generic.expenses.edit" as any)
  const canDelete = can("generic.expenses.delete" as any)
  const canApprove = can("generic.expenses.approve" as any)
  const canReverse = can("generic.expenses.reverse" as any)
  const canExport = can("generic.expenses.export" as any)
  const canPay = can("generic.supplier-payments.create")

  const [rows, setRows] = useState<GenericExpense[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [categories, setCategories] = useState<GenericExpenseCategory[]>([])
  const [suppliers, setSuppliers] = useState<GenericSupplier[]>([])
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])

  // filters (committed + mobile drafts, as on Poultry)
  const [searchQuery, setSearchQuery] = useState("")
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")
  const [selectedMonth, setSelectedMonth] = useState("all")
  const [selectedCategory, setSelectedCategory] = useState("all")
  const [cashAccountFilter, setCashAccountFilter] = useState("all")
  const [approvalFilter, setApprovalFilter] = useState<string>(sp.get("status") || "all")
  // 565: cost recognition adjustments linked to their original purchase expense
  const [recAdjs, setRecAdjs] = useState<RecognitionAdjustment[]>([])
  const [entryFilter, setEntryFilter] = useState<string>("all")
  const [expandedAdj, setExpandedAdj] = useState<Set<number>>(new Set())
  const [openAdjId, setOpenAdjId] = useState<number | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [draftFromDate, setDraftFromDate] = useState("")
  const [draftToDate, setDraftToDate] = useState("")
  const [draftMonth, setDraftMonth] = useState("all")
  const [draftCategory, setDraftCategory] = useState("all")
  const [draftApproval, setDraftApproval] = useState("all")
  const [showAllColumnsMobile, setShowAllColumnsMobile] = useState(false)
  const [sortKey, setSortKey] = useState<string | null>("expenseDate")
  const [sortDir, setSortDir] = useState<SortDirection>("desc")

  // dialogs
  // Add / Edit / Repost popup (the same form as the full page /generic-expenses/new).
  const [formFor, setFormFor] = useState<{ mode: "create" | "edit" | "repost"; source?: Row; repeat?: "describe" | "withAmount" } | null>(null)
  const [formKey, setFormKey] = useState(0)
  // 483: Projects & Contracts (row actions).
  const { enabled: projectsEnabled } = useProjectsEnabled()
  const [pendingDelete, setPendingDelete] = useState<Row | null>(null)
  const [reverseFor, setReverseFor] = useState<Row | null>(null)
  // 717: an inventory cost from here — a new invoice, or an expense already
  // recorded that was really a cost of getting stock ready (moved into stock).
  const costAccess = useInventoryCostAccess()
  const [invCostOpen, setInvCostOpen] = useState(false)
  const [invCostFrom, setInvCostFrom] = useState<SourceExpense | null>(null)
  const [stockLinkFor, setStockLinkFor] = useState<{ expenseId: number; amount: number; description?: string | null } | null>(null)
  const [rejectFor, setRejectFor] = useState<Row | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [payFor, setPayFor] = useState<Row | null>(null)
  const [historyFor, setHistoryFor] = useState<Row | null>(null)
  // Change the project of an approved expense without reversing it.
  const [projectFor, setProjectFor] = useState<ChangeProjectTarget | null>(null)

  const loadExpenses = async () => {
    setLoading(true)
    setError(null)
    try { setRows(await getExpenses(null)) }
    catch (e: any) { setError(e?.message ?? String(e)) }
    finally { setLoading(false) }
  }

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    loadExpenses()
    Promise.all([getExpenseCategories(), getSuppliers(), getCashAccounts()])
      .then(([cs, ss, as]) => { setCategories(cs); setSuppliers(ss); setCashAccounts(as) })
      .catch(() => { /* the form says what is missing */ })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, router])

  const activeCategories = categories.filter((c: any) => c.isActive !== false)
  const activeAccounts = cashAccounts.filter((a) => a.isActive)
  const activeSuppliers = suppliers.filter((s: any) => s.isActive !== false)

  const expenses: Row[] = useMemo(() => rows.map((e) => {
    const paid = e.paymentStatus === "NonCash" ? Number(e.amount) : Number(e.amountPaid ?? e.amount)
    return { ...e, amountPaidN: paid, balance: Math.max(Number(e.amount) - paid, 0) }
  }), [rows])

  const isOverdue = (e: Row) =>
    e.status === "Approved" && !!e.dueDate && e.balance > 0 && new Date(e.dueDate) < new Date(new Date().toDateString())

  // 565: adjustments by the expense they correct; never needed for totals (the
  // adjustment rows themselves are in the list, on their own dates).
  useEffect(() => {
    if (!rows.some((e: any) => isRecognitionAdjustmentRow(e.sourceType))) { setRecAdjs([]); return }
    listRecognitionAdjustments().then(setRecAdjs).catch(() => setRecAdjs([]))
  }, [rows])
  const adjByOriginal = useMemo(() => {
    const m = new Map<number, RecognitionAdjustment[]>()
    for (const a of recAdjs) if (a.originalExpenseId != null) m.set(a.originalExpenseId, [...(m.get(a.originalExpenseId) ?? []), a])
    return m
  }, [recAdjs])
  const adjByExpense = useMemo(() => {
    const m = new Map<number, RecognitionAdjustment>()
    for (const a of recAdjs) { if (a.expenseId) m.set(a.expenseId, a); if (a.reversalExpenseId) m.set(a.reversalExpenseId, a) }
    return m
  }, [recAdjs])
  /** Lifetime net of an original expense and its adjustments (presentation only). */
  const recInfo = (e: { genericExpenseId: number; amount: number | string }) => {
    const list = adjByOriginal.get(e.genericExpenseId)
    if (!list?.length) return null
    const net = Number(e.amount) + list.filter((a) => a.status === "Posted").reduce((t, a) => t + a.amount, 0)
    const active = list.some((a) => a.status === "Posted")
    const state = !active ? "Adjustment reversed" : Math.abs(net) < 0.005 ? "Fully adjusted" : "Partially adjusted"
    return { list, net, state }
  }
  const recBlock = (e: Row, compact?: boolean) => {
    const adj = adjByExpense.get(e.genericExpenseId)
    if (adj) return (
      <div className={cn("text-slate-500 mt-0.5", compact ? "text-[10px]" : "text-xs")}>
        {adj.reference} · {policyShortLabel(adj.fromPolicy)} → {policyShortLabel(adj.toPolicy)} · adjusts {adj.purchaseRef}
        {adj.originalExpenseId ? <> (expense <Link className="text-blue-600 hover:underline" href={`/generic-expenses?expenseId=${adj.originalExpenseId}`}>#{adj.originalExpenseId}</Link>)</> : null}
        {" · "}<button type="button" className="text-blue-600 hover:underline" onClick={() => setOpenAdjId(adj.adjustmentId)}>details</button>
      </div>
    )
    const info = recInfo(e)
    if (!info) return null
    const open = expandedAdj.has(e.genericExpenseId)
    return (
      <div className={cn("mt-1", compact ? "text-[10px]" : "text-xs")}>
        <button type="button" className="inline-flex items-center gap-1 text-left"
          onClick={() => setExpandedAdj((x) => { const n = new Set(x); open ? n.delete(e.genericExpenseId) : n.add(e.genericExpenseId); return n })}>
          <Badge variant="outline" className={cn("text-[10px]", info.state === "Fully adjusted" ? "border-teal-300 bg-teal-50 text-teal-800" : info.state === "Partially adjusted" ? "border-amber-300 bg-amber-50 text-amber-800" : "border-slate-300 text-slate-600")}>{info.state}</Badge>
          <span className="text-slate-600">Net recognised {formatCurrency(info.net)}</span>
          <span className="text-blue-600">{open ? "hide" : `${info.list.length} adjustment${info.list.length === 1 ? "" : "s"}`}</span>
        </button>
        {open && (
          <div className="mt-1 rounded border bg-slate-50 p-2 space-y-1">
            <div className="flex justify-between"><span>Original expense · {String(e.expenseDate).slice(0, 10)}</span><span className="tabular-nums">{formatCurrency(Number(e.amount))}</span></div>
            {info.list.map((a) => (
              <div key={a.adjustmentId} className="flex justify-between gap-2">
                <button type="button" className="text-left text-blue-600 hover:underline" onClick={() => setOpenAdjId(a.adjustmentId)}>
                  {a.reference} · {a.effectiveDate} · {policyShortLabel(a.fromPolicy)} → {policyShortLabel(a.toPolicy)}{a.status === "Reversed" ? " (reversed)" : ""} · {a.createdBy ?? ""}
                </button>
                <span className={cn("tabular-nums", a.status === "Reversed" && "line-through text-slate-400")}>{formatCurrency(a.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t pt-1 font-semibold"><span>Net recognised expense</span><span className="tabular-nums">{formatCurrency(info.net)}</span></div>
          </div>
        )}
      </div>
    )
  }

  // 483: Project / Contract filter (hidden unless the module is on).
  const [projectFilter, setProjectFilter] = useState<ProjectFilterValue>(ALL_PROJECTS)
  const projectLabels = useProjectLabels("Expense", rows)
  const filteredExpenses = useMemo(() => expenses.filter((e) => {
    if (focusExpenseId) return String(e.genericExpenseId) === focusExpenseId
    const q = searchQuery.trim().toLowerCase()
    if (q && ![e.description, e.categoryName, e.supplierName, e.paidTo, e.notes, `E${e.genericExpenseId}`]
      .some((v) => (v ?? "").toString().toLowerCase().includes(q))) return false
    const d = (e.expenseDate ?? "").slice(0, 10)
    if (fromDate && d < fromDate) return false
    if (toDate && d > toDate) return false
    if (selectedMonth !== "all" && new Date(e.expenseDate).getMonth() + 1 !== Number(selectedMonth)) return false
    if (selectedCategory !== "all" && e.categoryName !== selectedCategory) return false
    if (cashAccountFilter === "none" && e.genericCashAccountId != null) return false
    if (cashAccountFilter !== "all" && cashAccountFilter !== "none" && String(e.genericCashAccountId) !== cashAccountFilter) return false
    if (approvalFilter !== "all" && e.status !== approvalFilter) return false
    if (!projectLabels.matches(e.genericExpenseId, projectFilter)) return false
    if (entryFilter !== "all") {
      const info = recInfo(e)
      if (entryFilter === "adjustments" && !isRecognitionAdjustmentRow(e.sourceType)) return false
      if (entryFilter === "originals" && !info) return false
      if (entryFilter === "fully" && info?.state !== "Fully adjusted") return false
      if (entryFilter === "partially" && info?.state !== "Partially adjusted") return false
    }
    return true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [expenses, focusExpenseId, searchQuery, fromDate, toDate, selectedMonth, selectedCategory, cashAccountFilter, approvalFilter, projectLabels, projectFilter, entryFilter, adjByOriginal])

  const sortedExpenses = useMemo(() => sortData(filteredExpenses as any[], sortKey, sortDir) as Row[], [filteredExpenses, sortKey, sortDir])
  const pg = usePagination(sortedExpenses, 10)
  useEffect(() => { pg.setPage(1) }, [searchQuery, fromDate, toDate, selectedMonth, selectedCategory, cashAccountFilter, approvalFilter]) // eslint-disable-line react-hooks/exhaustive-deps
  const handleSort = (key: string) => {
    const next = toggleSort(key, sortKey, sortDir)
    setSortKey(next.key); setSortDir(next.direction)
  }

  // Rejected expenses cost nothing, so they stay out of the totals.
  const counted = (e: Row) => e.status !== "Rejected"
  const filteredTotal = filteredExpenses.filter(counted).reduce((t, e) => t + Number(e.amount || 0), 0)
  const thisMonthTotal = useMemo(() => {
    const now = new Date()
    return expenses.filter((e) => {
      const d = new Date(e.expenseDate)
      return counted(e) && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
    }).reduce((t, e) => t + Number(e.amount || 0), 0)
  }, [expenses])

  const activeFilterCount = [searchQuery, fromDate, toDate].filter(Boolean).length
    + [selectedMonth, selectedCategory, cashAccountFilter, approvalFilter].filter((v) => v !== "all").length
  const clearAllFilters = () => {
    setSearchQuery(""); setFromDate(""); setToDate(""); setSelectedMonth("all")
    setSelectedCategory("all"); setCashAccountFilter("all"); setApprovalFilter("all")
  }
  const syncDraftFromCommitted = () => {
    setDraftFromDate(fromDate); setDraftToDate(toDate); setDraftMonth(selectedMonth)
    setDraftCategory(selectedCategory); setDraftApproval(approvalFilter)
  }
  const hasDraftChanges = draftFromDate !== fromDate || draftToDate !== toDate || draftMonth !== selectedMonth
    || draftCategory !== selectedCategory || draftApproval !== approvalFilter
  const applyMobileFilters = () => {
    setFromDate(draftFromDate); setToDate(draftToDate); setSelectedMonth(draftMonth)
    setSelectedCategory(draftCategory); setApprovalFilter(draftApproval); setFiltersOpen(false)
  }
  const categoryNames = Array.from(new Set(expenses.map((e) => e.categoryName).filter(Boolean))) as string[]

  // ------------------------------------------------------------ export -----
  const handleExportCSV = () => {
    const headers = ["ExpenseId", "ExpenseDate", "Category", "Description", "Supplier", "Amount", "Paid", "Balance", "PaymentMethod", "Approval", "Currency"]
    const out = filteredExpenses.map((e) => [
      e.genericExpenseId, (e.expenseDate ?? "").slice(0, 10), e.categoryName ?? "",
      (e.description ?? "").replace(/\n|\r/g, " "), e.supplierName ?? e.paidTo ?? "",
      e.amount, e.amountPaidN, e.balance, methodLabel(e.paymentMethod), e.status, companyCurrency().code,
    ])
    const csv = [headers.join(","), ...out.map((r) => r.map((cell) => {
      const s = String(cell ?? "")
      return s.includes(",") || s.includes('"') || s.includes("\n") ? '"' + s.replace(/"/g, '""') + '"' : s
    }).join(","))].join("\n")
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url; a.download = `expenses-${today()}.csv`
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }
  const handleExportPDF = async () => {
    if (filteredExpenses.length === 0) {
      toast({ title: "Nothing to export", description: "No expenses match the current filters.", variant: "destructive" })
      return
    }
    const fmt = (n: number) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    try {
      await exportTableToPdf({
        title: "Expenses Report",
        filename: "expenses",
        columns: [{ header: "ID" }, { header: "Date" }, { header: "Category" }, { header: "Description" },
          { header: "Amount", align: "right" }, { header: "Payment" }, { header: "Approval" }],
        rows: filteredExpenses.map((e) => [e.genericExpenseId, fmtDateTime(e.expenseDate, e), e.categoryName ?? "",
          e.description ?? "", fmt(Number(e.amount)), methodLabel(e.paymentMethod), e.status]),
        totalsRow: ["", "", "", "Total (Filtered)", fmt(filteredTotal), "", ""],
        summaryLines: [`Total (Filtered): ${fmt(filteredTotal)}`],
      })
    } catch {
      toast({ title: "PDF export failed", description: "Could not generate PDF. Please try again.", variant: "destructive" })
    }
  }

  // -------------------------------------------------------------- form -----
  // Repeat previous, as on Poultry: copies what DESCRIBES the expense; amount,
  // cash account and paid status only when asked ("...incl. amount").
  const previousExpense = useMemo(
    () => latestEntry(expenses.filter((e) => !e.sourceType && e.status !== "Rejected"), (e) => e.expenseDate, (e) => e.genericExpenseId),
    [expenses],
  )
  const openForm = (v: NonNullable<typeof formFor>) => { setFormFor(v); setFormKey((k) => k + 1) }
  const repeatPrevious = (includeAmount: boolean) => openForm({ mode: "create", repeat: includeAmount ? "withAmount" : "describe" })
  const openCreateDialog = () => openForm({ mode: "create" })
  /** 520: Edit & repost -- a NEW expense filled in from the reversed one, linked to it on save. */
  const openRepostDialog = (e: Row) => openForm({ mode: "repost", source: e })
  const openEditDialog = (e: Row) => openForm({ mode: "edit", source: e })
  const openDetails = (e: Row) => router.push(`/generic-expenses/${e.genericExpenseId}`)

  // ----------------------------------------------------------- actions -----
  const onApprove = async (e: Row) => {
    try {
      await approveExpense(e.genericExpenseId)
      toast({ title: `Expense #${e.genericExpenseId} approved.` })
      await loadExpenses()
    } catch (err: any) {
      toast({ title: "Approve failed", description: err?.message ?? String(err), variant: "destructive" })
    }
  }
  const onReject = async () => {
    if (!rejectFor || !rejectReason.trim()) return
    try {
      await rejectExpense(rejectFor.genericExpenseId, rejectReason.trim())
      toast({ title: `Expense #${rejectFor.genericExpenseId} rejected.` })
      setRejectFor(null); setRejectReason("")
      await loadExpenses()
    } catch (err: any) {
      toast({ title: "Reject failed", description: err?.message ?? String(err), variant: "destructive" })
    }
  }
  const handleDelete = async (e: Row) => {
    setPendingDelete(null)
    try {
      await deleteExpense(e.genericExpenseId)
      toast({ title: "Expense deleted", description: e.status === "Approved" ? "Its money went back to the cash account and supplier." : "Record has been removed." })
      await loadExpenses()
    } catch (err: any) {
      const msg = err?.message ?? String(err)
      setError(msg)
      toast({ title: "Delete failed", description: msg, variant: "destructive" })
    }
  }

  const ownExpense = (e: Row) => !e.sourceType
  const isPayable = (e: Row) => e.status === "Approved" && ownExpense(e) && !!e.genericSupplierId && e.balance > 0
  const asOpenDocument = (e: Row): OpenDocumentRow => ({
    documentType: "Expense",
    documentId: e.genericExpenseId,
    reference: `E${e.genericExpenseId}`,
    documentDate: e.expenseDate,
    label: e.description || e.categoryName || "Expense",
    totalAmount: Number(e.amount),
    amountPaid: e.amountPaidN,
    balance: e.balance,
    dueDate: e.dueDate ?? null,
    ageDays: Math.max(Math.floor((Date.now() - new Date(e.expenseDate).getTime()) / 86_400_000), 0),
    status: e.paymentStatus ?? "",
    isOverdue: isOverdue(e),
    cashAccountId: e.genericCashAccountId ?? null,
  })

  const renderPaymentStatus = (e: Row) => {
    if (e.paymentStatus === "NonCash") return <Badge variant="outline" className="border-slate-300 text-slate-600">Non-cash</Badge>
    if (e.balance <= 0) return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Paid</Badge>
    if (isOverdue(e)) return <Badge className="bg-red-100 text-red-800 hover:bg-red-100">Overdue</Badge>
    if (e.amountPaidN > 0) return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Partially paid</Badge>
    return <Badge className="bg-slate-100 text-slate-700 hover:bg-slate-100">Unpaid</Badge>
  }

  const rowActions = (e: Row, mobile = false) => {
    const draft = e.status === "Draft" || e.status === "Submitted"
    const own = ownExpense(e)
    const fromPurchase = e.sourceType === "Purchase"
    // 504: an approved expense is final -- no Edit or Delete; it is reversed.
    const editable = own && (draft || e.status === "Rejected")
    const btn = mobile ? "flex-1 h-10" : "h-8 w-8 p-0"
    // Purchase-originated expenses: view details only, no edit/reverse/delete.
    if (fromPurchase) {
      return (
      <>
        <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-blue-600")}
          title="View expense details" onClick={() => openDetails(e)}>
          <Eye className="w-4 h-4" />{mobile && <span className="ml-2">View details</span>}
        </Button>
        <ViewImpactButton type="expense" id={e.genericExpenseId} label={mobile} className={mobile ? "flex-1 h-10 border" : "h-8 w-8 p-0"} />
      </>
      )
    }
    return (
      <>
        <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-blue-600")}
          title="View expense details" onClick={() => openDetails(e)}>
          <Eye className="w-4 h-4" />{mobile && <span className="ml-2">View</span>}
        </Button>
        <ViewImpactButton type="expense" id={e.genericExpenseId} label={mobile} className={mobile ? "flex-1 h-10 border" : "h-8 w-8 p-0"} />
        {canApprove && draft && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-emerald-700 hover:bg-emerald-50")}
            title="Approve: take the money from the cash account and put any unpaid part on the supplier" onClick={() => onApprove(e)}>
            <Check className="w-4 h-4" />{mobile && <span className="ml-2">Approve</span>}
          </Button>
        )}
        {canApprove && draft && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-rose-700 hover:bg-rose-50")}
            title="Reject this expense" onClick={() => { setRejectFor(e); setRejectReason("") }}>
            <X className="w-4 h-4" />{mobile && <span className="ml-2">Reject</span>}
          </Button>
        )}
        {canEdit && editable && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={btn} title="Edit" onClick={() => openEditDialog(e)}>
            <Pencil className="w-4 h-4" />{mobile && <span className="ml-2">Edit</span>}
          </Button>
        )}
        {canPay && isPayable(e) && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-emerald-700 hover:bg-emerald-50")}
            title="Record a payment against this expense" onClick={() => setPayFor(e)}>
            <Banknote className="w-4 h-4" />{mobile && <span className="ml-2">Pay</span>}
          </Button>
        )}
        {Number(e.paymentsApplied ?? 0) > 0 && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={btn}
            title="Payments applied to this expense" onClick={() => setHistoryFor(e)}>
            <History className="w-4 h-4" />{mobile && <span className="ml-2">Payments</span>}
          </Button>
        )}
        {e.genericSupplierId && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={btn}
            title="Open this supplier's balance" onClick={() => router.push("/generic-supplier-balances")}>
            <Truck className="w-4 h-4" />{mobile && <span className="ml-2">Supplier</span>}
          </Button>
        )}
        {projectsEnabled && canEdit && own && e.status === "Approved" && !e.expenseReversalId && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-indigo-700 hover:bg-indigo-50")}
            title="Change the project / contract (no reversal needed)"
            onClick={() => setProjectFor({ kind: "Expense", id: e.genericExpenseId, amount: Number(e.amount) || 0, label: `Expense #${e.genericExpenseId}` })}>
            <Briefcase className="w-4 h-4" />{mobile && <span className="ml-2">Project</span>}
          </Button>
        )}
        {costAccess.create && own && e.status === "Approved" && !e.expenseReversalId && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-sky-700 hover:bg-sky-50")}
            title="Move into stock: this was a cost of getting stock ready to sell (shipping, duty…)"
            onClick={() => { setInvCostFrom({ expenseId: e.genericExpenseId, amount: Number(e.amount) || 0, date: e.expenseDate, description: e.description, supplierName: e.supplierName }); setInvCostOpen(true) }}>
            <Package className="w-4 h-4" />{mobile && <span className="ml-2">Move into stock</span>}
          </Button>
        )}
        {canEdit && own && e.status === "Approved" && !e.expenseReversalId && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={btn}
            title="Link to stock: which item or batch this was for (profitability only, the P&L does not change)"
            onClick={() => setStockLinkFor({ expenseId: e.genericExpenseId, amount: Number(e.amount) || 0, description: e.description })}>
            <Link2 className="w-4 h-4" />{mobile && <span className="ml-2">Link to stock</span>}
          </Button>
        )}
        {canReverse && own && e.status === "Approved" && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-red-600 hover:text-red-700 hover:bg-red-50")}
            title="Reverse: undo this approved expense (with a reason)" onClick={() => setReverseFor(e)}>
            <Undo2 className="w-4 h-4" />{mobile && <span className="ml-2">Reverse</span>}
          </Button>
        )}
        {canCreate && own && !!e.expenseReversalId && !e.correctedByExpenseId && (
          <Button variant="outline" size="sm" className={mobile ? "flex-1 h-10" : "h-8 ml-1"}
            title="Enter this expense again, corrected" onClick={() => openRepostDialog(e)}>
            <RotateCcw className="w-4 h-4 mr-1" />Edit &amp; repost
          </Button>
        )}
        {canDelete && editable && (
          <Button variant={mobile ? "outline" : "ghost"} size="sm" className={cn(btn, "text-red-600 hover:text-red-700 hover:bg-red-50")}
            title="Delete" onClick={() => setPendingDelete(e)}>
            <Trash2 className="w-4 h-4" />{mobile && <span className="ml-2">Delete</span>}
          </Button>
        )}
      </>
    )
  }

  const approvalSelect = (value: string, onChange: (v: string) => void, cls?: string, contentCls?: string) => (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={cls}><SelectValue placeholder="Approval" /></SelectTrigger>
      <SelectContent className={contentCls}>
        {APPROVAL_FILTERS.map((s) => (
          <SelectItem key={s} value={s}>
            {s === "all" ? "All approvals" : `${s} (${expenses.filter((e) => e.status === s).length})`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  if (loading && rows.length === 0) {
    return (
      <div className="flex h-screen bg-slate-50">
        <DashboardSidebar onLogout={logout} />
        <div className="flex-1 flex flex-col min-w-0">
          <DashboardHeader />
          <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 pb-16 lg:pb-6 min-w-0">
            <div className="flex items-center justify-center h-64">
              <div className="text-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-4"></div>
                <p className="text-slate-600">Loading expenses...</p>
              </div>
            </div>
          </main>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 pb-16 lg:pb-6 min-w-0">
          <div className="space-y-6">
            {/* Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 shrink-0 bg-red-100 rounded-lg flex items-center justify-center">
                  <DollarSign className="w-5 h-5 text-red-600" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900 truncate">Expenses</h1>
                  <p className="text-sm text-slate-600">Track operational costs and financial records</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 w-full sm:w-auto shrink-0">
                <RepeatPreviousButton available={!!previousExpense} className="h-11 sm:h-10"
                  label={previousExpense ? genericExpensePolicy({ includeAmount: false }).describe(previousExpense) : null}
                  onClick={() => repeatPrevious(false)} />
                {previousExpense && (
                  <Button type="button" variant="ghost" className="h-11 sm:h-10 text-xs text-slate-600" onClick={() => repeatPrevious(true)}
                    title="Also copy the amount, cash account and paid status — each marked for you to check.">
                    …incl. amount
                  </Button>
                )}
                {canCreate && (
                  <Button className="gap-2 flex-1 sm:flex-none h-11 sm:h-10 bg-blue-600 hover:bg-blue-700" onClick={openCreateDialog}>
                    <Plus className="w-4 h-4" /> Add Expense
                  </Button>
                )}
                {costAccess.create && (
                  <Button variant="outline" className="gap-2 flex-1 sm:flex-none h-11 sm:h-10"
                    title="Shipping, duty, clearing… for stock you bought: added to that stock's cost"
                    onClick={() => { setInvCostFrom(null); setInvCostOpen(true) }}>
                    <Package className="w-4 h-4" /> Add inventory cost
                  </Button>
                )}
                {canCreate && (
                  <Button asChild variant="outline" className="gap-2 flex-1 sm:flex-none h-11 sm:h-10 border-blue-200 text-blue-700"
                    title="Add an expense on its own page (more room for receipts)">
                    <Link href="/generic-expenses/new"><Maximize2 className="w-4 h-4" /> Add on full page</Link>
                  </Button>
                )}
              </div>
            </div>
            {focusExpenseId && (
              <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900">
                <span>Showing expense #{focusExpenseId} only.</span>
                <Button variant="outline" size="sm" className="h-8" onClick={() => router.push("/generic-expenses")}>
                  Show all expenses
                </Button>
              </div>
            )}

            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

            {/* Filters */}
            {isMobile ? (
              <div className="space-y-3 w-full min-w-0">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input placeholder="Search expenses..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-10 h-11" />
                </div>
                <div className={MOBILE_FILTERS_TOOLBAR_ROW_CLASS}>
                  <Sheet open={filtersOpen} onOpenChange={(open) => { setFiltersOpen(open); syncDraftFromCommitted() }}>
                    <SheetTrigger asChild>
                      <Button variant="outline" className={MOBILE_FILTERS_TRIGGER_BUTTON_CLASS}>
                        <Filter className="h-4 w-4" />
                        <span className="truncate">Filters</span>
                        {activeFilterCount > 0 && (
                          <span className="ml-1 h-5 min-w-[20px] px-1.5 rounded-full bg-orange-500 text-white text-xs flex items-center justify-center">{activeFilterCount}</span>
                        )}
                      </Button>
                    </SheetTrigger>
                    <SheetContent side="bottom" className={MOBILE_FILTER_SHEET_CONTENT_CLASS}>
                      <MobileFilterSheetHeader />
                      <MobileFilterSheetBody>
                        <div className="space-y-3">
                          <p className="text-sm font-medium text-slate-700">Date range</p>
                          <div className="flex flex-col gap-4">
                            <div className="min-w-0 space-y-2">
                              <label htmlFor="gexp-filter-from" className="text-xs font-medium text-slate-500">Start date</label>
                              <Input id="gexp-filter-from" type="date" value={draftFromDate} onChange={(e) => setDraftFromDate(e.target.value)} className="h-12 min-w-0 w-full text-base" />
                            </div>
                            <div className="min-w-0 space-y-2">
                              <label htmlFor="gexp-filter-to" className="text-xs font-medium text-slate-500">End date</label>
                              <Input id="gexp-filter-to" type="date" value={draftToDate} onChange={(e) => setDraftToDate(e.target.value)} className="h-12 min-w-0 w-full text-base" />
                            </div>
                          </div>
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-slate-700">Month</label>
                          <Select value={draftMonth} onValueChange={setDraftMonth}>
                            <SelectTrigger className="h-12 text-base"><SelectValue placeholder="Month" /></SelectTrigger>
                            <SelectContent className={MOBILE_FILTER_SELECT_CONTENT_CLASS}>
                              <SelectItem value="all">All Months</SelectItem>
                              {MONTHS.map((m, i) => <SelectItem key={i + 1} value={String(i + 1)}>{m}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-slate-700">Category</label>
                          <Select value={draftCategory} onValueChange={setDraftCategory}>
                            <SelectTrigger className="h-12 text-base"><SelectValue placeholder="Category" /></SelectTrigger>
                            <SelectContent className={MOBILE_FILTER_SELECT_CONTENT_CLASS}>
                              <SelectItem value="all">All Category</SelectItem>
                              {categoryNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-slate-700">Approval</label>
                          {approvalSelect(draftApproval, setDraftApproval, "h-12 text-base", MOBILE_FILTER_SELECT_CONTENT_CLASS)}
                        </div>
                      </MobileFilterSheetBody>
                      <MobileFilterSheetFooter>
                        <div className="flex flex-col gap-3">
                          {canExport && (
                            <div className="flex gap-2">
                              <Button variant="outline" className="h-11 flex-1" onClick={handleExportPDF}><FileTextIcon className="w-4 h-4 mr-2" />PDF</Button>
                              <Button variant="outline" className="h-11 flex-1" onClick={handleExportCSV}><Download className="w-4 h-4 mr-2" />CSV</Button>
                            </div>
                          )}
                          <div className="flex gap-3">
                            <Button type="button" variant="outline" className="h-12 flex-1"
                              onClick={() => { clearAllFilters(); setFiltersOpen(false); toast({ title: "Filters cleared" }) }}>
                              Clear all
                            </Button>
                            <Button type="button" className="h-12 flex-1" onClick={applyMobileFilters} disabled={!hasDraftChanges}>Apply</Button>
                          </div>
                        </div>
                      </MobileFilterSheetFooter>
                    </SheetContent>
                  </Sheet>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 p-2 bg-white rounded border">
                <div className="relative w-full sm:w-[240px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input placeholder="Search..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-9" />
                </div>
                <Select
                  value={fromDate && toDate ? rangeToPeriod(fromDate, toDate) : "custom"}
                  onValueChange={(v) => { const r = periodToRange(v as never); if (r) { setFromDate(r.from); setToDate(r.to) } }}
                >
                  <SelectTrigger className="w-[160px]"><SelectValue placeholder="Period" /></SelectTrigger>
                  <SelectContent>
                    {PERIOD_GROUPS.map((g, gi) => (
                      <SelectGroup key={g.label}>
                        {gi > 0 && <SelectSeparator />}
                        {g.options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
                <div className="relative w-full sm:w-[140px]">
                  <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input type="date" placeholder="From" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="pl-9" />
                </div>
                <div className="relative w-full sm:w-[140px]">
                  <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input type="date" placeholder="To" value={toDate} onChange={(e) => setToDate(e.target.value)} className="pl-9" />
                </div>
                <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                  <SelectTrigger className="w-[140px]"><SelectValue placeholder="Month" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Months</SelectItem>
                    {MONTHS.map((m, i) => <SelectItem key={i + 1} value={String(i + 1)}>{m}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                  <SelectTrigger className="w-[180px]"><SelectValue placeholder="Category" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Category</SelectItem>
                    {categoryNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={cashAccountFilter} onValueChange={setCashAccountFilter}>
                  <SelectTrigger className="w-[200px]"><SelectValue placeholder="Cash account" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All cash accounts</SelectItem>
                    <SelectItem value="none">No cash account ({expenses.filter((e) => e.genericCashAccountId == null).length})</SelectItem>
                    {cashAccounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}
                  </SelectContent>
                </Select>
                {approvalSelect(approvalFilter, setApprovalFilter, "w-[170px]")}
                {recAdjs.length > 0 && (
                  <Select value={entryFilter} onValueChange={setEntryFilter}>
                    <SelectTrigger className="w-[210px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All expense activity</SelectItem>
                      <SelectItem value="originals">Original expenses with adjustments</SelectItem>
                      <SelectItem value="adjustments">Cost recognition adjustments</SelectItem>
                      <SelectItem value="fully">Fully adjusted</SelectItem>
                      <SelectItem value="partially">Partially adjusted</SelectItem>
                    </SelectContent>
                  </Select>
                )}
                <ProjectFilter value={projectFilter} onChange={setProjectFilter} />
                {activeFilterCount > 0 && (
                  <Button variant="ghost" size="sm" onClick={clearAllFilters}>Clear ({activeFilterCount})</Button>
                )}
                {canExport && (
                  <div className="ml-auto flex items-center gap-2">
                    <Button variant="outline" size="sm" className="flex items-center gap-2" onClick={handleExportPDF}><FileTextIcon className="w-4 h-4" />PDF</Button>
                    <Button variant="outline" size="sm" className="flex items-center gap-2" onClick={handleExportCSV}><Download className="w-4 h-4" />CSV</Button>
                  </div>
                )}
              </div>
            )}

            {/* Summary Cards */}
            <div className={cn("grid gap-4", isMobile ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2")}>
              <Card className="bg-white">
                <CardHeader className="pb-2"><CardDescription>This Month</CardDescription></CardHeader>
                <CardContent className="min-w-0">
                  <div className={cn("font-bold text-slate-900 leading-tight whitespace-nowrap", isMobile ? "text-3xl" : "text-2xl")}>{formatCurrency(thisMonthTotal)}</div>
                </CardContent>
              </Card>
              <Card className="bg-white">
                <CardHeader className="pb-2"><CardDescription>Total (Filtered)</CardDescription></CardHeader>
                <CardContent className="min-w-0">
                  <div className={cn("font-bold text-slate-900 leading-tight whitespace-nowrap", isMobile ? "text-3xl" : "text-2xl")}>{formatCurrency(filteredTotal)}</div>
                </CardContent>
              </Card>
            </div>

            {/* Table */}
            {filteredExpenses.length === 0 ? (
              <Card className="bg-white">
                <CardContent className="py-12 text-center">
                  <DollarSign className="w-12 h-12 text-slate-400 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold text-slate-900 mb-2">No expenses found</h3>
                  <p className="text-slate-600 mb-6">{activeFilterCount > 0 ? "No expenses match your search criteria." : "Start tracking your business expenses."}</p>
                  {canCreate && <Button className="gap-2 bg-blue-600 hover:bg-blue-700" onClick={openCreateDialog}><Plus className="w-4 h-4" />Add First Expense</Button>}
                </CardContent>
              </Card>
            ) : (
              <Card className="bg-white overflow-hidden">
                <CardHeader><CardTitle>Expenses</CardTitle><CardDescription>Manage your business expenses</CardDescription></CardHeader>
                <CardContent className="p-0">
                  {isMobile && !showAllColumnsMobile ? (
                    <div className="space-y-3">
                      {pg.pageItems.map((expense, idx) => (
                        <Collapsible key={expense.genericExpenseId} defaultOpen className={cn("group rounded-xl border shadow-sm overflow-hidden", idx % 2 === 0 ? "bg-amber-100 border-amber-300" : "bg-white border-slate-200")}>
                          <div className="p-4">
                            <CollapsibleTrigger asChild>
                              <div className="flex items-start justify-between gap-3 cursor-pointer">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-semibold text-slate-900 shrink-0">{formatDateShort(expense.expenseDate)}</span>
                                    <Badge className="whitespace-normal break-words shrink min-w-0 text-left bg-gray-100 text-gray-800">{expense.categoryName}</Badge>
                                    {expense.expenseReversalId
                                      ? <Badge variant="outline" className="border-slate-300 bg-slate-100 text-slate-600">Reversed</Badge>
                                      : <Badge className={approvalBadge(expense.status)}>{expense.status}</Badge>}
                                  </div>
                                  <div className="mt-1 flex items-baseline gap-3">
                                    <span className="text-lg font-bold text-red-600">{formatCurrency(Number(expense.amount))}</span>
                                    <span className="text-sm text-slate-600 truncate">{expense.description}</span>
                                  </div>
                                </div>
                                <ChevronDown className="h-5 w-5 text-slate-400 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
                              </div>
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-sm">
                                <div className="grid grid-cols-2 gap-2">
                                  <div><span className="text-slate-500">Payment</span> <span className="font-medium">{methodLabel(expense.paymentMethod)}</span></div>
                                  <div><span className="text-slate-500">Paid to</span> <span className="font-medium">{expense.supplierName || expense.paidTo || "N/A"}</span></div>
                                  <div><span className="text-slate-500">Paid</span> <span className="font-medium">{formatCurrency(expense.amountPaidN)}</span></div>
                                  <div><span className="text-slate-500">Balance</span> <span className="font-medium">{formatCurrency(expense.balance)}</span></div>
                                  {projectLabels.enabled && (
                                    <div className="col-span-2"><span className="text-slate-500">{PROJECT_COLUMN_TITLE}</span> <ProjectLabels labels={projectLabels.labelsOf(expense.genericExpenseId)} /></div>
                                  )}
                                </div>
                                <div>{renderPaymentStatus(expense)}</div>
                                {expense.sourceType === "GenericPayrollRun" ? (
                                  <div className="text-xs text-slate-500">From <Link href="/generic-payroll" className="text-blue-600 hover:underline">Payroll</Link> (change it there)</div>
                                ) : expense.sourceType && <div className="text-xs text-slate-500">{expenseSourceLabel(expense.sourceType)}</div>}
                                {recBlock(expense)}
                                <div className="flex flex-wrap gap-2 pt-2">{rowActions(expense, true)}</div>
                              </div>
                            </CollapsibleContent>
                          </div>
                        </Collapsible>
                      ))}
                      <div className="px-4 py-3 bg-slate-50/50 border-t">
                        <Button variant="ghost" size="sm" className="w-full text-slate-600" onClick={() => setShowAllColumnsMobile(true)}>
                          View table format <ChevronDown className="h-4 w-4 ml-1" />
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className={cn("overflow-x-auto table-scroll-wrapper", isMobile && "pb-2")} style={{ WebkitOverflowScrolling: "touch" }}>
                      {isMobile && (
                        <div className="px-4 py-2 border-b bg-slate-50 flex items-center justify-between gap-2 sticky top-0 z-10">
                          <span className="text-xs text-slate-600">Table • Scroll → for more</span>
                          <Button variant="ghost" size="sm" onClick={() => setShowAllColumnsMobile(false)}><ChevronUp className="h-4 w-4 mr-1" /> Cards</Button>
                        </div>
                      )}
                      {/* Date 100 + Category 150 + Supplier 140 + Total 110 + Paid 110 + Balance 110
                          + Status 120 + Method 120 + Approval 110 + Actions 180 = 1250, + 250 Description = 1500. */}
                      <Table className={cn("table-fixed w-full text-xs", projectLabels.enabled ? "min-w-[1660px]" : "min-w-[1500px]")}>
                        <TableHeader>
                          <TableRow>
                            <SortableHeader label="Date" sortKey="expenseDate" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[100px]" />
                            <SortableHeader label="Description" sortKey="description" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-auto min-w-0" />
                            <SortableHeader label="Category" sortKey="categoryName" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[150px]" />
                            <SortableHeader label="Supplier / Paid To" sortKey="supplierName" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[140px] min-w-0" />
                            {projectLabels.enabled && <ProjectHead className="w-[160px]" />}
                            <SortableHeader label="Total" sortKey="amount" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[110px] text-right whitespace-nowrap" />
                            <SortableHeader label="Paid" sortKey="amountPaidN" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[110px] text-right whitespace-nowrap" />
                            <SortableHeader label="Balance" sortKey="balance" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[110px] text-right whitespace-nowrap" />
                            <SortableHeader label="Status" sortKey="paymentStatus" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[120px]" />
                            <SortableHeader label="Method" sortKey="paymentMethod" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[120px]" />
                            <SortableHeader label="Approval" sortKey="status" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="w-[110px]" />
                            <TableHead className="text-right w-[180px] min-w-[180px] whitespace-nowrap">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pg.pageItems.map((expense) => (
                            <TableRow key={expense.genericExpenseId}>
                              <TableCell className="font-medium bg-white align-top"><DateTimeCell value={expense.expenseDate} row={expense} /></TableCell>
                              <TableCell className="min-w-0 align-top overflow-hidden whitespace-normal">
                                <div className="font-medium flex items-start gap-2 min-w-0">
                                  <span className="min-w-0 wrap-anywhere">{expense.description}</span>
                                  <ExpenseReceiptsButton expenseId={expense.genericExpenseId} mainUrl={(expense as any).receiptUrl} />
                                </div>
                                {expense.notes && <div className="text-sm text-slate-500 line-clamp-2 whitespace-pre-wrap break-words" title={expense.notes}>{expense.notes}</div>}
                                {expense.sourceType === "GenericPayrollRun" ? (
                                  <div className="text-[10px] text-slate-500 mt-0.5">From <Link href="/generic-payroll" className="text-blue-600 hover:underline">Payroll</Link> (change it there)</div>
                                ) : expense.sourceType && <div className="text-[10px] text-slate-500 mt-0.5">{expenseSourceLabel(expense.sourceType)}</div>}
                                {recBlock(expense, true)}
                                {expense.status === "Rejected" && expense.rejectionReason && (
                                  <div className="text-[10px] text-rose-600 mt-0.5">Rejected: {expense.rejectionReason}</div>
                                )}
                              </TableCell>
                              <TableCell className="align-top min-w-0"><Badge className="whitespace-normal break-words shrink max-w-full text-left bg-gray-100 text-gray-800">{expense.categoryName}</Badge></TableCell>
                              <TableCell className="text-slate-600 min-w-0 wrap-anywhere whitespace-normal align-top overflow-hidden">{expense.supplierName || expense.paidTo || "N/A"}</TableCell>
                              {projectLabels.enabled && <ProjectCell className="align-top min-w-0" labels={projectLabels.labelsOf(expense.genericExpenseId)} />}
                              <TableCell className="text-right font-medium whitespace-nowrap align-top">{formatCurrency(Number(expense.amount))}</TableCell>
                              <TableCell className="text-right whitespace-nowrap align-top text-slate-600">{formatCurrency(expense.amountPaidN)}</TableCell>
                              <TableCell className={cn("text-right whitespace-nowrap align-top font-medium", expense.balance > 0 ? "text-amber-700" : "text-slate-400")}>{formatCurrency(expense.balance)}</TableCell>
                              <TableCell className="align-top">{renderPaymentStatus(expense)}</TableCell>
                              <TableCell className="align-top"><Badge variant="outline">{methodLabel(expense.paymentMethod)}</Badge></TableCell>
                              <TableCell className="align-top">{expense.expenseReversalId
                                      ? <Badge variant="outline" className="border-slate-300 bg-slate-100 text-slate-600">Reversed</Badge>
                                      : <Badge className={approvalBadge(expense.status)}>{expense.status}</Badge>}</TableCell>
                              <TableCell className="text-right whitespace-nowrap bg-white">
                                <div className="flex flex-wrap items-center justify-end gap-2 min-w-[80px]">{rowActions(expense)}</div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                  <DataPagination variant="records" page={pg.page} pageSize={pg.pageSize} total={pg.total}
                    onPageChange={pg.setPage} onPageSizeChange={(n) => { pg.setPageSize(n); pg.setPage(1) }}
                    pageSizeOptions={[5, 10, 15, 25, 50, 100]} className="px-4 py-3 border-t bg-slate-50" />
                </CardContent>
              </Card>
            )}
          </div>
        </main>
      </div>

      {/* Add / Edit Expense Dialog (the same form as /generic-expenses/new) */}
      <Dialog open={!!formFor} onOpenChange={(o) => { if (!o) setFormFor(null) }}>
        <DialogContent className="w-[95vw] max-w-[1600px] max-h-[90vh] flex flex-col gap-4 overflow-hidden p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              {formFor?.mode === "edit" ? <><Pencil className="w-5 h-5 text-blue-600" /> Edit Expense</>
                : formFor?.mode === "repost" ? <><RotateCcw className="w-5 h-5 text-blue-600" /> Edit &amp; repost expense #{formFor.source?.genericExpenseId}</>
                : <><DollarSign className="w-5 h-5 text-green-600" /> Add Expense</>}
            </DialogTitle>
            <DialogDescription>
              {formFor?.mode === "edit" ? "Update expense information" : "Record a new business expense. It is saved as a Draft; approving it moves the money."}
            </DialogDescription>
          </DialogHeader>
          {formFor && (
            <GenericExpenseForm key={formKey} layout="dialog" mode={formFor.mode} source={formFor.source ?? null}
              repeat={formFor.repeat ?? null} expenses={rows}
              onCancel={() => setFormFor(null)}
              onSaved={() => { setFormFor(null); void loadExpenses() }}
              footerExtra={formFor.mode === "create" && !formFor.repeat ? (
                <Button type="button" variant="outline" className="mr-auto gap-2" onClick={() => { setFormFor(null); router.push("/generic-expenses/new") }}>
                  <Maximize2 className="w-4 h-4" /> Open full page
                </Button>
              ) : undefined} />
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!pendingDelete} onOpenChange={(o) => { if (!o) setPendingDelete(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete expense?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.description ? <>This will permanently remove &ldquo;{pendingDelete.description}&rdquo;.</> : <>This action cannot be undone.</>}
              {pendingDelete?.status === "Approved" && <> Its money goes back to the cash account, and what was owed comes off the supplier.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (pendingDelete) handleDelete(pendingDelete) }} className="bg-red-600 hover:bg-red-700">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reject (Generic's approval step) */}
      <Dialog open={!!rejectFor} onOpenChange={(o) => { if (!o) setRejectFor(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject expense?</DialogTitle>
            <DialogDescription>A rejected expense moves no money. You can edit it later and it goes back to Draft.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Reason *</Label>
            <Textarea value={rejectReason} maxLength={500} rows={3} onChange={(e) => setRejectReason(e.target.value)} placeholder="Why is it rejected?" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRejectFor(null)}>Cancel</Button>
            <Button className="bg-rose-600 hover:bg-rose-700" disabled={!rejectReason.trim()} onClick={onReject}>Reject</Button>
          </div>
        </DialogContent>
      </Dialog>

      {payFor && (
        <RecordPaymentDialog
          open={!!payFor}
          onOpenChange={(open) => { if (!open) setPayFor(null) }}
          module="generic"
          side="supplier"
          party={{
            partyId: payFor.genericSupplierId!,
            partyName: payFor.supplierName ?? payFor.paidTo ?? "Supplier",
            paymentTermsDays: 0,
            totalBalance: payFor.balance,
            openDocumentCount: 1,
            overdueAmount: isOverdue(payFor) ? payFor.balance : 0,
            totalInvoiced: Number(payFor.amount),
            totalPaid: payFor.amountPaidN,
          }}
          singleDocument={asOpenDocument(payFor)}
          cashAccounts={activeAccounts.map<CashAccountOption>((a) => ({
            id: a.genericCashAccountId,
            name: a.accountName,
            currentBalance: Number(a.currentBalance ?? 0),
            allowNegativeBalance: !!a.allowNegativeBalance,
          }))}
          sourceType="ExpenseEntry"
          onPosted={() => { setPayFor(null); loadExpenses() }}
        />
      )}

      {historyFor && (
        <PaymentHistoryDialog
          open={!!historyFor}
          onOpenChange={(open) => { if (!open) setHistoryFor(null) }}
          module="generic"
          side="supplier"
          partyId={historyFor.genericSupplierId ?? null}
          partyName={historyFor.supplierName ?? historyFor.paidTo ?? null}
          documentType="Expense"
          documentId={historyFor.genericExpenseId}
          canReverse={canReverse}
          onReversed={() => loadExpenses()}
        />
      )}

      {/* 504: reverse an approved expense (the shared reverse dialog) */}
      <ChangeProjectDialog target={projectFor}
        onOpenChange={(o) => { if (!o) { setProjectFor(null); void projectLabels.reload() } }} />

      <ExpenseStockLinkDialog expense={stockLinkFor} onOpenChange={(o) => { if (!o) setStockLinkFor(null) }} />
      <AddInventoryCostDialog open={invCostOpen} onOpenChange={setInvCostOpen} sourceExpense={invCostFrom}
        onDone={() => loadExpenses()} />
      <ReversePurchaseDialog
        open={!!reverseFor}
        module="generic-expense"
        purchaseId={reverseFor?.genericExpenseId ?? null}
        purchaseLabel={reverseFor ? `#${reverseFor.genericExpenseId}` : ""}
        farmId={getUserContext().farmId ?? ""}
        userId={getUserContext().userId ?? undefined}
        currencyCode={getSelectedCurrency()}
        onOpenChange={(o) => { if (!o) setReverseFor(null) }}
        onReversed={async ({ reversal }) => {
          setReverseFor(null)
          toast({
            title: `Expense reversed${reversal?.reversalNumber ? ` (${reversal.reversalNumber})` : ""}`,
            description: reversal
              ? [reversal.refunded > 0 ? `${formatCurrency(reversal.refunded, getSelectedCurrency())} refunded` : "",
                 reversal.creditCreated > 0 ? `${formatCurrency(reversal.creditCreated, getSelectedCurrency())} kept as supplier credit` : ""]
                  .filter(Boolean).join(" · ") || "Its cost is off Profit & Loss; nothing was paid."
              : undefined,
          })
          await loadExpenses()
        }}
      />

      <RecognitionAdjustmentDialog adjustmentId={openAdjId} open={openAdjId != null}
        onOpenChange={(v) => { if (!v) setOpenAdjId(null) }} onChanged={() => { void loadExpenses() }} />
    </div>
  )
}

export default function GenericExpensesPage() {
  return (
    <Suspense fallback={null}>
      <GenericExpensesPageInner />
    </Suspense>
  )
}
