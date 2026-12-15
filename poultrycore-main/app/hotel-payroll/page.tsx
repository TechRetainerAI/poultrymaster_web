"use client"
import { CANCEL_REASONS, REOPEN_REASONS } from "@/lib/reversal-reasons"
import { useEffect, useState, useCallback } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { FormSection, FormField } from "@/components/ui/form-section"
import { NumberInput } from "@/components/ui/number-input"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import Link from "next/link"
import { Loader2, Banknote, Plus, Eye, Check, X, Trash2, Wallet, Users, Building2, Pencil, RotateCcw, Coins } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  listHotelPayrollRuns,
  getHotelPayrollRun,
  createHotelPayrollRun,
  upsertHotelPayrollItem,
  deleteHotelPayrollItem,
  approveHotelPayrollRun,
  markHotelPayrollRunPaid,
  approveAndPayHotelPayrollRun,
  setHotelPayrollRunCashAccount,
  cancelHotelPayrollRun,
  deleteHotelPayrollRun,
  reopenHotelPayrollRun,
  listHotelCashAccounts,
  listHotelStaff,
  type HotelPayrollRun,
  type HotelPayrollItem,
  type HotelPayrollRunDetail,
  type HotelCashAccount,
  type HotelStaff,
} from "@/lib/api/hotel"
import { listEligibleHotelEmployeeLoans, hotelLoanTypeLabel } from "@/lib/api/hotel-employee-loans"
import { fmtDateTime, fmtInstant } from "@/lib/utils/company-datetime"
import { fmtMoney } from "@/lib/currency"
import { recordHotelOwnerMoney } from "@/lib/api/hotel-money"
import { entryTimestamp } from "@/lib/utils/date-key"

const today = () => new Date().toISOString().split("T")[0]

/** One of the staff member's open loans on the line being edited. */
interface LoanRow {
  loanId: number
  loanNumber: string
  loanType: string
  outstanding: number
  /** The most this line may deduct (outstanding less what other draft runs claim). */
  available: number
  suggested: number
  amount: number
}

const EMPTY_ITEM = { hotelStaffId: 0, basicPay: 0, dailyWage: 0, commission: 0, bonus: 0, deductions: 0, paymentMethod: "Cash" }

const STATUS_BADGE: Record<string, string> = {
  Draft: "bg-slate-100 text-slate-700",
  Approved: "bg-blue-100 text-blue-700",
  Paid: "bg-green-100 text-green-700",
  Cancelled: "bg-red-100 text-red-700",
}

const PAYMENT_METHODS = ["Cash", "MoMo", "Bank"]

function currency(v: number | null | undefined): string {
  return fmtMoney(Number(v) || 0)
}

function loanDeductionsFor(detail: HotelPayrollRunDetail, itemId: number) {
  return (detail.deductions ?? []).filter((d) => d.hotelPayrollItemId === itemId)
}

/** Staff loan deductions on the run (on a cancelled run, what was reversed). */
function loanTotal(detail: HotelPayrollRunDetail): number {
  return (detail.deductions ?? [])
    .filter((d) => d.status !== "Reversed" || detail.run.status === "Cancelled")
    .reduce((s, d) => s + (Number(d.amount) || 0), 0)
}

