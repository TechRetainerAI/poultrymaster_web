"use client"

// Livestock Payroll -- poultry's page (app/poultry-payroll), on livestock's
// payrolls (597): runs Draft -> Approved -> Paid (Reopen, Cancel, Delete a
// draft, Reverse a paid run); New payroll run (blank or from a template), then
// Staff lines with poultry's "Add a line" form, net pay preview, the advances
// the worker owes and the deductions breakdown; Templates as cards.

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import {
  Banknote, CalendarPlus, CheckCircle2, Coins, Copy, Eye, HandCoins, Loader2, Pencil, PiggyBank, Plus, RotateCcw, Trash2, Undo2, Users, Wallet, XCircle,
} from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ReasonSelect } from "@/components/ui/reason-select"
import { CANCEL_REASONS, REOPEN_REASONS, REVERSAL_REASONS } from "@/lib/reversal-reasons"
import { usePagination } from "@/hooks/use-pagination"
import { usePermissions } from "@/hooks/use-permissions"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import {
  cancelPayroll, recordOwnerMoney, setPayrollAccount, deletePayTemplate, deletePayroll, getPayroll, listCashAccounts, listEmployeeLoans, listPayTemplates,
  listPayrolls, listStaff, payrollFromTemplate, reopenPayroll, reversePayroll, savePayTemplate, savePayroll,
  type CashAccount, type EmployeeLoan, type PayTemplate, type Payroll, type PayrollLine, type PayrollLineInput, type Staff,
} from "@/lib/api/livestock"
import { PAY_METHODS, PayrollLinesEditor, payLineDeductions, payLineGross, payLineNet } from "@/components/livestock/payroll-lines-editor"
import { PayDialog } from "@/components/livestock/payroll-dialogs"
import { LivestockPayrollDeductionsDialog, type LivestockDeductionsChange } from "@/components/livestock/payroll-deductions-dialog"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const monthStart = () => todayIso().slice(0, 8) + "01"
const monthEnd = () => { const d = new Date(); const e = new Date(d.getFullYear(), d.getMonth() + 1, 0); return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, "0")}-${String(e.getDate()).padStart(2, "0")}` }
const STATUS_STYLE: Record<string, string> = {
  Draft: "bg-slate-100 text-slate-700",
  Approved: "bg-blue-100 text-blue-700",
  Paid: "bg-green-100 text-green-700",
  Cancelled: "bg-rose-100 text-rose-700",
  Reversed: "bg-amber-100 text-amber-700",
}

/** A saved line, as the save call takes it. */
const toInput = (l: PayrollLine): PayrollLineInput => ({
  staffId: l.staffId, basic: l.basic, days: l.days, dailyRate: l.dailyRate, commission: l.commission, bonus: l.bonus,
  deductionItems: l.deductionItems ?? [], loanRepayment: l.loanRepayment, loanId: l.loanId ?? null, keepCredit: l.keepCredit,
  method: l.method, notes: l.notes,
})
/** What payroll takes off for one advance: only those repaid by payroll, never more than is left. */
const payrollDeductionFor = (e: EmployeeLoan) =>
  e.status === "Active" && (e.repaymentMethod === "Payroll" || e.repaymentMethod === "Both") ? Math.min(e.defaultDeduction ?? 0, e.outstanding) : 0

type LineForm = { staffId: number; basic: number; days: number; dailyRate: number; commission: number; bonus: number; other: number; loanRepayment: number; keepCredit: number; method: string; notes: string }
const blankLine = (): LineForm => ({ staffId: 0, basic: 0, days: 0, dailyRate: 0, commission: 0, bonus: 0, other: 0, loanRepayment: 0, keepCredit: 0, method: "Cash", notes: "" })

export default function LivestockPayrollPage() {
  const router = useRouter()
  const gh = useFmt()
  const logout = useLogout()
  const { toast } = useToast()
  const { can } = usePermissions()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const canCreate = can("livestock.payroll.create")
  const canApprove = can("livestock.payroll.approve") || canCreate
  const canReverse = can("livestock.payroll.reverse") || can("livestock.payroll.delete") || canCreate

  const [runs, setRuns] = useState<Payroll[]>([])
  const [templates, setTemplates] = useState<PayTemplate[]>([])
  const [staff, setStaff] = useState<Staff[]>([])
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  const [loans, setLoans] = useState<EmployeeLoan[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState("all")
  const [tab, setTab] = useState<"runs" | "templates">("runs")

  const visible = useMemo(() => statusFilter === "all" ? runs : runs.filter((r) => r.status === statusFilter), [runs, statusFilter])
  const pg = usePagination(visible)

  // New payroll run
  const [open, setOpen] = useState(false)
  const blankForm = () => ({ templateId: 0, periodStart: monthStart(), periodEnd: monthEnd(), accountId: 0, notes: "", ownerCover: false, ownerAmount: 0 })
  const [form, setForm] = useState(blankForm())
  const [saving, setSaving] = useState(false)

  // Staff lines
  const [itemsRun, setItemsRun] = useState<Payroll | null>(null)
  const [itemForm, setItemForm] = useState<LineForm>(blankLine())
  const [editingLineId, setEditingLineId] = useState<number | null>(null)
  const [itemSaving, setItemSaving] = useState(false)
  const [deductionsFor, setDeductionsFor] = useState<PayrollLine | null>(null)
  const itemFormRef = useRef<HTMLDivElement>(null)

  // Mark paid / reason / delete / templates
  // 623. Approve (pay now / later) or Mark paid -- one dialog.
  const [payDlg, setPayDlg] = useState<{ run: Payroll; mode: "approve" | "pay" } | null>(null)
  // 623. Change the paid-from account before payment.
  const [acctRun, setAcctRun] = useState<Payroll | null>(null)
  const [acctId, setAcctId] = useState(0)
  // 623. Owner contribution to cover a payroll -- the same record Owner Money makes.
  const [ownerRun, setOwnerRun] = useState<Payroll | null>(null)
  const [ownerForm, setOwnerForm] = useState({ amount: 0, accountId: 0, date: todayIso(), ownerName: "", notes: "" })
  const [ownerBusy, setOwnerBusy] = useState(false)
  function openOwner(run: Payroll, accountId?: number | null) {
    setOwnerRun(run)
    setOwnerForm({ amount: run.net, accountId: accountId ?? run.accountId ?? 0, date: todayIso(), ownerName: "",
      notes: `To cover payroll ${run.runNumber} (${run.periodStart.split("T")[0]} → ${run.periodEnd.split("T")[0]})` })
  }
  const ownerCover = (runNumber: string, amount: number, accountId: number, date: string, ownerName: string, notes: string) =>
    recordOwnerMoney({ date, direction: "In", amount, accountId, ownerName: ownerName.trim() || null, method: null,
      reference: `Payroll ${runNumber}`, notes: notes.trim() || `To cover payroll ${runNumber}` })
  const [reasonDlg, setReasonDlg] = useState<{ run: Payroll; kind: "cancel" | "reopen" | "reverse" } | null>(null)
  const [reason, setReason] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<Payroll | null>(null)
  const [tplEditing, setTplEditing] = useState<PayTemplate | "new" | null>(null)
  const [tplDelete, setTplDelete] = useState<PayTemplate | null>(null)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Livestock") { router.replace("/dashboard"); return }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType])

  async function load() {
    setLoading(true)
    try {
      const [r, t, s, a, l] = await Promise.all([
        listPayrolls(), listPayTemplates().catch(() => [] as PayTemplate[]), listStaff(true),
        listCashAccounts(), listEmployeeLoans().catch(() => [] as EmployeeLoan[]),
      ])
      setRuns(r); setTemplates(t); setStaff(s); setAccounts(a); setLoans(l)
    } catch (e: any) { toast({ title: "Could not load payroll", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }

  function pickTemplate(templateId: number, t?: PayTemplate) {
    const tpl = t ?? templates.find((x) => x.templateId === templateId)
    if (!tpl) { setForm((f) => ({ ...f, templateId: 0 })); return }
    setForm((f) => ({ ...f, templateId: tpl.templateId, accountId: tpl.accountId ?? f.accountId }))
  }
  function startFromTemplate(t: PayTemplate) { setForm(blankForm()); pickTemplate(t.templateId, t); setTab("runs"); setOpen(true) }

  async function createRun() {
    if (form.ownerCover) {
      if (!(form.ownerAmount > 0)) return toast({ title: "Enter the owner contribution amount", variant: "destructive" })
      if (!form.accountId) return toast({ title: "Pick the cash account the owner's money goes into", variant: "destructive" })
    }
    setSaving(true)
    try {
      let run: Payroll
      if (form.templateId) {
        run = await payrollFromTemplate(form.templateId, form.periodStart, form.periodEnd)
        if ((form.accountId || null) !== run.accountId || form.notes.trim()) {
          run = await savePayroll({ periodStart: run.periodStart, periodEnd: run.periodEnd, accountId: form.accountId || null,
            notes: form.notes.trim() || run.notes, lines: run.lines.map(toInput) }, run.payrollId)
        }
        toast({ title: `Payroll run created with ${run.lines.length} staff`, description: "Review the lines (change anything different this period), then approve." })
      } else {
        run = await savePayroll({ periodStart: form.periodStart, periodEnd: form.periodEnd, accountId: form.accountId || null, notes: form.notes.trim() || null, lines: [] })
        toast({ title: "Payroll run created" })
      }
      // 623. The run stays even if the contribution fails.
      if (form.ownerCover) {
        try {
          await ownerCover(run.runNumber, form.ownerAmount, form.accountId, todayIso(), "", form.notes)
          toast({ title: "Owner contribution recorded", description: `${gh(form.ownerAmount)} into the payroll's cash account. It shows on Owner Money.` })
        } catch (e: any) { toast({ title: "Payroll created, but the owner contribution failed", description: e?.message, variant: "destructive" }) }
      }
      setOpen(false); setForm(blankForm())
      await load()
      await openItems(run)
    } catch (e: any) { toast({ title: "Could not create run", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const isEditable = (status?: string) => status === "Draft"

  async function openItems(run: Payroll) {
    try { setItemsRun(await getPayroll(run.payrollId)); resetItemForm() }
    catch (e: any) { toast({ title: "Could not open run", description: e?.message, variant: "destructive" }) }
  }
  /** Saves the run with its lines changed, and shows the result. */
  async function saveLines(lines: PayrollLineInput[]) {
    if (!itemsRun) return
    await savePayroll({ periodStart: itemsRun.periodStart, periodEnd: itemsRun.periodEnd, accountId: itemsRun.accountId,
      notes: itemsRun.notes, lines }, itemsRun.payrollId)
    const full = await getPayroll(itemsRun.payrollId)
    setItemsRun(full)
    setRuns((prev) => prev.map((r) => (r.payrollId === full.payrollId ? full : r)))
  }

  /** Advances the worker in the form still owes. */
  const staffLoans = useMemo(() => loans.filter((l) => l.staffId === itemForm.staffId && l.status === "Active" && l.outstanding > 0), [loans, itemForm.staffId])

  function resetItemForm() { setItemForm(blankLine()); setEditingLineId(null) }
  function prefillFromStaff(staffId: number) {
    const existing = (itemsRun?.lines ?? []).find((l) => l.staffId === staffId)
    if (existing) { startEditItem(existing); return }
    const s = staff.find((x) => x.staffId === staffId)
    const advances = loans.filter((l) => l.staffId === staffId).reduce((t, l) => t + payrollDeductionFor(l), 0)
    setItemForm({ ...blankLine(), staffId,
      basic: s?.payType === "Monthly" ? s.payRate : 0, dailyRate: s?.payType === "Daily" ? s.payRate : 0, loanRepayment: advances })
  }
  function startEditItem(l: PayrollLine) {
    setEditingLineId(l.lineId)
    setItemForm({ staffId: l.staffId, basic: Number(l.basic) || 0, days: Number(l.days) || 0, dailyRate: Number(l.dailyRate) || 0,
      commission: Number(l.commission) || 0, bonus: Number(l.bonus) || 0, other: payLineDeductions(l), loanRepayment: Number(l.loanRepayment) || 0,
      keepCredit: Number(l.keepCredit) || 0, method: l.method || "Cash", notes: l.notes ?? "" })
    itemFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  async function addItem() {
    if (!itemsRun) return
    if (!itemForm.staffId) return toast({ title: "Pick a staff member", variant: "destructive" })
    setItemSaving(true)
    try {
      const current = itemsRun.lines.find((l) => l.staffId === itemForm.staffId)
      // The typed Other deductions replaces the itemised breakdown only when it was changed.
      const items = current && Math.abs(payLineDeductions(current) - itemForm.other) < 0.005
        ? current.deductionItems
        : itemForm.other > 0 ? [{ description: "Other deductions", amount: itemForm.other }] : []
      const line: PayrollLineInput = {
        staffId: itemForm.staffId, basic: itemForm.basic, days: itemForm.days || null, dailyRate: itemForm.dailyRate || null,
        commission: itemForm.commission, bonus: itemForm.bonus, deductionItems: items, loanRepayment: itemForm.loanRepayment,
        loanId: current?.loanId ?? null, keepCredit: itemForm.keepCredit, method: itemForm.method, notes: itemForm.notes.trim() || null,
      }
      // Same order as before: an edited line stays where it was.
      const lines = current
        ? itemsRun.lines.map((l) => (l.staffId === itemForm.staffId ? line : toInput(l)))
        : [...itemsRun.lines.map(toInput), line]
      const wasEditing = editingLineId != null
      await saveLines(lines)
      const who = staff.find((s) => s.staffId === itemForm.staffId)
      resetItemForm()
      if (line.keepCredit > 0) toast({ title: wasEditing ? "Line updated" : "Line added", description: `${gh(line.keepCredit)} will be kept for ${who?.name ?? "this worker"} as employee credit when the payroll is paid.` })
      else if (line.loanRepayment > 0 && !wasEditing) toast({ title: "Line added", description: `${gh(line.loanRepayment)} advance repayment on the line. Nothing is repaid until the payroll is paid.` })
      else toast({ title: wasEditing ? "Line updated" : "Line added" })
    } catch (e: any) { toast({ title: "Could not save line", description: e?.message, variant: "destructive" }) }
    finally { setItemSaving(false) }
  }
  async function removeItem(lineId: number) {
    if (!itemsRun) return
    try {
      await saveLines(itemsRun.lines.filter((l) => l.lineId !== lineId).map(toInput))
      if (editingLineId === lineId) resetItemForm()
    } catch (e: any) { toast({ title: "Could not remove line", description: e?.message, variant: "destructive" }) }
  }
  async function saveDeductions(lineId: number, c: LivestockDeductionsChange) {
    if (!itemsRun) return
    try {
      await saveLines(itemsRun.lines.map((l) => (l.lineId === lineId ? { ...toInput(l), ...c } : toInput(l))))
      toast({ title: "Deductions saved" })
    } catch (e: any) { toast({ title: "Could not save deductions", description: e?.message, variant: "destructive" }); throw e }
  }

  async function confirmAccount() {
    if (!acctRun) return
    try { await setPayrollAccount(acctRun.payrollId, acctId || null); toast({ title: "Cash account changed" }); setAcctRun(null); await load() }
    catch (e: any) { toast({ title: "Could not change the cash account", description: e?.message, variant: "destructive" }) }
  }
  async function confirmOwner() {
    if (!ownerRun) return
    if (!(ownerForm.amount > 0)) return toast({ title: "Enter an amount", variant: "destructive" })
    if (!ownerForm.accountId) return toast({ title: "Pick the cash account the money goes into", variant: "destructive" })
    setOwnerBusy(true)
    try {
      await ownerCover(ownerRun.runNumber, ownerForm.amount, ownerForm.accountId, ownerForm.date, ownerForm.ownerName, ownerForm.notes)
      toast({ title: "Owner contribution recorded", description: `${gh(ownerForm.amount)} added to the cash account. It shows on Owner Money.` })
      setOwnerRun(null); await load()
    } catch (e: any) { toast({ title: "Could not record the contribution", description: e?.message, variant: "destructive" }) }
    finally { setOwnerBusy(false) }
  }
  async function confirmReason() {
    if (!reasonDlg) return
    if (!reason.trim()) return toast({ title: "A reason is required", variant: "destructive" })
    try {
      const id = reasonDlg.run.payrollId
      if (reasonDlg.kind === "cancel") { await cancelPayroll(id, reason); toast({ title: "Run cancelled" }) }
      else if (reasonDlg.kind === "reopen") { await reopenPayroll(id, reason); toast({ title: "Run reopened", description: "It is a Draft again: change the lines, then approve." }) }
      else { await reversePayroll(id, reason); toast({ title: "Run reversed", description: "The pay came back into the account; advance repayments and kept credit were undone." }) }
      setReasonDlg(null); setReason(""); await load()
    } catch (e: any) { toast({ title: "Action failed", description: e?.message, variant: "destructive" }) }
  }

  const totalNetPaid = runs.filter((r) => r.status === "Paid").reduce((s, r) => s + r.net, 0)
  const lineDaily = (l: { days: number | null; dailyRate: number | null }) => (Number(l.days) || 0) * (Number(l.dailyRate) || 0)
  const lineDeduct = (l: PayrollLine) => payLineDeductions(l) + (Number(l.loanRepayment) || 0) + (Number(l.keepCredit) || 0)

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <Banknote className="h-6 w-6 text-amber-700" /> Payroll
            </h1>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" asChild>
                <Link href="/livestock-employee-loans"><HandCoins className="h-4 w-4 mr-1" /> Employee Loans &amp; Advances</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href="/livestock-employee-credit"><PiggyBank className="h-4 w-4 mr-1" /> Employee Credit</Link>
              </Button>
              {canCreate && <Button className="bg-amber-700 hover:bg-amber-800" onClick={() => { setForm(blankForm()); setOpen(true) }}><Plus className="h-4 w-4 mr-1" /> New payroll run</Button>}
            </div>
          </div>

          <div className="mb-3 grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Total runs</div><div className="text-xl font-semibold">{runs.length}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Draft</div><div className="text-xl font-semibold">{runs.filter((r) => r.status === "Draft").length}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Approved</div><div className="text-xl font-semibold">{runs.filter((r) => r.status === "Approved").length}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Total net paid</div><div className="text-xl font-semibold tabular-nums text-green-700">{gh(totalNetPaid)}</div></CardContent></Card>
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as "runs" | "templates")}>
            <TabsList className="mb-3">
              <TabsTrigger value="runs">Payroll runs</TabsTrigger>
              <TabsTrigger value="templates">Templates{templates.length > 0 ? ` (${templates.length})` : ""}</TabsTrigger>
            </TabsList>

            <TabsContent value="templates">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-slate-600 max-w-2xl">
                    Set up your standard payroll once — staff, pay and fixed deductions. Each pay period, create the run from the
                    template, adjust anything that changed this time, then approve. Editing a template only affects future runs.
                  </p>
                  {canCreate && <Button className="bg-amber-700 hover:bg-amber-800" onClick={() => setTplEditing("new")}><Plus className="h-4 w-4 mr-1" /> New template</Button>}
                </div>
                {templates.length === 0 ? (
                  <Card><CardContent className="p-8 text-center text-slate-500">
                    <Copy className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                    No payroll templates yet. Create one with your regular staff and their pay, then use it every period.
                  </CardContent></Card>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {templates.map((t) => {
                      const gross = t.lines.reduce((s, l) => s + payLineGross(l), 0)
                      const net = t.lines.reduce((s, l) => s + payLineNet(l), 0)
                      return (
                        <Card key={t.templateId}>
                          <CardContent className="p-4 space-y-3">
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 break-words">{t.name}</div>
                              <div className="text-xs text-slate-500">{t.staffCount} staff · {t.accountName ?? "No cash account"}</div>
                            </div>
                            <div className="grid grid-cols-3 gap-2 text-sm">
                              <div><div className="text-[11px] text-slate-500">Gross</div><div className="font-medium tabular-nums">{gh(gross)}</div></div>
                              <div><div className="text-[11px] text-slate-500">Deductions</div><div className="font-medium tabular-nums">{gh(gross - net)}</div></div>
                              <div><div className="text-[11px] text-slate-500">Net</div><div className="font-semibold tabular-nums text-green-700">{gh(net)}</div></div>
                            </div>
                            <div className="text-xs text-slate-500">{t.lastUsed ? `Last used ${formatDateShort(t.lastUsed)}` : "Not used yet"}</div>
                            {canCreate && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                <Button size="sm" className="bg-amber-700 hover:bg-amber-800" onClick={() => startFromTemplate(t)}><CalendarPlus className="h-4 w-4 mr-1" /> Create run</Button>
                                <Button size="sm" variant="outline" onClick={() => setTplEditing(t)}><Pencil className="h-4 w-4 mr-1" /> Edit</Button>
                                <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setTplDelete(t)}><Trash2 className="h-4 w-4 mr-1" /> Delete</Button>
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                )}
              </div>
            </TabsContent>

            <TabsContent value="runs">
              <div className="mb-3 flex items-center gap-2">
                <span className="text-sm text-slate-600">Status</span>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    {["Draft", "Approved", "Paid", "Cancelled", "Reversed"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <Card>
                <CardContent className="p-0">
                  {loading ? (
                    <div className="p-6 text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
                  ) : runs.length === 0 ? (
                    <div className="p-8 text-center text-slate-500">No payroll runs yet. Create one to start paying staff.</div>
                  ) : (
                    <MobileCardList
                      defaultOpen
                      striped
                      stripeAccent="amber"
                      items={pg.pageItems}
                      pagination={pg.paginationProps}
                      getKey={(r) => r.payrollId}
                      primary={(r) => `${r.periodStart.split("T")[0]} → ${r.periodEnd.split("T")[0]}`}
                      secondary={(r) => (<><span>{r.runNumber} · {r.accountName ?? "No cash account"}</span><Badge className={STATUS_STYLE[r.status] ?? ""}>{r.status}</Badge></>)}
                      highlights={(r) => [
                        { label: "Net pay", value: gh(r.net), accent: "blue" },
                        { label: "Deductions", value: gh(r.deductions + r.loanRepayments + r.keptAsCredit), accent: "rose" },
                      ]}
                      details={(r) => [
                        { label: "Period", value: `${formatDateShort(r.periodStart)} → ${formatDateShort(r.periodEnd)}` },
                        { label: "Gross", value: gh(r.gross) },
                        { label: "Staff", value: String(r.staffCount) },
                        { label: "Pay date", value: r.payDate ? formatDateShort(r.payDate) : "—" },
                        { label: "Cash account", value: r.accountName ?? "—" },
                        { label: "Status", value: r.status },
                      ]}
                      actions={(r) => renderActions(r, true)}
                      desktopTable={
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Period</TableHead>
                                <TableHead className="text-right">Gross</TableHead>
                                <TableHead className="text-right">Deductions</TableHead>
                                <TableHead className="text-right">Net</TableHead>
                                <TableHead>Pay date</TableHead>
                                <TableHead>Cash account</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">Actions</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {pg.pageItems.map((r) => (
                                <TableRow key={r.payrollId}>
                                  <TableCell className="whitespace-nowrap font-medium">
                                    {formatDateShort(r.periodStart)} → {formatDateShort(r.periodEnd)}
                                    <div className="text-xs font-normal text-slate-500">{r.runNumber} · {r.staffCount} staff{r.templateName ? ` · ${r.templateName}` : ""}</div>
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(r.gross)}</TableCell>
                                  <TableCell className="text-right tabular-nums">{gh(r.deductions + r.loanRepayments + r.keptAsCredit)}</TableCell>
                                  <TableCell className="text-right tabular-nums font-semibold">{gh(r.net)}</TableCell>
                                  <TableCell className="whitespace-nowrap">{r.payDate ? formatDateShort(r.payDate) : "—"}</TableCell>
                                  <TableCell>{r.accountName ?? "—"}</TableCell>
                                  <TableCell><Badge className={STATUS_STYLE[r.status] ?? ""}>{r.status}</Badge></TableCell>
                                  <TableCell className="text-right whitespace-nowrap">{renderActions(r, false)}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      }
                    />
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </main>
      </div>

      {/* New payroll run */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Banknote className="w-5 h-5 text-amber-700" /> New payroll run</DialogTitle>
            <DialogDescription>
              {form.templateId ? "Created as a Draft with the template's staff and pay. You can still change any line before approving." : "Create a Draft run, then add staff lines and their deductions"}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <FormSection title="Start from" color="green" columns={1}>
              <FormField label="Payroll template">
                <Select value={String(form.templateId)} onValueChange={(v) => pickTemplate(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Blank run (add staff one by one)</SelectItem>
                    {templates.map((t) => (
                      <SelectItem key={t.templateId} value={String(t.templateId)}>
                        {t.name} · {t.staffCount} staff · {gh(t.lines.reduce((s, l) => s + payLineNet(l), 0))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              {templates.length === 0 && (
                <p className="text-xs text-slate-500">Tip: set up a template on the Templates tab so the same staff don&apos;t have to be entered every period.</p>
              )}
            </FormSection>
            <FormSection title="Period" color="indigo">
              <FormField label="Period start *"><Input type="date" value={form.periodStart} onChange={(e) => setForm((f) => ({ ...f, periodStart: e.target.value }))} /></FormField>
              <FormField label="Period end *"><Input type="date" value={form.periodEnd} min={form.periodStart} onChange={(e) => setForm((f) => ({ ...f, periodEnd: e.target.value }))} /></FormField>
              <FormField label="Cash account (paid from)" full>
                <Select value={String(form.accountId)} onValueChange={(v) => setForm((f) => ({ ...f, accountId: Number(v) }))}>
                  <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">— None —</SelectItem>
                    {accounts.filter((a) => a.isActive).map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            </FormSection>
            <FormSection title="Owner contribution (optional)" color="amber" columns={1}>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={form.ownerCover}
                  onChange={(e) => setForm((f) => {
                    const tpl = templates.find((t) => t.templateId === f.templateId)
                    return { ...f, ownerCover: e.target.checked, ownerAmount: f.ownerAmount || (tpl ? tpl.lines.reduce((s, l) => s + payLineNet(l), 0) : 0) }
                  })} />
                <span>The owner is putting in money to cover this payroll.
                  <span className="block text-xs text-slate-500">Recorded as an owner contribution into the cash account above, exactly as on Owner Money. Leave unticked and nothing changes.</span>
                </span>
              </label>
              {form.ownerCover && (
                <FormField label="Contribution amount *">
                  <NumberInput value={form.ownerAmount} onChange={(e) => setForm((f) => ({ ...f, ownerAmount: Number(e.target.value) || 0 }))} />
                </FormField>
              )}
            </FormSection>
            <FormSection title="Notes" color="slate" columns={1}>
              <FormField label="Notes"><Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} /></FormField>
            </FormSection>
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end sm:gap-3">
              <Button type="button" onClick={() => setOpen(false)} className="bg-red-600 hover:bg-red-700 text-white">Cancel</Button>
              <Button className="bg-amber-700 hover:bg-amber-800" onClick={createRun} disabled={saving || !form.periodStart || !form.periodEnd}>
                {saving ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating…</>) : "Create run"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Staff lines */}
      <Dialog open={!!itemsRun} onOpenChange={(v) => { if (!v) { setItemsRun(null); void load() } }}>
        <DialogContent className="w-[95vw] sm:max-w-6xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Users className="w-5 h-5 text-indigo-600" /> Staff lines</DialogTitle>
            <DialogDescription>{itemsRun ? `${itemsRun.runNumber} · ${itemsRun.periodStart.split("T")[0]} → ${itemsRun.periodEnd.split("T")[0]} · Net ${gh(itemsRun.net)}` : ""}</DialogDescription>
          </DialogHeader>
          {itemsRun && (
            <div className="space-y-4">
              <div className="space-y-2 lg:hidden">
                {itemsRun.lines.length === 0 ? (
                  <p className="py-4 text-center text-sm text-slate-500">No lines yet.</p>
                ) : itemsRun.lines.map((l) => (
                  <div key={l.lineId} className={`rounded-lg border p-3 shadow-sm ${editingLineId === l.lineId ? "border-amber-400 bg-amber-50" : "border-slate-200 bg-white"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 break-words">{l.staffName}</div>
                        <div className="text-xs text-slate-500">Net <span className="font-semibold tabular-nums text-slate-700">{gh(l.net)}</span></div>
                      </div>
                      {isEditable(itemsRun.status) && (
                        <div className="flex shrink-0">
                          <Button size="sm" variant="ghost" onClick={() => startEditItem(l)} aria-label="Edit line" title="Edit line"><Pencil className="h-4 w-4 text-slate-600" /></Button>
                          <Button size="sm" variant="ghost" onClick={() => removeItem(l.lineId)} aria-label="Remove line"><Trash2 className="h-4 w-4 text-red-500" /></Button>
                        </div>
                      )}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5 text-sm">
                      <div><span className="text-slate-500">Basic</span> <span className="font-medium tabular-nums">{gh(l.basic)}</span></div>
                      <div><span className="text-slate-500">Daily</span> <span className="font-medium tabular-nums">{gh(lineDaily(l))}</span></div>
                      <div><span className="text-slate-500">Comm.</span> <span className="font-medium tabular-nums">{gh(l.commission)}</span></div>
                      <div><span className="text-slate-500">Bonus</span> <span className="font-medium tabular-nums">{gh(l.bonus)}</span></div>
                      <div className="col-span-2">
                        <span className="text-slate-500">Deductions</span>{" "}
                        <button type="button" className="font-medium tabular-nums underline decoration-dotted underline-offset-2" onClick={() => setDeductionsFor(l)}>{gh(lineDeduct(l))}</button>
                        {isEditable(itemsRun.status) ? (
                          <Button size="sm" variant="outline" className="ml-2 h-7 px-2 text-xs" onClick={() => setDeductionsFor(l)}><Plus className="mr-1 h-3 w-3" /> Add deduction</Button>
                        ) : <span className="ml-1 text-[11px] text-slate-400">view breakdown</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden lg:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Staff</TableHead>
                      <TableHead className="text-right px-2 whitespace-nowrap">Basic</TableHead>
                      <TableHead className="text-right px-2 whitespace-nowrap">Daily</TableHead>
                      <TableHead className="text-right px-2 whitespace-nowrap">Comm.</TableHead>
                      <TableHead className="text-right px-2 whitespace-nowrap">Bonus</TableHead>
                      <TableHead className="text-right px-2 whitespace-nowrap">Deduct</TableHead>
                      <TableHead className="text-right px-2 whitespace-nowrap">Net</TableHead>
                      <TableHead className="w-10"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {itemsRun.lines.length === 0 ? (
                      <TableRow><TableCell colSpan={8} className="text-center text-slate-500 py-4">No lines yet.</TableCell></TableRow>
                    ) : itemsRun.lines.map((l) => (
                      <TableRow key={l.lineId} className={editingLineId === l.lineId ? "bg-amber-50 hover:bg-amber-50" : undefined}>
                        <TableCell className="font-medium min-w-[9rem]">
                          {l.staffName}
                          {l.owesOnLoans > 0 && (
                            <span className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-normal text-indigo-700" title={`${gh(l.owesOnLoans)} outstanding on advances`}>active advance</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">{gh(l.basic)}</TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">{gh(lineDaily(l))}</TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">{gh(l.commission)}</TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">{gh(l.bonus)}</TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">
                          <button type="button" className="underline decoration-dotted underline-offset-2 hover:text-indigo-700" title="What is this made of?" onClick={() => setDeductionsFor(l)}>{gh(lineDeduct(l))}</button>
                        </TableCell>
                        <TableCell className="text-right tabular-nums font-semibold px-2 whitespace-nowrap">{gh(l.net)}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {isEditable(itemsRun.status) && (
                            <>
                              <Button size="sm" variant="ghost" onClick={() => setDeductionsFor(l)} aria-label="Add deduction" title="Add deduction (advance repayment, other, or keep as employee credit)"><HandCoins className="h-4 w-4 text-indigo-600" /></Button>
                              <Button size="sm" variant="ghost" onClick={() => startEditItem(l)} aria-label="Edit line" title="Edit line"><Pencil className="h-4 w-4 text-slate-600" /></Button>
                              <Button size="sm" variant="ghost" onClick={() => removeItem(l.lineId)} aria-label="Remove line" title="Remove line"><Trash2 className="h-4 w-4 text-red-500" /></Button>
                            </>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {isEditable(itemsRun.status) ? (
                <div ref={itemFormRef} className="scroll-mt-4">
                  <FormSection
                    title={editingLineId != null ? `Editing ${itemsRun.lines.find((l) => l.lineId === editingLineId)?.staffName ?? "line"}` : "Add a line"}
                    color="amber" columns={4} stackOnMobile
                    action={editingLineId != null ? (
                      <Button size="sm" variant="ghost" className="h-7 text-white hover:bg-white/20 hover:text-white" onClick={resetItemForm}>Cancel</Button>
                    ) : undefined}
                  >
                    <FormField label="Staff">
                      <Select value={String(itemForm.staffId)} onValueChange={(v) => prefillFromStaff(Number(v))} disabled={editingLineId != null}>
                        <SelectTrigger><SelectValue placeholder="Pick staff" /></SelectTrigger>
                        <SelectContent>{staff.filter((s) => s.isActive || itemsRun.lines.some((l) => l.staffId === s.staffId)).map((s) => {
                          const onRun = itemsRun.lines.some((l) => l.staffId === s.staffId)
                          return (
                            <SelectItem key={s.staffId} value={String(s.staffId)}>
                              {s.name}{onRun && <span className="ml-1 text-xs text-slate-500">· already on this run</span>}
                            </SelectItem>
                          )
                        })}</SelectContent>
                      </Select>
                    </FormField>
                    <FormField label="Payment method">
                      <Select value={itemForm.method} onValueChange={(v) => setItemForm({ ...itemForm, method: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{[...new Set([...PAY_METHODS, itemForm.method])].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                      </Select>
                    </FormField>
                    <FormField label="Basic pay"><NumberInput step="0.01" value={itemForm.basic} onChange={(e) => setItemForm({ ...itemForm, basic: Number(e.target.value) || 0 })} /></FormField>
                    <FormField label="Days worked × daily rate">
                      <div className="flex gap-1.5">
                        <NumberInput step="1" aria-label="Days worked" placeholder="Days" value={itemForm.days} onChange={(e) => setItemForm({ ...itemForm, days: Number(e.target.value) || 0 })} />
                        <NumberInput step="0.01" aria-label="Daily rate" placeholder="Rate" value={itemForm.dailyRate} onChange={(e) => setItemForm({ ...itemForm, dailyRate: Number(e.target.value) || 0 })} />
                      </div>
                    </FormField>
                    <FormField label="Commission"><NumberInput step="0.01" value={itemForm.commission} onChange={(e) => setItemForm({ ...itemForm, commission: Number(e.target.value) || 0 })} /></FormField>
                    <FormField label="Bonus"><NumberInput step="0.01" value={itemForm.bonus} onChange={(e) => setItemForm({ ...itemForm, bonus: Number(e.target.value) || 0 })} /></FormField>
                    <FormField label="Other deductions">
                      <NumberInput step="0.01" value={itemForm.other} onChange={(e) => setItemForm({ ...itemForm, other: Number(e.target.value) || 0 })} />
                    </FormField>
                    <FormField label="Advance repayment">
                      <NumberInput step="0.01" value={itemForm.loanRepayment} onChange={(e) => setItemForm({ ...itemForm, loanRepayment: Number(e.target.value) || 0 })} />
                    </FormField>
                    <FormField label="Keep as employee credit">
                      <NumberInput step="0.01" value={itemForm.keepCredit} onChange={(e) => setItemForm({ ...itemForm, keepCredit: Number(e.target.value) || 0 })} />
                      <p className="mt-1 text-[11px] text-slate-500">
                        Part of the wage the worker asked the farm to hold. Paid out later from{" "}
                        <a href="/livestock-employee-credit" className="underline underline-offset-2 hover:text-indigo-700">Employee Credit</a>.
                      </p>
                    </FormField>
                    <FormField label="Notes"><Input value={itemForm.notes} onChange={(e) => setItemForm({ ...itemForm, notes: e.target.value })} /></FormField>

                    {itemForm.staffId > 0 && (() => {
                      const gross = itemForm.basic + itemForm.days * itemForm.dailyRate + itemForm.commission + itemForm.bonus
                      const paidNow = gross - itemForm.loanRepayment - itemForm.other - itemForm.keepCredit
                      const who = staff.find((s) => s.staffId === itemForm.staffId)
                      const row = (label: string, v: number, cls = "") => (
                        <div className={`flex justify-between gap-4 ${cls}`}><span>{label}</span><span className="tabular-nums">{gh(v)}</span></div>
                      )
                      return (
                        <FormField label="&nbsp;" full>
                          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm space-y-1">
                            {row("Gross pay", gross)}
                            {itemForm.loanRepayment > 0 && row("− Advance repayments", itemForm.loanRepayment, "text-slate-600")}
                            {itemForm.other > 0 && row("− Other deductions", itemForm.other, "text-slate-600")}
                            {itemForm.keepCredit > 0 && row(`− Kept for ${who ? who.name.split(" ")[0] : "worker"} (employee credit)`, itemForm.keepCredit, "text-emerald-700")}
                            <div className={`flex justify-between gap-4 border-t pt-1 font-semibold ${paidNow < 0 ? "text-rose-600" : "text-slate-900"}`}>
                              <span>Paid now</span><span className="tabular-nums">{gh(paidNow)}</span>
                            </div>
                            {paidNow < 0 && <p className="text-xs text-rose-600">Deductions are more than the pay.</p>}
                            {itemForm.keepCredit > 0 && paidNow >= 0 && (
                              <p className="text-[11px] text-slate-500">The full gross is still payroll cost. The kept {gh(itemForm.keepCredit)} is added to the worker&apos;s Employee Credit when this payroll is paid.</p>
                            )}
                          </div>
                        </FormField>
                      )
                    })()}

                    {itemForm.staffId > 0 && staffLoans.length > 0 && (
                      <FormField label="&nbsp;" full>
                        <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm">
                          <div className="flex items-center gap-2 font-medium text-indigo-900">
                            <HandCoins className="h-4 w-4" />
                            {staffLoans.length === 1 ? "1 active advance" : `${staffLoans.length} active advances`}
                          </div>
                          <ul className="mt-1.5 space-y-1">
                            {staffLoans.map((e) => {
                              const willDeduct = payrollDeductionFor(e)
                              return (
                                <li key={e.loanId} className="flex flex-wrap items-baseline justify-between gap-x-3 text-indigo-900">
                                  <span>{e.loanNumber}<span className="text-indigo-700/70"> · {gh(e.outstanding)} outstanding</span></span>
                                  <span className="text-xs">
                                    {willDeduct > 0 ? <>suggested <strong className="tabular-nums">{gh(willDeduct)}</strong></>
                                      : e.repaymentMethod === "Cash" ? "repaid in cash — not deducted here" : "no amount set — add it by hand"}
                                  </span>
                                </li>
                              )
                            })}
                          </ul>
                          <p className="mt-2 text-[11px] text-indigo-700/80">The suggested amounts are filled into Advance repayment. Nothing is repaid until the payroll is paid.</p>
                        </div>
                      </FormField>
                    )}

                    <FormField label="&nbsp;" full>
                      <div className="flex gap-2">
                        {editingLineId != null && <Button variant="outline" onClick={resetItemForm} disabled={itemSaving}>Cancel</Button>}
                        <Button onClick={addItem} disabled={itemSaving} className="flex-1 bg-amber-700 hover:bg-amber-800">
                          {itemSaving ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>) : editingLineId != null ? "Save changes" : "Add line"}
                        </Button>
                      </div>
                    </FormField>
                  </FormSection>
                </div>
              ) : (
                <p className="text-sm text-slate-500">Lines can only be edited while the run is a Draft.</p>
              )}
              {canApprove && itemsRun.status === "Draft" && (itemsRun.lines ?? []).length > 0 && (
                <div className="flex justify-end border-t pt-4">
                  <Button className="bg-blue-600 text-white hover:bg-blue-700" disabled={itemSaving}
                    onClick={() => { const r = itemsRun; setItemsRun(null); setPayDlg({ run: r, mode: "approve" }) }}>
                    <CheckCircle2 className="h-4 w-4 mr-2" />Approve payroll
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <LivestockPayrollDeductionsDialog line={deductionsFor} editable={isEditable(itemsRun?.status)} fmt={gh}
        onClose={() => setDeductionsFor(null)} onSave={saveDeductions} />

      {payDlg && <PayDialog key={`${payDlg.run.payrollId}-${payDlg.mode}`} run={payDlg.run} mode={payDlg.mode} accounts={accounts}
        onClose={() => setPayDlg(null)} onDone={() => { setPayDlg(null); void load() }}
        onOwnerCover={(accountId) => { const r = payDlg.run; setPayDlg(null); openOwner(r, accountId) }} />}

      {/* 623. Change cash account */}
      <Dialog open={!!acctRun} onOpenChange={(v) => { if (!v) setAcctRun(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Wallet className="w-5 h-5 text-indigo-600" /> Change cash account</DialogTitle>
            <DialogDescription>The account this payroll will be paid from. No money moves until it is paid.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <FormField label="Cash account (paid from)">
              <Select value={String(acctId)} onValueChange={(v) => setAcctId(Number(v))}>
                <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">— None —</SelectItem>
                  {accounts.filter((a) => a.isActive).map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {gh(a.balance)}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <div className="flex gap-3 justify-end pt-2">
              <Button variant="ghost" onClick={() => setAcctRun(null)}>Cancel</Button>
              <Button className="bg-amber-700 hover:bg-amber-800" onClick={confirmAccount}>Save</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 623. Owner contribution to cover a payroll */}
      <Dialog open={!!ownerRun} onOpenChange={(v) => { if (!v) setOwnerRun(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Coins className="w-5 h-5 text-amber-600" /> Owner covers this payroll</DialogTitle>
            <DialogDescription>Records an owner contribution into the cash account, exactly as on Owner Money. The payroll itself does not change.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <FormField label="Amount *"><NumberInput value={ownerForm.amount} onChange={(e) => setOwnerForm((f) => ({ ...f, amount: Number(e.target.value) || 0 }))} /></FormField>
            <FormField label="Into cash account *">
              <Select value={String(ownerForm.accountId)} onValueChange={(v) => setOwnerForm((f) => ({ ...f, accountId: Number(v) }))}>
                <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">— Select —</SelectItem>
                  {accounts.filter((a) => a.isActive).map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name} · {gh(a.balance)}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Date">
              <div className="flex gap-2">
                <Input type="date" max={todayIso()} value={ownerForm.date} onChange={(e) => setOwnerForm((f) => ({ ...f, date: e.target.value }))} />
                <Button type="button" variant="outline" onClick={() => setOwnerForm((f) => ({ ...f, date: todayIso() }))}>Today</Button>
              </div>
            </FormField>
            <FormField label="Owner name"><Input value={ownerForm.ownerName} onChange={(e) => setOwnerForm((f) => ({ ...f, ownerName: e.target.value }))} /></FormField>
            <FormField label="Notes"><Input value={ownerForm.notes} onChange={(e) => setOwnerForm((f) => ({ ...f, notes: e.target.value }))} /></FormField>
            <div className="flex gap-3 justify-end pt-2">
              <Button variant="ghost" onClick={() => setOwnerRun(null)}>Cancel</Button>
              <Button className="bg-amber-700 hover:bg-amber-800" onClick={confirmOwner} disabled={ownerBusy}>{ownerBusy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}Record contribution</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reason (cancel / reopen / reverse) */}
      <Dialog open={!!reasonDlg} onOpenChange={(v) => { if (!v) { setReasonDlg(null); setReason("") } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{reasonDlg?.kind === "reopen" ? "Reopen run" : reasonDlg?.kind === "reverse" ? "Reverse run" : "Cancel run"}</DialogTitle>
            <DialogDescription>
              {reasonDlg?.kind === "reopen" ? "Returns the run to Draft so its lines can be changed, then approved again."
                : reasonDlg?.kind === "reverse" ? "The pay comes back into the account, advance repayments are undone and pay kept as credit is removed."
                : "Cancels this run. Nothing was paid, so no money moves."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <FormField label="Reason *">
              <ReasonSelect options={reasonDlg?.kind === "reopen" ? REOPEN_REASONS : reasonDlg?.kind === "reverse" ? REVERSAL_REASONS : CANCEL_REASONS} value={reason} onChange={setReason} />
            </FormField>
            <div className="flex gap-3 justify-end pt-2">
              <Button variant="ghost" onClick={() => { setReasonDlg(null); setReason("") }}>Back</Button>
              <Button className="bg-amber-700 hover:bg-amber-800" onClick={confirmReason}>{reasonDlg?.kind === "reopen" ? "Reopen" : reasonDlg?.kind === "reverse" ? "Reverse run" : "Cancel run"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}
        title="Delete this payroll run?"
        description="Permanently deletes the run and its lines. Only Draft runs can be deleted."
        confirmLabel="Delete run"
        errorTitle="Could not delete run"
        onConfirm={async () => { if (deleteTarget) { await deletePayroll(deleteTarget.payrollId); toast({ title: "Run deleted" }); await load() } }}
      />
      <ConfirmDeleteDialog
        open={!!tplDelete}
        onOpenChange={(o) => { if (!o) setTplDelete(null) }}
        title="Delete this template?"
        description="Runs already created from it are kept."
        confirmLabel="Delete template"
        errorTitle="Could not delete template"
        onConfirm={async () => { if (tplDelete) { await deletePayTemplate(tplDelete.templateId); toast({ title: "Template deleted" }); await load() } }}
      />
      {tplEditing && <TemplateDialog tpl={tplEditing === "new" ? null : tplEditing} staff={staff.filter((s) => s.isActive)} accounts={accounts}
        onClose={() => setTplEditing(null)} onDone={() => { setTplEditing(null); void load() }} />}
    </div>
  )

  function renderActions(r: Payroll, mobile: boolean) {
    const cls = mobile ? "h-10 w-full" : ""
    const v = mobile ? "outline" : "ghost"
    const label = (text: string) => (mobile ? text : "")
    const buttons = (
      <>
        <Button size="sm" variant={v} className={cls} onClick={() => router.push(`/livestock-payroll/${r.payrollId}`)} title="Details"><Eye className="h-4 w-4 mr-1" />{label("Details")}</Button>
        <ViewImpactButton type="payroll" id={r.payrollId} label={mobile} className={mobile ? "h-10 w-full border" : undefined} />
        <Button size="sm" variant={v} className={cls} onClick={() => openItems(r)} title={r.status === "Draft" ? "Edit lines" : "View lines"}><Users className="h-4 w-4 mr-1" />{label("Lines")}</Button>
        {r.status === "Draft" && canApprove && <Button size="sm" variant={v} className={`${cls} text-blue-700`} onClick={() => setPayDlg({ run: r, mode: "approve" })} title="Approve"><CheckCircle2 className="h-4 w-4 mr-1" />{label("Approve")}</Button>}
        {r.status === "Approved" && canApprove && <Button size="sm" variant={v} className={`${cls} text-green-700`} onClick={() => setPayDlg({ run: r, mode: "pay" })} title="Mark paid"><Banknote className="h-4 w-4 mr-1" />{label("Mark paid")}</Button>}
        {(r.status === "Draft" || r.status === "Approved") && canCreate && <Button size="sm" variant={v} className={`${cls} text-indigo-700`} onClick={() => { setAcctRun(r); setAcctId(r.accountId ?? 0) }} title="Change cash account"><Wallet className="h-4 w-4 mr-1" />{label("Account")}</Button>}
        {(r.status === "Draft" || r.status === "Approved" || r.status === "Paid") && r.net > 0 && canCreate && <Button size="sm" variant={v} className={`${cls} text-amber-600`} onClick={() => openOwner(r)} title="Owner covers this payroll"><Coins className="h-4 w-4 mr-1" />{label("Owner covers")}</Button>}
        {r.status === "Approved" && canApprove && <Button size="sm" variant={v} className={`${cls} text-amber-700`} onClick={() => { setReasonDlg({ run: r, kind: "reopen" }); setReason("") }} title="Reopen"><RotateCcw className="h-4 w-4 mr-1" />{label("Reopen")}</Button>}
        {r.status === "Paid" && canReverse && <Button size="sm" variant={v} className={`${cls} text-amber-700`} onClick={() => { setReasonDlg({ run: r, kind: "reverse" }); setReason("") }} title="Reverse"><Undo2 className="h-4 w-4 mr-1" />{label("Reverse")}</Button>}
        {(r.status === "Draft" || r.status === "Approved") && canCreate && <Button size="sm" variant={v} className={`${cls} text-rose-600`} onClick={() => { setReasonDlg({ run: r, kind: "cancel" }); setReason("") }} title="Cancel"><XCircle className="h-4 w-4 mr-1" />{label("Cancel")}</Button>}
        {r.status === "Draft" && canCreate && <Button size="sm" variant={v} className={`${cls} text-red-600`} onClick={() => setDeleteTarget(r)} title="Delete"><Trash2 className="h-4 w-4 mr-1" />{label("Delete")}</Button>}
      </>
    )
    return mobile ? <div className="grid w-full grid-cols-2 gap-2">{buttons}</div> : buttons
  }
}

function TemplateDialog({ tpl, staff, accounts, onClose, onDone }: {
  tpl: PayTemplate | null; staff: Staff[]; accounts: CashAccount[]; onClose: () => void; onDone: () => void
}) {
  const { toast } = useToast()
  const [name, setName] = useState(tpl?.name ?? "")
  const [accountId, setAccountId] = useState<number | null>(tpl?.accountId ?? null)
  const [notes, setNotes] = useState(tpl?.notes ?? "")
  const [lines, setLines] = useState<PayrollLineInput[]>(tpl?.lines.map((l) => ({ ...l, deductionItems: l.deductionItems ?? [] })) ?? [])
  const [saving, setSaving] = useState(false)
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-4xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Copy} color="amber">{tpl ? `Edit template` : "New payroll template"}</FormDialogTitle>
          <DialogDescription>Who is paid and how much, every run. Loan deductions left at 0 use each loan's default deduction.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          <FormSection title="Template" color="amber" tinted columns={2}>
            <FormField label="Name *"><Input className="bg-white" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Monthly staff" /></FormField>
            <FormField label="Pay from (cash account)">
              <Select value={accountId ? String(accountId) : ""} onValueChange={(v) => setAccountId(Number(v))}>
                <SelectTrigger className="bg-white"><SelectValue placeholder="Optional" /></SelectTrigger>
                <SelectContent>{accounts.map((a) => <SelectItem key={a.accountId} value={String(a.accountId)}>{a.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          </FormSection>
          <FormSection title="Staff" color="emerald" tinted columns={1}>
            <PayrollLinesEditor lines={lines} onChange={setLines} staff={staff} />
          </FormSection>
          <FormField label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={saving}>
          <Button disabled={saving || !name.trim() || lines.length === 0} className="bg-amber-700 text-white hover:bg-amber-800" onClick={async () => {
            setSaving(true)
            try { await savePayTemplate({ name: name.trim(), accountId, notes: notes.trim() || null, lines }, tpl?.templateId); toast({ title: "Template saved" }); onDone() }
            catch (e: any) { toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" }) }
            finally { setSaving(false) }
          }}>{saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save template</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