export default function HotelPayrollPage() {
  const router = useRouter()
  const { toast } = useToast()
  const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)

  const [runs, setRuns] = useState<HotelPayrollRun[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState("all")

  // New run dialog
  const [newOpen, setNewOpen] = useState(false)
  const [newSaving, setNewSaving] = useState(false)
  const [newForm, setNewForm] = useState({ periodStart: "", periodEnd: "", payDate: "", hotelCashAccountId: 0, notes: "", ownerCover: false, ownerAmount: 0 })
  const [cashAccounts, setCashAccounts] = useState<HotelCashAccount[]>([])

  // Detail dialog
  const [detailOpen, setDetailOpen] = useState(false)
  const [detail, setDetail] = useState<HotelPayrollRunDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [staffList, setStaffList] = useState<HotelStaff[]>([])

  // Add item form
  // deductions here is the OTHER deductions; staff loan repayments are in loanRows.
  const [itemForm, setItemForm] = useState(EMPTY_ITEM)
  const [editingItemId, setEditingItemId] = useState<number | null>(null)
  const [loanRows, setLoanRows] = useState<LoanRow[]>([])
  const [loansLoading, setLoansLoading] = useState(false)
  const [itemSaving, setItemSaving] = useState(false)

  // Reopen dialog
  const [reopenTarget, setReopenTarget] = useState<HotelPayrollRun | null>(null)
  const [bulkAdding, setBulkAdding] = useState(false)

  // Cancel dialog
  const [cancelTarget, setCancelTarget] = useState<HotelPayrollRun | null>(null)

  // Delete dialog
  const [deleteTarget, setDeleteTarget] = useState<HotelPayrollRun | null>(null)

  // 625. Approve (pay now / later) or Mark paid -- one dialog. Pay date starts
  // at the run's own, the account at the run's own; both can be changed.
  const [payDlg, setPayDlg] = useState<{ run: HotelPayrollRun; mode: "approve" | "pay" } | null>(null)
  const [payNow, setPayNow] = useState(true)
  const [payDate, setPayDate] = useState(today())
  const [payAccountId, setPayAccountId] = useState(0)
  const [payBusy, setPayBusy] = useState(false)
  function openPay(run: HotelPayrollRun, mode: "approve" | "pay") {
    setPayDlg({ run, mode }); setPayNow(true)
    setPayDate(run.paydate ? run.paydate.slice(0, 10) : today())
    setPayAccountId(run.hotelcashaccountid ?? 0)
  }

  // 625. Change the cash account on a run that is not yet paid.
  const [acctRun, setAcctRun] = useState<HotelPayrollRun | null>(null)
  const [acctId, setAcctId] = useState(0)

  // 625. Owner contribution to cover a payroll -- the same record Owner Money makes.
  const [ownerRun, setOwnerRun] = useState<HotelPayrollRun | null>(null)
  const [ownerForm, setOwnerForm] = useState({ amount: 0, accountId: 0, date: today(), ownerName: "", notes: "" })
  const [ownerBusy, setOwnerBusy] = useState(false)
  function openOwner(run: HotelPayrollRun) {
    setOwnerRun(run)
    setOwnerForm({ amount: Number(run.totalnetpay) || 0, accountId: run.hotelcashaccountid ?? 0, date: today(), ownerName: "",
      notes: `To cover payroll ${run.periodstart?.slice(0, 10)} → ${run.periodend?.slice(0, 10)}` })
  }
  async function recordOwnerCover(runId: number, periodStart: string, periodEnd: string, amount: number, accountId: number, date: string, ownerName: string, notes: string) {
    await recordHotelOwnerMoney({
      transactionType: "Contribution", amount, hotelCashAccountId: accountId,
      transactionDate: entryTimestamp(date), paymentMethod: null,
      ownerName: ownerName.trim() || null,
      referenceNumber: `Payroll #${runId}`,
      notes: notes.trim() || `To cover payroll ${periodStart.slice(0, 10)} → ${periodEnd.slice(0, 10)}`,
    })
  }

  useEffect(() => {
    if (!activeFarmType) return
    if (activeFarmType !== "Hotel") { router.replace("/dashboard"); return }
    load()
  }, [activeFarmType, router])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [r, a] = await Promise.all([listHotelPayrollRuns(), listHotelCashAccounts().catch(() => [] as HotelCashAccount[])])
      setRuns(r); setCashAccounts(a)
    } catch (e: any) {
      toast({ title: "Failed to load payroll runs", description: e?.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }, [toast])

  // ----- New Run -----
  async function openNewDialog() {
    setNewForm({ periodStart: "", periodEnd: "", payDate: "", hotelCashAccountId: 0, notes: "", ownerCover: false, ownerAmount: 0 })
    try { setCashAccounts(await listHotelCashAccounts()) } catch { setCashAccounts([]) }
    setNewOpen(true)
  }

  async function handleCreateRun() {
    if (!newForm.periodStart || !newForm.periodEnd) {
      toast({ title: "Period start and end are required", variant: "destructive" }); return
    }
    if (newForm.ownerCover) {
      if (!(newForm.ownerAmount > 0)) { toast({ title: "Enter the owner contribution amount", variant: "destructive" }); return }
      if (!newForm.hotelCashAccountId) { toast({ title: "Pick the cash account the owner's money goes into", variant: "destructive" }); return }
    }
    setNewSaving(true)
    try {
      const input: any = { periodStart: newForm.periodStart, periodEnd: newForm.periodEnd }
      if (newForm.payDate) input.payDate = newForm.payDate
      if (newForm.hotelCashAccountId) input.hotelCashAccountId = newForm.hotelCashAccountId
      if (newForm.notes.trim()) input.notes = newForm.notes.trim()
      const created: any = await createHotelPayrollRun(input)
      toast({ title: "Payroll run created" })
      // 625. The run stays even if the contribution fails.
      if (newForm.ownerCover) {
        try {
          await recordOwnerCover(created?.hotelpayrollrunid ?? created?.hotelPayrollRunId ?? 0, newForm.periodStart, newForm.periodEnd,
            newForm.ownerAmount, newForm.hotelCashAccountId, newForm.payDate || today(), "", newForm.notes)
          toast({ title: "Owner contribution recorded", description: `${currency(newForm.ownerAmount)} into the payroll's cash account. It shows on Owner Money.` })
        } catch (e: any) {
          toast({ title: "Payroll created, but the owner contribution failed", description: e?.message, variant: "destructive" })
        }
      }
      setNewOpen(false)
      await load()
    } catch (e: any) {
      toast({ title: "Create failed", description: e?.message, variant: "destructive" })
    } finally {
      setNewSaving(false)
    }
  }

  // ----- Detail -----
  async function openDetail(run: HotelPayrollRun) {
    setDetailOpen(true)
    setDetailLoading(true)
    setDetail(null)
    try {
      const [d, staff] = await Promise.all([
        getHotelPayrollRun(run.hotelpayrollrunid),
        listHotelStaff(),
      ])
      setDetail(d)
      setStaffList(staff.filter((s: any) => s.isactive !== false && s.isActive !== false))
      resetItemForm()
    } catch (e: any) {
      toast({ title: "Failed to load run details", description: e?.message, variant: "destructive" })
      setDetailOpen(false)
    } finally {
      setDetailLoading(false)
    }
  }

  function resetItemForm() {
    setItemForm(EMPTY_ITEM); setEditingItemId(null); setLoanRows([])
  }

  /** The staff member's open loans, with this line's current or suggested deduction filled in. */
  async function loadLoanRows(staffId: number, itemId: number | null) {
    setLoanRows([])
    if (!staffId) return
    setLoansLoading(true)
    try {
      const rows = await listEligibleHotelEmployeeLoans(staffId, itemId)
      setLoanRows(rows.map((l) => ({
        loanId: l.hotelEmployeeLoanId,
        loanNumber: l.loanNumber ?? `#${l.hotelEmployeeLoanId}`,
        loanType: l.loanType,
        outstanding: l.outstandingBalance,
        available: l.available,
        suggested: l.suggestedDeduction,
        amount: itemId ? l.currentDeduction : l.suggestedDeduction,
      })))
    } catch (e: any) {
      toast({ title: "Could not load staff loans", description: e?.message, variant: "destructive" })
    } finally { setLoansLoading(false) }
  }

  function startEditItem(item: HotelPayrollItem) {
    setEditingItemId(item.hotelpayrollitemid)
    setItemForm({
      hotelStaffId: item.hotelstaffid, basicPay: Number(item.basicpay) || 0, dailyWage: Number(item.dailywage) || 0,
      commission: Number(item.commission) || 0, bonus: Number(item.bonus) || 0,
      deductions: Number(item.otherdeductions ?? item.deductions) || 0, paymentMethod: item.paymentmethod || "Cash",
    })
    loadLoanRows(item.hotelstaffid, item.hotelpayrollitemid)
  }

  async function handleSaveItem() {
    if (!detail) return
    if (!itemForm.hotelStaffId) {
      toast({ title: "Select a staff member", variant: "destructive" }); return
    }
    const over = loanRows.find((l) => l.amount > l.available + 0.001)
    if (over) {
      toast({ title: `At most ${currency(over.available)} can be deducted for ${over.loanNumber}`, variant: "destructive" }); return
    }
    const staff: any = staffList.find((s: any) => (s.hotelStaffId ?? s.hotelstaffid) === itemForm.hotelStaffId)
    setItemSaving(true)
    try {
      await upsertHotelPayrollItem(detail.run.hotelpayrollrunid, {
        hotelStaffId: itemForm.hotelStaffId,
        staffName: staff ? `${staff.firstName ?? staff.firstname} ${staff.lastName ?? staff.lastname}` : undefined,
        staffRole: staff?.role ?? staff?.department,
        basicPay: itemForm.basicPay,
        dailyWage: itemForm.dailyWage,
        commission: itemForm.commission,
        bonus: itemForm.bonus,
        deductions: itemForm.deductions,
        paymentMethod: itemForm.paymentMethod,
        loanDeductions: loanRows.map((l) => ({ loanId: l.loanId, amount: l.amount || 0 })),
      })
      toast({ title: editingItemId ? "Line updated" : "Line item saved" })
      const d = await getHotelPayrollRun(detail.run.hotelpayrollrunid)
      setDetail(d)
      resetItemForm()
    } catch (e: any) {
      toast({ title: "Save failed", description: e?.message, variant: "destructive" })
    } finally {
      setItemSaving(false)
    }
  }

  async function handleDeleteItem(item: HotelPayrollItem) {
    if (!detail) return
    try {
      await deleteHotelPayrollItem(item.hotelpayrollitemid)
      toast({ title: "Item removed" })
      const d = await getHotelPayrollRun(detail.run.hotelpayrollrunid)
      setDetail(d)
    } catch (e: any) {
      toast({ title: "Delete failed", description: e?.message, variant: "destructive" })
    }
  }

  async function handleBulkAddStaff(staffToAdd: any[]) {
    if (!detail || staffToAdd.length === 0) return
    setBulkAdding(true)
    let added = 0
    let withLoans = 0
    try {
      for (const s of staffToAdd) {
        const sid = (s as any).hotelStaffId ?? (s as any).hotelstaffid
        const name = `${(s as any).firstName ?? (s as any).firstname} ${(s as any).lastName ?? (s as any).lastname}`
        const role = (s as any).role ?? (s as any).department
        const salary = (s as any).salaryAmount ?? (s as any).salaryamount ?? 0
        // Their open loans' suggested deductions, capped so net pay stays at or above zero.
        const eligible = await listEligibleHotelEmployeeLoans(sid)
        let room = Number(salary) || 0
        const loanDeductions = eligible
          .map((l) => { const amt = Math.min(l.suggestedDeduction, Math.max(room, 0)); room -= amt; return { loanId: l.hotelEmployeeLoanId, amount: amt } })
          .filter((l) => l.amount > 0)
        if (loanDeductions.length) withLoans++
        await upsertHotelPayrollItem(detail.run.hotelpayrollrunid, {
          hotelStaffId: sid, staffName: name, staffRole: role,
          basicPay: salary, dailyWage: 0, commission: 0, bonus: 0, deductions: 0, paymentMethod: "Cash",
          loanDeductions,
        })
        added++
      }
      toast({
        title: `${added} staff member(s) added with their base salary`,
        description: withLoans ? `${withLoans} with a staff loan deduction — check the Deductions column.` : undefined,
      })
      const d = await getHotelPayrollRun(detail.run.hotelpayrollrunid)
      setDetail(d)
    } catch (e: any) {
      toast({ title: `Added ${added}, then failed`, description: e?.message, variant: "destructive" })
      const d = await getHotelPayrollRun(detail.run.hotelpayrollrunid)
      setDetail(d)
    } finally { setBulkAdding(false) }
  }

  async function handleAddAllStaff() {
    if (!detail) return
    const remaining = staffList.filter((s: any) => !detail.items.some((it: any) => it.hotelstaffid === (s.hotelStaffId ?? s.hotelstaffid)))
    if (remaining.length === 0) { toast({ title: "All staff already added" }); return }
    await handleBulkAddStaff(remaining)
  }

  async function handleAddDepartment(dept: string) {
    if (!detail) return
    const remaining = staffList.filter((s: any) => {
      const sDept = ((s as any).department ?? (s as any).Department ?? "").toLowerCase()
      return sDept === dept.toLowerCase() && !detail.items.some((it: any) => it.hotelstaffid === ((s as any).hotelStaffId ?? (s as any).hotelstaffid))
    })
    if (remaining.length === 0) { toast({ title: `All ${dept} staff already added` }); return }
    await handleBulkAddStaff(remaining)
  }

  // ----- Actions -----
  async function refreshDetail(id: number) {
    if (detail && detail.run.hotelpayrollrunid === id) setDetail(await getHotelPayrollRun(id))
  }

  /** 625. Approve-and-pay, approve-pay-later, or mark paid -- whichever the dialog is set to. */
  async function confirmPay() {
    if (!payDlg) return
    const { run, mode } = payDlg
    const paying = mode === "pay" || payNow
    if (paying && !payDate) { toast({ title: "Pick the pay date", variant: "destructive" }); return }
    setPayBusy(true)
    try {
      if (mode === "pay") {
        await markHotelPayrollRunPaid(run.hotelpayrollrunid, payDate, payAccountId || null)
        toast({ title: "Payroll paid", description: `${currency(run.totalnetpay)} net pay taken from the selected account.` })
      } else if (payNow) {
        await approveAndPayHotelPayrollRun(run.hotelpayrollrunid, payDate, payAccountId || null)
        toast({ title: "Payroll approved and paid", description: "Staff loan deductions recorded and net pay taken from the account." })
      } else {
        if ((payAccountId || null) !== (run.hotelcashaccountid ?? null))
          await setHotelPayrollRunCashAccount(run.hotelpayrollrunid, payAccountId || null)
        await approveHotelPayrollRun(run.hotelpayrollrunid)
        toast({ title: "Payroll approved", description: "Use Mark paid when the money goes out." })
      }
      setPayDlg(null)
      await load(); await refreshDetail(run.hotelpayrollrunid)
    } catch (e: any) {
      toast({ title: mode === "pay" ? "Payment failed" : "Approve failed", description: e?.message, variant: "destructive" })
    } finally { setPayBusy(false) }
  }

  async function confirmAccount() {
    if (!acctRun) return
    try {
      await setHotelPayrollRunCashAccount(acctRun.hotelpayrollrunid, acctId || null)
      toast({ title: "Cash account changed" })
      const id = acctRun.hotelpayrollrunid
      setAcctRun(null); await load(); await refreshDetail(id)
    } catch (e: any) { toast({ title: "Could not change the cash account", description: e?.message, variant: "destructive" }) }
  }

  async function confirmOwner() {
    if (!ownerRun) return
    if (!(ownerForm.amount > 0)) { toast({ title: "Enter an amount", variant: "destructive" }); return }
    if (!ownerForm.accountId) { toast({ title: "Pick the cash account the money goes into", variant: "destructive" }); return }
    setOwnerBusy(true)
    try {
      await recordOwnerCover(ownerRun.hotelpayrollrunid, ownerRun.periodstart, ownerRun.periodend, ownerForm.amount, ownerForm.accountId, ownerForm.date, ownerForm.ownerName, ownerForm.notes)
      toast({ title: "Owner contribution recorded", description: `${currency(ownerForm.amount)} added to the cash account. It shows on Owner Money.` })
      setOwnerRun(null); await load()
    } catch (e: any) { toast({ title: "Could not record the contribution", description: e?.message, variant: "destructive" }) }
    finally { setOwnerBusy(false) }
  }

  // ----- Computed -----
  const filtered = runs.filter((r) => statusFilter === "all" || r.status === statusFilter)
  const pg = usePagination(filtered)
  const draftCount = runs.filter((r) => r.status === "Draft").length
  const approvedCount = runs.filter((r) => r.status === "Approved").length
  const totalNetPaid = runs.filter((r) => r.status === "Paid").reduce((s, r) => s + (r.totalnetpay ?? 0), 0)

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          {/* Header */}
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <Banknote className="h-6 w-6 text-violet-600" />
              <h1 className="text-2xl font-bold">Payroll</h1>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" asChild>
                <Link href="/hotel-employee-loans"><Coins className="h-4 w-4 mr-1" /> Employee Loans &amp; Advances</Link>
              </Button>
              <Button onClick={openNewDialog} className="bg-violet-600 hover:bg-violet-700">
                <Plus className="h-4 w-4 mr-1" /> New payroll run
              </Button>
            </div>
          </div>

          {/* Summary cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-slate-500 mb-1">Total Runs</p>
                <p className="text-2xl font-bold">{runs.length}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-slate-500 mb-1">Draft</p>
                <p className="text-2xl font-bold text-slate-700">{draftCount}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-slate-500 mb-1">Approved</p>
                <p className="text-2xl font-bold text-blue-700">{approvedCount}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-slate-500 mb-1">Total Net Paid</p>
                <p className="text-2xl font-bold text-green-700">{currency(totalNetPaid)}</p>
              </CardContent>
            </Card>
          </div>

          {/* Status filter */}
          <div className="mb-4 w-48">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger><SelectValue placeholder="Filter by status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="Draft">Draft</SelectItem>
                <SelectItem value="Approved">Approved</SelectItem>
                <SelectItem value="Paid">Paid</SelectItem>
                <SelectItem value="Cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Table */}
          {loading ? (
            <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-violet-600" /></div>
          ) : (
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[520px]">
                  <thead className="bg-slate-50 border-b">
                    <tr>
                      <th className="text-left p-3">Period</th>
                      <th className="text-right p-3">Gross</th>
                      <th className="text-right p-3">Deductions</th>
                      <th className="text-right p-3">Net</th>
                      <th className="text-left p-3">Pay Date</th>
                      <th className="text-left p-3">Cash Account</th>
                      <th className="text-left p-3">Status</th>
                      <th className="text-right p-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pg.pageItems.map((r, idx) => (
                      <tr key={r.hotelpayrollrunid ?? `run-${idx}`} className="border-b hover:bg-slate-50">
                        <td className="p-3 font-medium">
                          {r.periodstart?.slice(0, 10)} — {r.periodend?.slice(0, 10)}
                        </td>
                        <td className="p-3 text-right">{currency(r.totalgrosspay)}</td>
                        <td className="p-3 text-right">{currency(r.totaldeductions)}</td>
                        <td className="p-3 text-right font-semibold">{currency(r.totalnetpay)}</td>
                        <td className="p-3 whitespace-nowrap">{r.paydate ? r.paydate.slice(0, 10) : "-"}</td>
                        <td className="p-3">{r.cashaccountname ?? "-"}</td>
                        <td className="p-3">
                          <Badge variant="outline" className={STATUS_BADGE[r.status] ?? "bg-slate-100 text-slate-700"}>
                            {r.status}
                          </Badge>
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon" title="Details" onClick={() => openDetail(r)}>
                              <Eye className="h-4 w-4" />
                            </Button>
                            <ViewImpactButton type="payroll" id={r.hotelpayrollrunid} className="h-9 w-9" />
                            {r.status === "Draft" && (
                              <>
                                <Button variant="ghost" size="icon" title="Approve" onClick={() => openPay(r, "approve")}>
                                  <Check className="h-4 w-4 text-blue-600" />
                                </Button>
                                <Button variant="ghost" size="icon" title="Cancel" onClick={() => setCancelTarget(r)}>
                                  <X className="h-4 w-4 text-orange-600" />
                                </Button>
                                <Button variant="ghost" size="icon" title="Delete" onClick={() => setDeleteTarget(r)}>
                                  <Trash2 className="h-4 w-4 text-red-600" />
                                </Button>
                              </>
                            )}
                            {r.status === "Approved" && (
                              <>
                                <Button variant="ghost" size="icon" title="Mark Paid" onClick={() => openPay(r, "pay")}>
                                  <Wallet className="h-4 w-4 text-green-600" />
                                </Button>
                                <Button variant="ghost" size="icon" title="Reopen to correct" onClick={() => setReopenTarget(r)}>
                                  <RotateCcw className="h-4 w-4 text-slate-600" />
                                </Button>
                                <Button variant="ghost" size="icon" title="Cancel" onClick={() => setCancelTarget(r)}>
                                  <X className="h-4 w-4 text-orange-600" />
                                </Button>
                              </>
                            )}
                            {(r.status === "Draft" || r.status === "Approved") && (
                              <Button variant="ghost" size="icon" title="Change cash account" onClick={() => { setAcctRun(r); setAcctId(r.hotelcashaccountid ?? 0) }}>
                                <Building2 className="h-4 w-4 text-indigo-600" />
                              </Button>
                            )}
                            {r.status !== "Cancelled" && Number(r.totalnetpay) > 0 && (
                              <Button variant="ghost" size="icon" title="Owner covers this payroll" onClick={() => openOwner(r)}>
                                <Coins className="h-4 w-4 text-amber-600" />
                              </Button>
                            )}
                            {r.status === "Cancelled" && (
                              <Button variant="ghost" size="icon" title="Delete" onClick={() => setDeleteTarget(r)}>
                                <Trash2 className="h-4 w-4 text-red-600" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filtered.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-slate-400">
                          No payroll runs found. Create one to get started.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  </table>
                </div>
                <DataPagination {...pg.paginationProps} variant="records" />
              </CardContent>
            </Card>
          )}

          {/* ========== NEW RUN DIALOG ========== */}
          <Dialog open={newOpen} onOpenChange={setNewOpen}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>New Payroll Run</DialogTitle>
                <DialogDescription>Create a new payroll period. You can add staff line items after creation.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <FormSection title="Period" color="indigo">
                  <FormField label="Period Start *">
                    <Input type="date" value={newForm.periodStart} onChange={(e) => setNewForm({ ...newForm, periodStart: e.target.value })} />
                  </FormField>
                  <FormField label="Period End *">
                    <Input type="date" value={newForm.periodEnd} onChange={(e) => setNewForm({ ...newForm, periodEnd: e.target.value })} />
                  </FormField>
                  <FormField label="Pay Date">
                    <Input type="date" value={newForm.payDate} onChange={(e) => setNewForm({ ...newForm, payDate: e.target.value })} />
                  </FormField>
                </FormSection>
                <FormSection title="Payment" color="amber" columns={1}>
                  <FormField label="Cash Account">
                    <Select
                      value={newForm.hotelCashAccountId ? String(newForm.hotelCashAccountId) : "none"}
                      onValueChange={(v) => setNewForm({ ...newForm, hotelCashAccountId: v === "none" ? 0 : Number(v) })}
                    >
                      <SelectTrigger><SelectValue placeholder="Select cash account" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">-- None --</SelectItem>
                        {cashAccounts.map((ca: any, idx: number) => (
                          <SelectItem key={ca.hotelCashAccountId ?? ca.hotelcashaccountid ?? `ca-${idx}`} value={String(ca.hotelCashAccountId ?? ca.hotelcashaccountid)}>
                            {ca.accountName ?? ca.accountname} ({ca.accountType ?? ca.accounttype})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                </FormSection>
                <FormSection title="Owner contribution (optional)" color="amber" columns={1}>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" checked={newForm.ownerCover}
                      onChange={(e) => setNewForm({ ...newForm, ownerCover: e.target.checked })} />
                    <span>The owner is putting in money to cover this payroll.
                      <span className="block text-xs text-slate-500">Recorded as an owner contribution into the cash account above, exactly as on Owner Money. Leave unticked and nothing changes.</span>
                    </span>
                  </label>
                  {newForm.ownerCover && (
                    <FormField label="Contribution amount *">
                      <NumberInput value={newForm.ownerAmount} onChange={(e) => setNewForm({ ...newForm, ownerAmount: Number(e.target.value) || 0 })} />
                    </FormField>
                  )}
                </FormSection>
                <FormSection title="Notes" color="slate" columns={1}>
                  <FormField label="Notes">
                    <Input value={newForm.notes} onChange={(e) => setNewForm({ ...newForm, notes: e.target.value })} placeholder="Optional notes" />
                  </FormField>
                </FormSection>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
                <Button onClick={handleCreateRun} disabled={newSaving} className="bg-violet-600 hover:bg-violet-700">
                  {newSaving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Create
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ========== DETAIL DIALOG ========== */}
          <Dialog open={detailOpen} onOpenChange={(v) => { setDetailOpen(v); if (!v) load() }}>
            <DialogContent className="sm:max-w-6xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>
                  Payroll Run: {detail?.run.periodstart?.slice(0, 10)} — {detail?.run.periodend?.slice(0, 10)}
                </DialogTitle>
                <DialogDescription>
                  Status: {detail?.run.status ?? "..."}
                </DialogDescription>
              </DialogHeader>

              {detailLoading ? (
                <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-violet-600" /></div>
              ) : detail ? (
                <div className="space-y-6">
                  {/* Summary cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <Card>
                      <CardContent className="p-4">
                        <p className="text-xs text-slate-500 mb-1">Gross Pay</p>
                        <p className="text-xl font-bold">{currency(detail.run.totalgrosspay)}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="p-4">
                        <p className="text-xs text-slate-500 mb-1">Deductions</p>
                        <p className="text-xl font-bold text-red-600">{currency(detail.run.totaldeductions)}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="p-4">
                        <p className="text-xs text-slate-500 mb-1">Net Pay</p>
                        <p className="text-xl font-bold text-green-700">{currency(detail.run.totalnetpay)}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="p-4">
                        <p className="text-xs text-slate-500 mb-1">Staff loan repayments</p>
                        <p className="text-xl font-bold text-violet-700">{currency(loanTotal(detail))}</p>
                        <p className="text-xs text-slate-500">
                          {detail.run.status === "Draft" ? "recorded when the run is approved"
                            : detail.run.status === "Cancelled" ? "reversed with the run"
                            : "recorded against the loans"}
                        </p>
                      </CardContent>
                    </Card>
                  </div>

                  {/* Items table */}
                  <Card>
                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm min-w-[520px]">
                        <thead className="bg-slate-50 border-b">
                          <tr>
                            <th className="text-left p-3">Staff</th>
                            <th className="text-right p-3">Basic</th>
                            <th className="text-right p-3">Daily</th>
                            <th className="text-right p-3">Commission</th>
                            <th className="text-right p-3">Bonus</th>
                            <th className="text-right p-3">Deductions</th>
                            <th className="text-right p-3">Net</th>
                            {detail.run.status === "Draft" && <th className="text-right p-3">Actions</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {detail.items.map((item, idx) => (
                            <tr key={item.hotelpayrollitemid ?? `item-${idx}`} className="border-b hover:bg-slate-50">
                              <td className="p-3 font-medium">
                                {item.staffname ?? `Staff #${item.hotelstaffid}`}
                                {item.staffrole && <span className="text-xs text-slate-500 ml-1">({item.staffrole})</span>}
                              </td>
                              <td className="p-3 text-right">{currency(item.basicpay)}</td>
                              <td className="p-3 text-right">{currency(item.dailywage)}</td>
                              <td className="p-3 text-right">{currency(item.commission)}</td>
                              <td className="p-3 text-right">{currency(item.bonus)}</td>
                              <td className="p-3 text-right">
                                {currency(item.deductions)}
                                {loanDeductionsFor(detail, item.hotelpayrollitemid).map((d) => (
                                  <div key={d.hotelPayrollDeductionId} className={`text-xs ${d.status === "Reversed" ? "text-slate-400 line-through" : "text-violet-700"}`}>
                                    {d.loanNumber} {currency(d.amount)}
                                  </div>
                                ))}
                              </td>
                              <td className="p-3 text-right font-semibold">{currency(item.netpay)}</td>
                              {detail.run.status === "Draft" && (
                                <td className="p-3 text-right whitespace-nowrap">
                                  <Button variant="ghost" size="icon" title="Edit line" onClick={() => startEditItem(item)}>
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                  <Button variant="ghost" size="icon" className="text-red-600" onClick={() => handleDeleteItem(item)}>
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </td>
                              )}
                            </tr>
                          ))}
                          {detail.items.length === 0 && (
                            <tr>
                              <td colSpan={detail.run.status === "Draft" ? 8 : 7} className="p-8 text-center text-slate-400">
                                No line items yet. Add staff below.
                              </td>
                            </tr>
                          )}
                        </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>

                  {/* Add item form (Draft only) */}
                  {detail.run.status === "Draft" && (
                    <>
                    {/* Quick actions — Add All / Add by Department */}
                    {(() => {
                      const remaining = staffList.filter((s: any) => !detail?.items?.some((it: any) => it.hotelstaffid === ((s as any).hotelStaffId ?? (s as any).hotelstaffid)))
                      if (remaining.length === 0 && detail.items.length > 0) return (
                        <div className="flex items-center gap-2 p-3 bg-emerald-50 rounded-lg border border-emerald-200">
                          <Check className="h-4 w-4 text-emerald-600" />
                          <span className="text-sm text-emerald-700">All {detail.items.length} active staff members have been added to this run.</span>
                        </div>
                      )
                      // Group remaining by department
                      const deptMap = new Map<string, number>()
                      remaining.forEach((s: any) => {
                        const dept = (s as any).department ?? (s as any).Department ?? "Other"
                        deptMap.set(dept, (deptMap.get(dept) ?? 0) + 1)
                      })
                      const departments = Array.from(deptMap.entries()).sort((a, b) => a[0].localeCompare(b[0]))

                      return remaining.length > 0 ? (
                        <div className="space-y-3">
                          {/* Add All */}
                          <div className="flex items-center gap-3 p-3 bg-violet-50 rounded-lg border border-violet-200">
                            <div className="flex-1 text-sm text-violet-700">
                              <strong>{remaining.length}</strong> staff member(s) not yet added to this run
                            </div>
                            <Button onClick={handleAddAllStaff} disabled={bulkAdding} variant="outline" className="border-violet-300 text-violet-700 hover:bg-violet-100">
                              {bulkAdding ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" /> Adding...</> : <><Users className="h-4 w-4 mr-1" /> Add All Staff</>}
                            </Button>
                          </div>
                          {/* Add by Department */}
                          {departments.length > 1 && (
                            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                              <div className="text-xs font-semibold text-slate-500 mb-2 flex items-center gap-1"><Building2 className="h-3 w-3" /> Add by Department</div>
                              <div className="flex flex-wrap gap-2">
                                {departments.map(([dept, count]) => (
                                  <Button key={dept} size="sm" variant="outline" disabled={bulkAdding} onClick={() => handleAddDepartment(dept)} className="text-xs">
                                    {dept} ({count})
                                  </Button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      ) : null
                    })()}
                    {/* Only show individual add form if there are staff left to add */}
                    {(editingItemId || staffList.filter((s: any) => !detail?.items?.some((it: any) => it.hotelstaffid === ((s as any).hotelStaffId ?? (s as any).hotelstaffid))).length > 0) && (
                    <>
                    <FormSection title={editingItemId ? `Edit line: ${detail.items.find((i) => i.hotelpayrollitemid === editingItemId)?.staffname ?? ""}` : "Add individual staff"} color="indigo" columns={3}>
                      <FormField label="Staff *">
                        <Select
                          value={itemForm.hotelStaffId ? String(itemForm.hotelStaffId) : "none"}
                          disabled={!!editingItemId}
                          onValueChange={(v) => {
                            const sid = v === "none" ? 0 : Number(v)
                            const s: any = staffList.find((st: any) => (st.hotelStaffId ?? st.hotelstaffid) === sid)
                            setItemForm({
                              ...itemForm,
                              hotelStaffId: sid,
                              basicPay: s?.salaryAmount ?? s?.salaryamount ?? s?.salary ?? 0,
                            })
                            loadLoanRows(sid, null)
                          }}
                        >
                          <SelectTrigger><SelectValue placeholder="Select staff" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">-- Select --</SelectItem>
                            {editingItemId && (
                              <SelectItem value={String(itemForm.hotelStaffId)}>
                                {detail.items.find((i) => i.hotelpayrollitemid === editingItemId)?.staffname ?? `Staff #${itemForm.hotelStaffId}`}
                              </SelectItem>
                            )}
                            {staffList
                              .filter((s: any) => !detail?.items?.some((it: any) => it.hotelstaffid === (s.hotelStaffId ?? s.hotelstaffid)))
                              .map((s: any) => (
                              <SelectItem key={s.hotelStaffId ?? s.hotelstaffid} value={String(s.hotelStaffId ?? s.hotelstaffid)}>
                                {s.firstName ?? s.firstname} {s.lastName ?? s.lastname} — {s.role ?? s.department ?? "Staff"}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FormField>
                      <FormField label="Basic Pay">
                        <NumberInput step="0.01" value={itemForm.basicPay} onChange={(e) => setItemForm({ ...itemForm, basicPay: Number(e.target.value) || 0 })} />
                      </FormField>
                      <FormField label="Daily Wage">
                        <NumberInput step="0.01" value={itemForm.dailyWage} onChange={(e) => setItemForm({ ...itemForm, dailyWage: Number(e.target.value) || 0 })} />
                      </FormField>
                      <FormField label="Commission">
                        <NumberInput step="0.01" value={itemForm.commission} onChange={(e) => setItemForm({ ...itemForm, commission: Number(e.target.value) || 0 })} />
                      </FormField>
                      <FormField label="Bonus">
                        <NumberInput step="0.01" value={itemForm.bonus} onChange={(e) => setItemForm({ ...itemForm, bonus: Number(e.target.value) || 0 })} />
                      </FormField>
                      <FormField label="Other deductions">
                        <NumberInput step="0.01" value={itemForm.deductions} onChange={(e) => setItemForm({ ...itemForm, deductions: Number(e.target.value) || 0 })} />
                      </FormField>
                      <FormField label="Payment Method">
                        <Select value={itemForm.paymentMethod} onValueChange={(v) => setItemForm({ ...itemForm, paymentMethod: v })}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {PAYMENT_METHODS.map((m) => (
                              <SelectItem key={m} value={m}>{m}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FormField>
                      <FormField label=" ">
                        <div className="flex gap-2">
                          <Button onClick={handleSaveItem} disabled={itemSaving} className="bg-violet-600 hover:bg-violet-700 flex-1">
                            {itemSaving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} {editingItemId ? "Update Line" : "Save Line"}
                          </Button>
                          {editingItemId && <Button variant="outline" onClick={resetItemForm}>Cancel</Button>}
                        </div>
                      </FormField>
                    </FormSection>

                    {/* Staff loan deductions for the chosen staff member */}
                    {itemForm.hotelStaffId > 0 && (loansLoading || loanRows.length > 0) && (
                      <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 space-y-2">
                        <div className="flex items-center gap-2 text-sm font-semibold text-violet-800">
                          <Coins className="h-4 w-4" /> Staff loan deductions
                          {loansLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        </div>
                        {loanRows.map((l, i) => (
                          <div key={l.loanId} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_10rem] sm:items-center">
                            <div className="text-sm">
                              <span className="font-mono font-semibold">{l.loanNumber}</span> · {hotelLoanTypeLabel(l.loanType)}
                              <span className="text-slate-600"> — owes {currency(l.outstanding)}</span>
                              {l.available < l.outstanding && <span className="text-amber-700"> ({currency(l.outstanding - l.available)} already on another draft run)</span>}
                              {l.suggested > 0 && <span className="text-slate-500"> · suggested {currency(l.suggested)}</span>}
                            </div>
                            <NumberInput step="0.01" min={0} max={l.available} value={l.amount}
                              onChange={(e) => {
                                const v = Number(e.target.value) || 0
                                setLoanRows((rows) => rows.map((r, j) => (j === i ? { ...r, amount: v } : r)))
                              }} />
                          </div>
                        ))}
                        <p className="text-xs text-violet-800">
                          Deducted from net pay; nothing leaves the cash account for it. The loan balance falls when this run is approved.
                          Set 0 to skip a loan this period.
                        </p>
                        {(() => {
                          const gross = itemForm.basicPay + itemForm.dailyWage + itemForm.commission + itemForm.bonus
                          const loanAmt = loanRows.reduce((s, l) => s + (l.amount || 0), 0)
                          const net = gross - itemForm.deductions - loanAmt
                          return (
                            <p className={`text-sm font-medium ${net < 0 ? "text-red-600" : "text-slate-700"}`}>
                              Net pay for this line: {currency(net)}{net < 0 ? " — deductions are more than the pay" : ""}
                            </p>
                          )
                        })()}
                      </div>
                    )}
                    </>
                    )}
                    </>
                  )}

                  {detail.run.status === "Draft" && detail.items.length > 0 && (
                    <div className="flex justify-end border-t pt-4">
                      <Button className="bg-blue-600 text-white hover:bg-blue-700"
                        onClick={() => { const r = detail.run; setDetailOpen(false); openPay(r, "approve") }}>
                        <Check className="h-4 w-4 mr-2" />Approve payroll
                      </Button>
                    </div>
                  )}

                  {/* Audit info */}
                  <div className="text-xs text-slate-500 space-y-1 border-t pt-4">
                    {detail.run.createdby && <p>Created by: {detail.run.createdby} on {fmtInstant(detail.run.createdat)}</p>}
                    {detail.run.approvedby && <p>Approved by: {detail.run.approvedby} on {fmtInstant(detail.run.approvedat)}</p>}
                    {detail.run.paidby && <p>Paid by: {detail.run.paidby} on {fmtInstant(detail.run.paidat)}</p>}
                    {detail.run.cancelledby && <p>Cancelled by: {detail.run.cancelledby} — Reason: {detail.run.cancelreason ?? "N/A"}</p>}
                  </div>
                </div>
              ) : null}
            </DialogContent>
          </Dialog>

          {/* ========== 625. APPROVE (PAY NOW / LATER) OR MARK PAID ========== */}
          <Dialog open={!!payDlg} onOpenChange={(v) => { if (!v) setPayDlg(null) }}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>{payDlg?.mode === "approve" ? "Approve payroll" : "Mark paid"}</DialogTitle>
                <DialogDescription>
                  {payDlg ? `${payDlg.run.periodstart?.slice(0, 10)} — ${payDlg.run.periodend?.slice(0, 10)} · Net ${currency(payDlg.run.totalnetpay)}` : ""}
                </DialogDescription>
              </DialogHeader>
              {payDlg && (() => {
                const paying = payDlg.mode === "pay" || payNow
                const acct = cashAccounts.find((a) => a.hotelCashAccountId === payAccountId)
                const short = paying && acct && Number(acct.currentBalance) < Number(payDlg.run.totalnetpay)
                return (
                  <div className="space-y-4">
                    {payDlg.mode === "approve" && (
                      <div className="grid gap-2">
                        {[{ v: true, t: "Approve and pay now", d: "Approves the payroll and takes the net pay from the account in one step." },
                          { v: false, t: "Approve, pay later", d: "Approves only. Use Mark paid when the money goes out." }].map((o) => (
                          <label key={String(o.v)} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${payNow === o.v ? "border-violet-500 bg-violet-50" : "border-slate-200"}`}>
                            <input type="radio" className="mt-1" checked={payNow === o.v} onChange={() => setPayNow(o.v)} />
                            <span><span className="font-medium">{o.t}</span><span className="block text-xs text-slate-500">{o.d}</span></span>
                          </label>
                        ))}
                      </div>
                    )}
                    {paying && (
                      <FormField label="Pay date *">
                        <div className="flex gap-2">
                          <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                          <Button type="button" variant="outline" onClick={() => setPayDate(today())}>Today</Button>
                        </div>
                      </FormField>
                    )}
                    <FormField label={paying ? "Pay from cash account" : "Cash account (paid from)"}>
                      <Select value={String(payAccountId)} onValueChange={(v) => setPayAccountId(Number(v))}>
                        <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="0">— The hotel&apos;s Payroll account —</SelectItem>
                          {cashAccounts.filter((a) => a.isActive !== false).map((a) => (
                        <SelectItem key={a.hotelCashAccountId} value={String(a.hotelCashAccountId)}>{a.accountName} · {currency(a.currentBalance)}</SelectItem>
                      ))}
                        </SelectContent>
                      </Select>
                    </FormField>
                    {short && (
                      <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                        {acct!.accountName} has {currency(acct!.currentBalance)}, less than {currency(payDlg.run.totalnetpay)}. Paying will take it below zero unless the owner puts money in first.
                        <Button type="button" size="sm" variant="link" className="h-auto p-0 pl-1 text-xs" onClick={() => { const r = { ...payDlg.run, hotelcashaccountid: payAccountId }; setPayDlg(null); openOwner(r) }}>Record owner contribution</Button>
                      </div>
                    )}
                  </div>
                )
              })()}
              <DialogFooter>
                <Button variant="outline" onClick={() => setPayDlg(null)}>Cancel</Button>
                <Button onClick={confirmPay} disabled={payBusy} className="bg-violet-600 hover:bg-violet-700">
                  {payBusy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                  {payDlg?.mode === "pay" ? "Mark paid" : payNow ? "Approve and pay" : "Approve"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ========== 625. CHANGE CASH ACCOUNT ========== */}
          <Dialog open={!!acctRun} onOpenChange={(v) => { if (!v) setAcctRun(null) }}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Change cash account</DialogTitle>
                <DialogDescription>The account this payroll will be paid from. No money moves until it is paid.</DialogDescription>
              </DialogHeader>
              <FormField label="Cash account (paid from)">
                <Select value={String(acctId)} onValueChange={(v) => setAcctId(Number(v))}>
                  <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">— None (use the hotel&apos;s Payroll account) —</SelectItem>
                    {cashAccounts.filter((a) => a.isActive !== false).map((a) => (
                        <SelectItem key={a.hotelCashAccountId} value={String(a.hotelCashAccountId)}>{a.accountName} · {currency(a.currentBalance)}</SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </FormField>
              <DialogFooter>
                <Button variant="outline" onClick={() => setAcctRun(null)}>Cancel</Button>
                <Button onClick={confirmAccount} className="bg-violet-600 hover:bg-violet-700">Save</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ========== 625. OWNER COVERS THIS PAYROLL ========== */}
          <Dialog open={!!ownerRun} onOpenChange={(v) => { if (!v) setOwnerRun(null) }}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Owner covers this payroll</DialogTitle>
                <DialogDescription>Records an owner contribution into the cash account, exactly as on Owner Money. The payroll itself does not change.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <FormField label="Amount *"><NumberInput value={ownerForm.amount} onChange={(e) => setOwnerForm((f) => ({ ...f, amount: Number(e.target.value) || 0 }))} /></FormField>
                <FormField label="Into cash account *">
                  <Select value={String(ownerForm.accountId)} onValueChange={(v) => setOwnerForm((f) => ({ ...f, accountId: Number(v) }))}>
                    <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">— Select —</SelectItem>
                      {cashAccounts.filter((a) => a.isActive !== false).map((a) => (
                        <SelectItem key={a.hotelCashAccountId} value={String(a.hotelCashAccountId)}>{a.accountName} · {currency(a.currentBalance)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="Date">
                  <div className="flex gap-2">
                    <Input type="date" value={ownerForm.date} onChange={(e) => setOwnerForm((f) => ({ ...f, date: e.target.value }))} />
                    <Button type="button" variant="outline" onClick={() => setOwnerForm((f) => ({ ...f, date: today() }))}>Today</Button>
                  </div>
                </FormField>
                <FormField label="Owner name"><Input value={ownerForm.ownerName} onChange={(e) => setOwnerForm((f) => ({ ...f, ownerName: e.target.value }))} /></FormField>
                <FormField label="Notes"><Input value={ownerForm.notes} onChange={(e) => setOwnerForm((f) => ({ ...f, notes: e.target.value }))} /></FormField>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOwnerRun(null)}>Cancel</Button>
                <Button onClick={confirmOwner} disabled={ownerBusy} className="bg-violet-600 hover:bg-violet-700">
                  {ownerBusy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Record contribution
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ========== CANCEL DIALOG ========== */}
          <PromptDialog
            open={!!cancelTarget}
            onOpenChange={(v) => { if (!v) setCancelTarget(null) }}
            title="Cancel Payroll Run"
            options={CANCEL_REASONS}
            description={`Cancel run for period ${cancelTarget?.periodstart?.slice(0, 10)} — ${cancelTarget?.periodend?.slice(0, 10)}? Any staff loan repayments it recorded are reversed.`}
            label="Reason (optional)"
            placeholder="e.g. Duplicate run, incorrect period"
            allowEmpty
            confirmLabel="Cancel Run"
            confirmVariant="destructive"
            onSubmit={async (reason) => {
              if (!cancelTarget) return
              await cancelHotelPayrollRun(cancelTarget.hotelpayrollrunid, reason || undefined)
              toast({ title: "Payroll run cancelled" })
              setCancelTarget(null)
              await load()
              if (detail && detail.run.hotelpayrollrunid === cancelTarget.hotelpayrollrunid) {
                const d = await getHotelPayrollRun(cancelTarget.hotelpayrollrunid)
                setDetail(d)
              }
            }}
          />

          {/* ========== REOPEN DIALOG ========== */}
          <PromptDialog
            open={!!reopenTarget}
            onOpenChange={(v) => { if (!v) setReopenTarget(null) }}
            title="Reopen Payroll Run"
            options={REOPEN_REASONS}
            description="The run goes back to Draft so its lines can be corrected. Any staff loan repayments it recorded are reversed, and come back when it is approved again."
            label="Reason"
            placeholder="e.g. Wrong bonus for one staff member"
            confirmLabel="Reopen"
            onSubmit={async (reason) => {
              if (!reopenTarget) return
              try {
                await reopenHotelPayrollRun(reopenTarget.hotelpayrollrunid, reason)
                toast({ title: "Payroll run reopened" })
                const id = reopenTarget.hotelpayrollrunid
                setReopenTarget(null)
                await load()
                if (detail && detail.run.hotelpayrollrunid === id) setDetail(await getHotelPayrollRun(id))
              } catch (e: any) {
                toast({ title: "Reopen failed", description: e?.message, variant: "destructive" })
              }
            }}
          />

          {/* ========== DELETE DIALOG ========== */}
          <ConfirmDeleteDialog
            open={!!deleteTarget}
            onOpenChange={(v) => { if (!v) setDeleteTarget(null) }}
            title="Delete Payroll Run?"
            itemLabel={deleteTarget ? `${deleteTarget.periodstart?.slice(0, 10)} — ${deleteTarget.periodend?.slice(0, 10)}` : ""}
            onConfirm={async () => {
              if (!deleteTarget) return
              await deleteHotelPayrollRun(deleteTarget.hotelpayrollrunid)
            }}
            onSuccess={() => { setDeleteTarget(null); load() }}
            successTitle="Payroll run deleted"
          />
        </main>
      </div>
    </div>
  )
}
