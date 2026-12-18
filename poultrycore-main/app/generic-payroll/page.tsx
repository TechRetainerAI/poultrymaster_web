"use client"

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { CANCEL_REASONS, REOPEN_REASONS } from "@/lib/reversal-reasons"
import { ReasonSelect } from "@/components/ui/reason-select"
import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MobileCardList } from "@/components/ui/mobile-card-list"
import { usePagination } from "@/hooks/use-pagination"
import { SortableHeader, type SortDirection, toggleSort, sortData } from "@/components/ui/sortable-header"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { FormSection, FormField } from "@/components/ui/form-section"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PayrollTemplatesPanel } from "@/components/generic/payroll-templates"
import { usePermissions } from "@/hooks/use-permissions"
import { Plus, Loader2, Banknote, Eye, Users, Trash2, CheckCircle2, RotateCcw, XCircle, HandCoins, Pencil, PiggyBank, Briefcase, Wallet, Coins } from "lucide-react"
import { recordOwnerEntry } from "@/lib/api/generic-money-out"
import { SingleProjectField, EMPTY_SINGLE_PROJECT, singleAssignment, type SingleProjectValue } from "@/components/generic/projects/form-project-field"
import { ChangeProjectDialog, type ChangeProjectTarget } from "@/components/generic/projects/change-project-dialog"
import Link from "next/link"
import {
  PayrollDeductionsDialog, type PayrollDeductionTarget,
} from "@/components/generic/payroll-deductions-dialog"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { useProjectListFilter } from "@/components/generic/projects/use-project-list-filter"
import { ProjectCell, ProjectHead, ProjectLabels, PROJECT_COLUMN_TITLE } from "@/components/generic/projects/project-column"
import {
  listGenericPayrollRuns, createGenericPayrollRun, getGenericPayrollRun,
  listGenericPayrollDeductionsForRun, type GenericPayrollDeductionRunRow,
  listEligibleGenericEmployeeLoans, listGenericPayrollDeductions,
  type GenericEmployeeLoanEligible,
  saveGenericPayrollDeduction,
  upsertGenericPayrollItem, deleteGenericPayrollItem,
  approveGenericPayrollRun, markGenericPayrollRunPaid, cancelGenericPayrollRun,
  approveAndPayGenericPayrollRun, setGenericPayrollRunCashAccount,
  unapproveGenericPayrollRun, deleteGenericPayrollRun,
  listGenericCashAccounts, listGenericStaff,
  GENERIC_PAYMENT_METHODS,
  listGenericPayrollTemplates, createGenericPayrollRunFromTemplate, nextPayrollPeriod,
  type GenericPayrollTemplate,
  type GenericPayrollRun, type GenericPayrollItem, type GenericCashAccount, type GenericStaff,
} from "@/lib/api/generic-payroll"
import { fmtDateTime } from "@/lib/utils/company-datetime"

import { companyToday } from "@/lib/regional/business-time"
const today = () => companyToday()
const STATUS_STYLE: Record<string, string> = {
  Draft: "bg-slate-100 text-slate-700",
  Approved: "bg-blue-100 text-blue-700",
  Paid: "bg-green-100 text-green-700",
  Reopened: "bg-amber-100 text-amber-700",
  Cancelled: "bg-rose-100 text-rose-700",
}

/**
 * What payroll will take off for one advance.
 *
 * ONE definition, used by three things that must agree: the panel that promises
 * it before the line is saved, the net pay preview on the line form,
 * and autoAddSuggestedDeductions which actually posts it. Three copies of this
 * arithmetic would eventually promise one number and deduct another.
 *
 * Zero means "nothing automatic here" -- either the advance is repaid outside
 * payroll, or no amount was ever suggested for it.
 */
function payrollDeductionFor(e: GenericEmployeeLoanEligible): number {
  const byPayroll = e.repaymentMethod === "PayrollDeduction" || e.repaymentMethod === "Mixed"
  if (!byPayroll) return 0
  // Never more than is left: the server would refuse it, and the user would be
  // reading an error about an amount they never chose.
  return Math.min(e.defaultPayrollDeduction ?? 0, e.outstandingBalance)
}

export default function GenericPayrollPage() {
  const router = useRouter()
  const { toast } = useToast()
  const gh = useFmt()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()

  const [runs, setRuns] = useState<GenericPayrollRun[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState("all")
  // 419. Payroll templates.
  const permissions = usePermissions()
  const { canEdit } = permissions
  const canCreate = permissions.can("generic.payroll.create" as any)
  const canApprove = permissions.can("generic.payroll.approve" as any)
  const [tab, setTab] = useState<"runs" | "templates">("runs")
  const [templates, setTemplates] = useState<GenericPayrollTemplate[]>([])
  const [templatesRefresh, setTemplatesRefresh] = useState(0)

  // 493: Project / Contract filter -- payroll runs given to a project (Link older transactions).
  const { extraFilter: projectFilter, labels: projectLabels } = useProjectListFilter<GenericPayrollRun>("PayrollRun", (r) => r.genericPayrollRunId)
  const visible = useMemo(
    () => runs.filter(r => (statusFilter === "all" || r.status === statusFilter) && (!projectFilter || projectFilter.matches(r))),
    [runs, statusFilter, projectFilter],
  )

  // Client-side paging: the whole list is already in memory, so this is a
  // slice. Feed the SAME slice to the cards and the desktop table.
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<SortDirection>(null)
  const handleSort = (key: string) => { const n = toggleSort(key, sortKey, sortDir); setSortKey(n.key); setSortDir(n.direction) }
  const sorted = useMemo(() => sortData(visible as any[], sortKey, sortDir) as typeof visible, [visible, sortKey, sortDir])
  const pg = usePagination(sorted)

  // create run
  const [open, setOpen] = useState(false)
  const blankForm = () => ({ templateId: 0, periodStart: today(), periodEnd: today(), payDate: "", genericCashAccountId: 0, notes: "", ownerCover: false, ownerAmount: 0 })
  const [form, setForm] = useState(blankForm())
  const [saving, setSaving] = useState(false)
  // Projects & Contracts: the new run's project (or split). Approved runs change it with "Project".
  const [project, setProject] = useState<SingleProjectValue>(EMPTY_SINGLE_PROJECT)
  const [projectFor, setProjectFor] = useState<ChangeProjectTarget | null>(null)
  const runProjects = () => projectLabels.enabled && (project.projectId != null || project.splits?.length)
    ? singleAssignment(project) : undefined

  // items dialog
  const [itemsRun, setItemsRun] = useState<GenericPayrollRun | null>(null)
  // 306. Which payslip line's deduction breakdown is open, if any.
  const [deductionsFor, setDeductionsFor] = useState<PayrollDeductionTarget | null>(null)
  const openDeductions = (it: { genericPayrollItemId: number; genericStaffId: number; staffName?: string | null }, runStatus: string) =>
    setDeductionsFor({
      genericPayrollItemId: it.genericPayrollItemId,
      genericStaffId: it.genericStaffId,
      staffName: it.staffName ?? `#${it.genericStaffId}`,
      runStatus,
    })
  /**
   * Section 50. Which lines have advances outstanding, keyed by payroll item.
   *
   * One request for the whole run rather than one per line: the function
   * behind it already aggregates, and 30 staff would otherwise be 30 calls
   * to draw a hint.
   */
  const [loanHints, setLoanHints] =
    useState<Map<number, GenericPayrollDeductionRunRow>>(new Map())
  /**
   * The advances of whoever is selected in the Add-a-line form.
   *
   * Shown BEFORE the line is added, because the deduction is applied
   * automatically when it is -- and a deduction that appears out of
   * nowhere after saving is worse than one you were told about first.
   */
  const [staffLoans, setStaffLoans] = useState<GenericEmployeeLoanEligible[]>([])
  const [staffLoansBusy, setStaffLoansBusy] = useState(false)
  // 442. `deductions` is the typed "Other deductions" ONLY. Advance repayments
  // and the kept wage are separate rows the server keeps; `keepCredit` is the
  // kept wage, saved in the same call as the line.
  const blankItemForm = () => ({ genericStaffId: 0, basicPay: 0, dailyWage: 0, commission: 0, bonus: 0, deductions: 0, keepCredit: 0, paymentMethod: "Cash", notes: "" })
  /**
   * What is already on the line being edited, besides the typed figure:
   * advance repayments and items added from the Deductions breakdown. Shown
   * read-only so the net pay preview adds up.
   */
  const [lineFixed, setLineFixed] = useState({ advances: 0, otherItems: 0 })
  const [itemForm, setItemForm] = useState(blankItemForm())
  const [itemSaving, setItemSaving] = useState(false)
  /**
   * The line being edited, if any. Saving still goes through the same upsert
   * (the server matches on run + staff), so this only changes what the form
   * shows: the line's own figures instead of the staff defaults, the staff
   * locked, and "Save changes" instead of "Add line".
   */
  const [editingItemId, setEditingItemId] = useState<number | null>(null)
  /** Advances already deducted on the line being edited -- shown as such, not as "will deduct". */
  const [onLineLoanIds, setOnLineLoanIds] = useState<Set<number>>(new Set())
  const itemFormRef = useRef<HTMLDivElement>(null)

  // 622. Approve (pay now or later) / Mark paid -- one dialog. The pay date
  // starts at the run's own pay date, the account at the run's own account;
  // both can be changed here.
  const [payDlg, setPayDlg] = useState<{ run: GenericPayrollRun; mode: "approve" | "pay" } | null>(null)
  const [payNow, setPayNow] = useState(true)
  const [payDate, setPayDate] = useState(today())
  const [payAccountId, setPayAccountId] = useState(0)
  const [payBusy, setPayBusy] = useState(false)
  function openPay(run: GenericPayrollRun, mode: "approve" | "pay") {
    setPayDlg({ run, mode }); setPayNow(true)
    setPayDate(run.payDate ? run.payDate.split("T")[0] : today())
    setPayAccountId(run.genericCashAccountId ?? 0)
  }

  // 622. Change the cash account on a run that is not yet paid.
  const [acctRun, setAcctRun] = useState<GenericPayrollRun | null>(null)
  const [acctId, setAcctId] = useState(0)

  // 622. Owner contribution to cover a payroll -- the same record the Owner
  // Money page makes, prefilled with the run's net pay and account.
  const [ownerRun, setOwnerRun] = useState<GenericPayrollRun | null>(null)
  const [ownerForm, setOwnerForm] = useState({ amount: 0, accountId: 0, date: today(), ownerName: "", notes: "" })
  const [ownerBusy, setOwnerBusy] = useState(false)
  function openOwner(run: GenericPayrollRun) {
    setOwnerRun(run)
    setOwnerForm({ amount: run.totalNetPay, accountId: run.genericCashAccountId ?? 0, date: today(), ownerName: "",
      notes: `To cover payroll ${run.periodStart.split("T")[0]} → ${run.periodEnd.split("T")[0]}` })
  }
  async function recordOwnerCover(run: { genericPayrollRunId: number; periodStart: string; periodEnd: string }, amount: number, accountId: number, date: string, ownerName: string, notes: string) {
    await recordOwnerEntry({
      entryType: "Contribution", amount, cashAccountId: accountId,
      entryDate: date ? `${date}T00:00:00Z` : null, paymentMethod: null,
      ownerName: ownerName.trim() || null,
      reference: `Payroll #${run.genericPayrollRunId}`,
      notes: notes.trim() || `To cover payroll ${run.periodStart.split("T")[0]} → ${run.periodEnd.split("T")[0]}`,
    })
  }

  // reason (cancel / unapprove)
  const [reasonDlg, setReasonDlg] = useState<{ open: boolean; run?: GenericPayrollRun; kind?: "cancel" | "unapprove" }>({ open: false })
  const [reason, setReason] = useState("")

  const [deleteTarget, setDeleteTarget] = useState<GenericPayrollRun | null>(null)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType])

  async function load() {
    setLoading(true)
    try {
      const [r, a, s, t] = await Promise.all([
        listGenericPayrollRuns(), listGenericCashAccounts(), listGenericStaff(),
        listGenericPayrollTemplates().catch(() => [] as GenericPayrollTemplate[]),   // 419; empty until migrated
      ])
      setRuns(r); setAccounts(a); setStaff(s); setTemplates(t)
    } catch (e: any) { toast({ title: "Could not load payroll", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }

  /** 419. Pick a template in New payroll run: next period + its cash account. */
  function pickTemplate(templateId: number, t?: GenericPayrollTemplate) {
    const tpl = t ?? templates.find((x) => x.genericPayrollTemplateId === templateId)
    if (!tpl) { setForm((f) => ({ ...f, templateId: 0 })); return }
    const p = nextPayrollPeriod(tpl, today())
    setForm((f) => ({ ...f, templateId: tpl.genericPayrollTemplateId, periodStart: p.periodStart, periodEnd: p.periodEnd,
      payDate: p.periodEnd, genericCashAccountId: tpl.genericCashAccountId ?? 0 }))
  }
  function startFromTemplate(t: GenericPayrollTemplate) {
    setForm(blankForm()); setProject(EMPTY_SINGLE_PROJECT); pickTemplate(t.genericPayrollTemplateId, t); setTab("runs"); setOpen(true)
  }

  /** 622. The owner-contribution tick on New payroll run needs an amount and an account. */
  function ownerCoverValid() {
    if (!form.ownerCover) return true
    if (!(form.ownerAmount > 0)) { toast({ title: "Enter the owner contribution amount", variant: "destructive" }); return false }
    if (!form.genericCashAccountId) { toast({ title: "Pick the cash account the owner's money goes into", variant: "destructive" }); return false }
    return true
  }
  /** 622. After the run exists: record the owner contribution, if ticked. The run stays either way. */
  async function coverAfterCreate(runId: number) {
    if (!form.ownerCover) return
    try {
      await recordOwnerCover({ genericPayrollRunId: runId, periodStart: form.periodStart, periodEnd: form.periodEnd },
        form.ownerAmount, form.genericCashAccountId, form.payDate || today(), "", form.notes)
      toast({ title: "Owner contribution recorded", description: `${gh(form.ownerAmount)} into the payroll's cash account. It shows on Owner Money.` })
    } catch (e: any) {
      toast({ title: "Payroll created, but the owner contribution failed", description: e?.message, variant: "destructive" })
    }
  }

  async function createRun() {
    if (form.templateId) return createRunFromTemplate()
    if (!ownerCoverValid()) return
    setSaving(true)
    try {
      const { genericPayrollRunId } = await createGenericPayrollRun({
        periodStart: form.periodStart, periodEnd: form.periodEnd,
        payDate: form.payDate || null,
        genericCashAccountId: form.genericCashAccountId || null,
        notes: form.notes || null,
        projects: runProjects(),
      })
      toast({ title: "Payroll run created" })
      await coverAfterCreate(genericPayrollRunId)
      setOpen(false); setForm(blankForm())
      await load()
    } catch (e: any) { toast({ title: "Could not create run", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  /**
   * 419. Create the run from the template (one Draft line per active staff
   * member), then add each worker's scheduled advance repayments exactly as
   * adding a line by hand does, and open the lines for review.
   */
  async function createRunFromTemplate() {
    if (!ownerCoverValid()) return
    setSaving(true)
    try {
      const { genericPayrollRunId } = await createGenericPayrollRunFromTemplate(form.templateId, {
        periodStart: form.periodStart, periodEnd: form.periodEnd,
        payDate: form.payDate || null,
        genericCashAccountId: form.genericCashAccountId || null,
        notes: form.notes || null,
        projects: runProjects(),
      })
      const created = await getGenericPayrollRun(genericPayrollRunId)
      const added: string[] = []
      for (const it of created.items ?? []) added.push(...await autoAddSuggestedDeductions(it, it.genericStaffId))
      toast({
        title: `Payroll run created with ${(created.items ?? []).length} staff`,
        description: added.length > 0
          ? `Advance repayments added: ${added.join(", ")}. Review the lines, then approve.`
          : "Review the lines (change anything different this period), then approve.",
      })
      await coverAfterCreate(genericPayrollRunId)
      setOpen(false); setForm(blankForm())
      setTemplatesRefresh((n) => n + 1)
      await load()
      await openItems(created)
    } catch (e: any) { toast({ title: "Could not create run", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  /**
   * A run is editable while Draft OR Reopened.
   *
   * spgenericpayrollrun_unapprove sets a reopened run to 'Reopened', and
   * _approve accepts both -- so gating the lines on 'Draft' alone made
   * reopening a payroll a dead end: you could unapprove it and then not be
   * allowed to change the thing you reopened it for. That matters most for
   * advance deductions, where reopen, change the amount, re-approve is the
   * documented way to correct one (spec section 44).
   */
  const isEditable = (status?: string) => status === "Draft" || status === "Reopened"

  async function openItems(run: GenericPayrollRun) {
    try {
      const full = await getGenericPayrollRun(run.genericPayrollRunId)
      setItemsRun(full)
      resetItemForm()
      void loadLoanHints(run.genericPayrollRunId)
    } catch (e: any) { toast({ title: "Could not open run", description: e?.message, variant: "destructive" }) }
  }
  async function refreshItems(runId: number) {
    const full = await getGenericPayrollRun(runId)
    setItemsRun(full)
    setRuns((prev) => prev.map(r => r.genericPayrollRunId === runId ? full : r))
    await loadLoanHints(runId)
  }

  async function loadLoanHints(runId: number) {
    try {
      const rows = await listGenericPayrollDeductionsForRun(runId)
      setLoanHints(new Map(rows.map((r) => [r.genericPayrollItemId, r])))
    } catch {
      // A missing hint is a missing hint. It must never stop the payroll
      // itself from opening.
      setLoanHints(new Map())
    }
  }
  /**
   * Put the worker's scheduled advance repayments on the line automatically
   * (spec sections 36 and 37).
   *
   * These are DRAFT deductions. Nothing is repaid and no balance moves until
   * the run is approved -- which is what section 36 actually forbids doing
   * silently. Making the user re-type an amount they already set on the advance
   * was not caution, it was just work.
   *
   * Three rules it follows:
   *   * only advances the business said would be repaid BY PAYROLL. One set to
   *     repay in cash is left alone -- it is on the Employee Loans page and
   *     will be paid there.
   *   * never more than is left. A suggestion of 500 against 300 outstanding
   *     adds 300, because the server would refuse 500 and the user would be
   *     left reading an error about an amount they never typed.
   *   * never twice. Re-saving a line that already carries a deduction for an
   *     advance adds nothing -- upsert is called again every time a figure on
   *     the line is edited.
   *
   * Failures are swallowed on purpose: the payroll LINE saved, and losing that
   * because a convenience could not be applied would be the worse outcome. The
   * deduction can still be added by hand.
   */
  async function autoAddSuggestedDeductions(
    item: { genericPayrollItemId: number }, staffId: number,
  ): Promise<string[]> {
    try {
      const [eligible, existing] = await Promise.all([
        listEligibleGenericEmployeeLoans(staffId),
        listGenericPayrollDeductions(item.genericPayrollItemId),
      ])
      const already = new Set(
        existing.filter((d) => d.genericEmployeeLoanId != null)
                .map((d) => d.genericEmployeeLoanId as number))

      const added: string[] = []
      for (const e of eligible) {
        if (already.has(e.genericEmployeeLoanId)) continue
        const amount = payrollDeductionFor(e)
        if (amount <= 0) continue
        await saveGenericPayrollDeduction({
          genericPayrollItemId: item.genericPayrollItemId,
          deductionType: e.loanType === "SalaryAdvance"
            ? "SalaryAdvanceRepayment" : "EmployeeLoanRepayment",
          amount,
          genericEmployeeLoanId: e.genericEmployeeLoanId,
        })
        added.push(`${e.loanNumber ?? `#${e.genericEmployeeLoanId}`} ${gh(amount)}`)
      }
      return added
    } catch {
      return []
    }
  }

  async function addItem() {
    if (!itemsRun) return
    if (!itemForm.genericStaffId) return toast({ title: "Pick a staff member", variant: "destructive" })
    setItemSaving(true)
    try {
      const other = Number(itemForm.deductions) || 0
      const keep = Number(itemForm.keepCredit) || 0
      const saved = await upsertGenericPayrollItem(itemsRun.genericPayrollRunId, {
        genericStaffId: itemForm.genericStaffId,
        basicPay: Number(itemForm.basicPay) || 0, dailyWage: Number(itemForm.dailyWage) || 0,
        commission: Number(itemForm.commission) || 0, bonus: Number(itemForm.bonus) || 0,
        deductions: other + keep, paymentMethod: itemForm.paymentMethod, notes: itemForm.notes || null,
        otherDeductions: other, employeeCredit: keep,
      })
      const added = await autoAddSuggestedDeductions(saved, itemForm.genericStaffId)
      const wasEditing = editingItemId != null
      const staffName = staff.find(s => s.genericStaffId === itemForm.genericStaffId)
      resetItemForm()
      await refreshItems(itemsRun.genericPayrollRunId)
      if (keep > 0) {
        toast({
          title: wasEditing ? "Line updated" : "Line added",
          description: `${gh(keep)} will be kept for ${staffName ? `${staffName.firstName} ${staffName.lastName}` : "this worker"} as employee credit when the payroll is approved.`,
        })
      } else if (wasEditing && added.length === 0) toast({ title: "Line updated" })
      if (added.length > 0) {
        toast({
          title: added.length === 1 ? "Advance repayment added" : `${added.length} advance repayments added`,
          description: `${added.join(", ")} — review before approving. Nothing is repaid until you approve.`,
        })
      }
    } catch (e: any) { toast({ title: "Could not save line", description: e?.message, variant: "destructive" }) }
    finally { setItemSaving(false) }
  }
  async function removeItem(itemId: number) {
    if (!itemsRun) return
    try {
      await deleteGenericPayrollItem(itemId)
      if (editingItemId === itemId) resetItemForm()
      await refreshItems(itemsRun.genericPayrollRunId)
    }
    catch (e: any) { toast({ title: "Could not remove line", description: e?.message, variant: "destructive" }) }
  }
  function resetItemForm() {
    setItemForm(blankItemForm())
    setEditingItemId(null)
    setOnLineLoanIds(new Set())
    setStaffLoans([])
    setLineFixed({ advances: 0, otherItems: 0 })
  }
  function prefillFromStaff(staffId: number) {
    // Already on this run? Then this is an edit, not a new line -- load what
    // the line holds, or saving would reset its other figures to 0.
    const existing = (itemsRun?.items ?? []).find(it => it.genericStaffId === staffId)
    if (existing) { startEditItem(existing); return }
    const s = staff.find(x => x.genericStaffId === staffId)
    setItemForm((f) => ({ ...f, genericStaffId: staffId, basicPay: s ? s.basePay : f.basicPay }))
    void loadStaffLoans(staffId)
  }
  function startEditItem(it: GenericPayrollItem) {
    setEditingItemId(it.genericPayrollItemId)
    setItemForm({
      genericStaffId: it.genericStaffId,
      basicPay: Number(it.basicPay) || 0, dailyWage: Number(it.dailyWage) || 0,
      commission: Number(it.commission) || 0, bonus: Number(it.bonus) || 0,
      // Split into other / kept by loadStaffLoans once the breakdown arrives.
      deductions: 0, keepCredit: 0,
      paymentMethod: it.paymentMethod || "Cash", notes: it.notes ?? "",
    })
    void loadStaffLoans(it.genericStaffId, it.genericPayrollItemId)
    itemFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  /**
   * Advances for the staff in the form. For a NEW line the auto repayment is
   * shown in the net pay preview and added as its own row on save. For a line
   * being EDITED (442) the line's breakdown is split back into the two boxes
   * the form edits -- typed Other deductions and the kept wage -- and the rest
   * (advances, items from the breakdown dialog) is shown, not edited. Advances
   * already on the line are marked so the hint does not promise a second
   * deduction.
   */
  async function loadStaffLoans(staffId: number, editingId?: number) {
    if (!staffId) { setStaffLoans([]); return }
    setStaffLoansBusy(true)
    try {
      const [list, onLine] = await Promise.all([
        listEligibleGenericEmployeeLoans(staffId),
        editingId ? listGenericPayrollDeductions(editingId).catch(() => []) : Promise.resolve([]),
      ])
      setStaffLoans(list)
      if (editingId) {
        const live = onLine.filter((d) => d.status !== "Reversed")
        setOnLineLoanIds(new Set(
          live.filter((d) => d.genericEmployeeLoanId != null)
              .map((d) => d.genericEmployeeLoanId as number)))
        // 442. Split the line's total back into what the form edits (typed
        // other deductions, kept wage) and what it only shows.
        const sum = (f: (d: (typeof live)[number]) => boolean) =>
          live.filter(f).reduce((s, d) => s + (Number(d.amount) || 0), 0)
        setItemForm((f) => ({
          ...f,
          deductions: sum((d) => d.isLegacy),
          keepCredit: sum((d) => !d.isLegacy && d.deductionType === "EmployeeCredit"),
        }))
        setLineFixed({
          advances: sum((d) => d.genericEmployeeLoanId != null),
          otherItems: sum((d) => !d.isLegacy && d.genericEmployeeLoanId == null && d.deductionType !== "EmployeeCredit"),
        })
      } else {
        setOnLineLoanIds(new Set())
        setLineFixed({ advances: 0, otherItems: 0 })
      }
    } catch {
      // Not knowing about an advance must never stop a line being added.
      setStaffLoans([])
    } finally {
      setStaffLoansBusy(false)
    }
  }

  /** 622. Approve-and-pay, approve-pay-later, or mark paid -- whichever the dialog is set to. */
  async function confirmPay() {
    if (!payDlg) return
    const { run, mode } = payDlg
    const paying = mode === "pay" || payNow
    if (paying && !payDate) return toast({ title: "Pick the pay date", variant: "destructive" })
    setPayBusy(true)
    try {
      if (mode === "pay") {
        await markGenericPayrollRunPaid(run.genericPayrollRunId, payDate, payAccountId || null)
        toast({ title: "Payroll paid", description: payAccountId ? "Cash-out posted to the selected account." : undefined })
      } else if (payNow) {
        await approveAndPayGenericPayrollRun(run.genericPayrollRunId, payDate, payAccountId || null)
        toast({ title: "Payroll approved and paid", description: payAccountId ? "Expense created and cash-out posted." : "Expense created." })
      } else {
        if ((payAccountId || null) !== (run.genericCashAccountId ?? null))
          await setGenericPayrollRunCashAccount(run.genericPayrollRunId, payAccountId || null)
        await approveGenericPayrollRun(run.genericPayrollRunId)
        toast({ title: "Payroll approved", description: "A linked expense was created, with any advance repayments and kept wages. Use Mark paid when the money goes out." })
      }
      setPayDlg(null); await load()
    } catch (e: any) {
      toast({ title: mode === "pay" ? "Payment failed" : "Approve failed", description: e?.message, variant: "destructive" })
    } finally { setPayBusy(false) }
  }
  async function confirmAccount() {
    if (!acctRun) return
    try {
      await setGenericPayrollRunCashAccount(acctRun.genericPayrollRunId, acctId || null)
      toast({ title: "Cash account changed" }); setAcctRun(null); await load()
    } catch (e: any) { toast({ title: "Could not change the cash account", description: e?.message, variant: "destructive" }) }
  }
  async function confirmOwner() {
    if (!ownerRun) return
    if (!(ownerForm.amount > 0)) return toast({ title: "Enter an amount", variant: "destructive" })
    if (!ownerForm.accountId) return toast({ title: "Pick the cash account the money goes into", variant: "destructive" })
    setOwnerBusy(true)
    try {
      await recordOwnerCover(ownerRun, ownerForm.amount, ownerForm.accountId, ownerForm.date, ownerForm.ownerName, ownerForm.notes)
      toast({ title: "Owner contribution recorded", description: `${gh(ownerForm.amount)} added to the cash account. It shows on Owner Money.` })
      setOwnerRun(null); await load()
    } catch (e: any) { toast({ title: "Could not record the contribution", description: e?.message, variant: "destructive" }) }
    finally { setOwnerBusy(false) }
  }
  async function confirmReason() {
    if (!reasonDlg.run || !reasonDlg.kind) return
    try {
      if (reasonDlg.kind === "cancel") { await cancelGenericPayrollRun(reasonDlg.run.genericPayrollRunId, reason); toast({ title: "Run cancelled" }) }
      else { if (!reason.trim()) return toast({ title: "A reason is required", variant: "destructive" }); await unapproveGenericPayrollRun(reasonDlg.run.genericPayrollRunId, reason); toast({ title: "Run reopened", description: "Expense and cash-out reversed." }) }
      setReasonDlg({ open: false }); setReason(""); await load()
    } catch (e: any) { toast({ title: "Action failed", description: e?.message, variant: "destructive" }) }
  }
  async function performDelete(run: GenericPayrollRun) {
    await deleteGenericPayrollRun(run.genericPayrollRunId)
    toast({ title: "Run deleted" })
    await load()
  }

  const totalNetPaid = runs.filter(r => r.status === "Paid").reduce((s, r) => s + r.totalNetPay, 0)

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <Banknote className="h-6 w-6 text-green-600" /> Payroll
            </h1>
            <div className="flex flex-wrap gap-2">
              {/* Section 51. A shortcut only -- Employee Loans & Advances is
                  where advances are created, disbursed and repaid. Nothing is
                  duplicated here. */}
              <Button variant="outline" asChild>
                <Link href="/generic-employee-loans">
                  <HandCoins className="h-4 w-4 mr-1" /> Employee Loans &amp; Advances
                </Link>
              </Button>
              {/* 441. Wages kept for staff, paid out later. */}
              <Button variant="outline" asChild>
                <Link href="/generic-employee-credit">
                  <PiggyBank className="h-4 w-4 mr-1" /> Employee Credit
                </Link>
              </Button>
              {canCreate && <Button onClick={() => { setForm(blankForm()); setProject(EMPTY_SINGLE_PROJECT); setOpen(true) }}><Plus className="h-4 w-4 mr-1" /> New payroll run</Button>}
            </div>
          </div>

          <div className="mb-3 grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Total runs</div><div className="text-xl font-semibold">{runs.length}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Draft</div><div className="text-xl font-semibold">{runs.filter(r => r.status === "Draft").length}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Approved</div><div className="text-xl font-semibold">{runs.filter(r => r.status === "Approved").length}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-slate-500">Total net paid</div><div className="text-xl font-semibold tabular-nums text-green-700">{gh(totalNetPaid)}</div></CardContent></Card>
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as "runs" | "templates")}>
          <TabsList className="mb-3">
            <TabsTrigger value="runs">Payroll runs</TabsTrigger>
            <TabsTrigger value="templates">Templates{templates.length > 0 ? ` (${templates.length})` : ""}</TabsTrigger>
          </TabsList>
          <TabsContent value="templates">
            <PayrollTemplatesPanel staff={staff} accounts={accounts} canEdit={canEdit} onUse={startFromTemplate}
              refreshKey={templatesRefresh} />
          </TabsContent>
          <TabsContent value="runs">
          <div className="mb-3 flex items-center gap-2">
            <span className="text-sm text-slate-600">Status</span>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                {["Draft", "Approved", "Paid", "Reopened", "Cancelled"].map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
            {projectFilter && <div className="ml-2">{projectFilter.control}</div>}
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
                  stripeAccent="blue"
                  items={pg.pageItems}
                  pagination={pg.paginationProps}
                  getKey={(r) => r.genericPayrollRunId}
                  primary={(r) => `${r.periodStart.split("T")[0]} → ${r.periodEnd.split("T")[0]}`}
                  secondary={(r) => (<><span>{r.cashAccountName ?? "No cash account"}</span><Badge className={STATUS_STYLE[r.status] ?? ""}>{r.status}</Badge></>)}
                  highlights={(r) => [
                    // What a run comes down to: what the staff take home, and
                    // what was held back. Net was a line of the subtitle before,
                    // where the number a card exists to state read as a caption.
                    { label: "Net pay", value: gh(r.totalNetPay), accent: "blue" },
                    { label: "Deductions", value: gh(r.totalDeductions), accent: "rose" },
                  ]}
                  details={(r) => [
                    { label: "Period", value: `${fmtDateTime(r.periodStart, r)} → ${fmtDateTime(r.periodEnd, r)}` },
                    { label: "Pay date", value: r.payDate ? fmtDateTime(r.payDate, r) : "—" },
                    { label: "Gross", value: gh(r.totalGrossPay) },
                    { label: "Cash account", value: r.cashAccountName ?? "—" },
                    { label: "Status", value: r.status },
                    ...(projectLabels.enabled ? [{ label: PROJECT_COLUMN_TITLE, value: <ProjectLabels labels={projectLabels.labelsOf(r.genericPayrollRunId)} /> }] : []),
                  ]}
                  actions={(r) => renderActions(r, true)}
                  desktopTable={
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <SortableHeader label="Period" sortKey="periodStart" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                            <SortableHeader label="Pay date" sortKey="payDate" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                            {projectLabels.enabled && <ProjectHead />}
                            <SortableHeader label="Gross" sortKey="totalGrossPay" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="text-right" />
                            <SortableHeader label="Deductions" sortKey="totalDeductions" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="text-right" />
                            <SortableHeader label="Net" sortKey="totalNetPay" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} className="text-right" />
                            <SortableHeader label="Cash account" sortKey="cashAccountName" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                            <SortableHeader label="Status" sortKey="status" currentSort={sortKey} currentDirection={sortDir} onSort={handleSort} />
                            <TableHead className="text-right">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pg.pageItems.map((r) => (
                            <TableRow key={r.genericPayrollRunId}>
                              <TableCell className="whitespace-nowrap font-medium">{fmtDateTime(r.periodStart, r)} → {fmtDateTime(r.periodEnd, r)}</TableCell>
                              <TableCell className="whitespace-nowrap">{r.payDate ? fmtDateTime(r.payDate, r) : "—"}</TableCell>
                              {projectLabels.enabled && <ProjectCell labels={projectLabels.labelsOf(r.genericPayrollRunId)} />}
                              <TableCell className="text-right tabular-nums">{gh(r.totalGrossPay)}</TableCell>
                              <TableCell className="text-right tabular-nums">{gh(r.totalDeductions)}</TableCell>
                              <TableCell className="text-right tabular-nums font-semibold">{gh(r.totalNetPay)}</TableCell>
                              <TableCell>{r.cashAccountName ?? "—"}</TableCell>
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

      <ChangeProjectDialog target={projectFor}
        onOpenChange={(o) => { if (!o) { setProjectFor(null); void projectLabels.reload() } }} />

      {/* Create run */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Banknote className="w-5 h-5 text-green-600" /> New payroll run</DialogTitle>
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
                      <SelectItem key={t.genericPayrollTemplateId} value={String(t.genericPayrollTemplateId)}>
                        {t.name} · {t.frequency} · {t.lineCount} staff · {gh(t.totalNet)}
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
              <FormField label="Period end *"><Input type="date" value={form.periodEnd} onChange={(e) => setForm((f) => ({ ...f, periodEnd: e.target.value }))} /></FormField>
              <FormField label="Pay date"><Input type="date" value={form.payDate} onChange={(e) => setForm((f) => ({ ...f, payDate: e.target.value }))} /></FormField>
              <FormField label="Cash account (paid from)">
                <Select value={String(form.genericCashAccountId)} onValueChange={(v) => setForm((f) => ({ ...f, genericCashAccountId: Number(v) }))}>
                  <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">— None —</SelectItem>
                    {accounts.filter(a => a.isActive).map(a => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            </FormSection>
            <FormSection title="Owner contribution (optional)" color="amber" columns={1}>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={form.ownerCover}
                  onChange={(e) => setForm((f) => ({ ...f, ownerCover: e.target.checked,
                    ownerAmount: f.ownerAmount || (templates.find((t) => t.genericPayrollTemplateId === f.templateId)?.totalNet ?? 0) }))} />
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
            {projectLabels.enabled && (
              <FormSection title="Project / contract" color="slate" columns={1}>
                <FormField label="Project / contract">
                  <SingleProjectField value={project} onChange={setProject} amount={0} label=""
                    hint="Whose work this pay is for. Share it to split one run between projects. The wages and the cash paid follow it; you can change it later without reversing." />
                </FormField>
              </FormSection>
            )}
            <FormSection title="Notes" color="slate" columns={1}>
              <FormField label="Notes"><Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} /></FormField>
            </FormSection>
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end sm:gap-3">
              <Button type="button" onClick={() => setOpen(false)} className="bg-red-600 hover:bg-red-700 text-white">Cancel</Button>
              <Button onClick={createRun} disabled={saving}>{saving ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating…</>) : "Create run"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Items management */}
      <Dialog open={!!itemsRun} onOpenChange={(v) => { if (!v) setItemsRun(null) }}>
        <DialogContent className="w-[95vw] sm:max-w-6xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Users className="w-5 h-5 text-indigo-600" /> Staff lines</DialogTitle>
            <DialogDescription>{itemsRun ? `${itemsRun.periodStart.split("T")[0]} → ${itemsRun.periodEnd.split("T")[0]} · Net ${gh(itemsRun.totalNetPay)}` : ""}</DialogDescription>
          </DialogHeader>
          {itemsRun && (
            <div className="space-y-4">
              {/* Eight money columns do not fit a phone. Same rows, stacked. */}
              <div className="space-y-2 lg:hidden">
                {(itemsRun.items ?? []).length === 0 ? (
                  <p className="py-4 text-center text-sm text-slate-500">No lines yet.</p>
                ) : (itemsRun.items ?? []).map((it) => (
                  <div key={it.genericPayrollItemId} className={`rounded-lg border p-3 shadow-sm ${editingItemId === it.genericPayrollItemId ? "border-amber-400 bg-amber-50" : "border-slate-200 bg-white"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 break-words">{it.staffName ?? `#${it.genericStaffId}`}</div>
                        <div className="text-xs text-slate-500">Net <span className="font-semibold tabular-nums text-slate-700">{gh(it.netPay)}</span></div>
                      </div>
                      {isEditable(itemsRun.status) && (
                        <div className="flex shrink-0">
                          <Button size="sm" variant="ghost" onClick={() => startEditItem(it)} aria-label="Edit line" title="Edit line">
                            <Pencil className="h-4 w-4 text-slate-600" />
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => removeItem(it.genericPayrollItemId)} aria-label="Remove line">
                            <Trash2 className="h-4 w-4 text-red-500" />
                          </Button>
                        </div>
                      )}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5 text-sm">
                      <div><span className="text-slate-500">Basic</span> <span className="font-medium tabular-nums">{gh(it.basicPay)}</span></div>
                      <div><span className="text-slate-500">Daily</span> <span className="font-medium tabular-nums">{gh(it.dailyWage)}</span></div>
                      <div><span className="text-slate-500">Comm.</span> <span className="font-medium tabular-nums">{gh(it.commission)}</span></div>
                      <div><span className="text-slate-500">Bonus</span> <span className="font-medium tabular-nums">{gh(it.bonus)}</span></div>
                      <div className="col-span-2">
                        <span className="text-slate-500">Deductions</span>{" "}
                        <button
                          type="button"
                          className="font-medium tabular-nums underline decoration-dotted underline-offset-2"
                          onClick={() => openDeductions(it, itemsRun.status)}
                        >
                          {gh(it.deductions)}
                        </button>
                        {isEditable(itemsRun.status) ? (
                          <Button size="sm" variant="outline" className="ml-2 h-7 px-2 text-xs"
                                  onClick={() => openDeductions(it, itemsRun.status)}>
                            <Plus className="mr-1 h-3 w-3" /> Add deduction
                          </Button>
                        ) : (
                          <span className="ml-1 text-[11px] text-slate-400">view breakdown</span>
                        )}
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
                    {(itemsRun.items ?? []).length === 0 ? (
                      <TableRow><TableCell colSpan={8} className="text-center text-slate-500 py-4">No lines yet.</TableCell></TableRow>
                    ) : (itemsRun.items ?? []).map((it) => (
                      <TableRow key={it.genericPayrollItemId} className={editingItemId === it.genericPayrollItemId ? "bg-amber-50 hover:bg-amber-50" : undefined}>
                        <TableCell className="font-medium min-w-[9rem]">
                          {it.staffName ?? `#${it.genericStaffId}`}
                          {/* Subtle on purpose: it is a prompt to open the
                              breakdown, not a call to action. Nothing is
                              deducted because an advance exists. */}
                          {(loanHints.get(it.genericPayrollItemId)?.activeLoanCount ?? 0) > 0 && (
                            <span
                              className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-normal text-indigo-700"
                              title={`${gh(loanHints.get(it.genericPayrollItemId)!.activeLoanOutstanding)} outstanding across ${loanHints.get(it.genericPayrollItemId)!.activeLoanCount} advance(s)`}
                            >
                              {loanHints.get(it.genericPayrollItemId)!.activeLoanCount === 1
                                ? "active advance"
                                : `${loanHints.get(it.genericPayrollItemId)!.activeLoanCount} active advances`}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">{gh(it.basicPay)}</TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">{gh(it.dailyWage)}</TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">{gh(it.commission)}</TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">{gh(it.bonus)}</TableCell>
                        <TableCell className="text-right tabular-nums px-2 whitespace-nowrap">
                          {/* Section 49: still ONE column. The total is the way
                              in to what it is made of, rather than a column per
                              deduction type that no phone could hold. */}
                          <button
                            type="button"
                            className="underline decoration-dotted underline-offset-2 hover:text-indigo-700"
                            title="What is this made of?"
                            onClick={() => openDeductions(it, itemsRun.status)}
                          >
                            {gh(it.deductions)}
                          </button>
                        </TableCell>
                        <TableCell className="text-right tabular-nums font-semibold px-2 whitespace-nowrap">{gh(it.netPay)}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {isEditable(itemsRun.status) && (
                            <>
                              <Button size="sm" variant="ghost" onClick={() => openDeductions(it, itemsRun.status)} aria-label="Add deduction" title="Add deduction (advance repayment, other, or keep as employee credit)"><HandCoins className="h-4 w-4 text-indigo-600" /></Button>
                              <Button size="sm" variant="ghost" onClick={() => startEditItem(it)} aria-label="Edit line" title="Edit line"><Pencil className="h-4 w-4 text-slate-600" /></Button>
                              <Button size="sm" variant="ghost" onClick={() => removeItem(it.genericPayrollItemId)} aria-label="Remove line" title="Remove line"><Trash2 className="h-4 w-4 text-red-500" /></Button>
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
                  title={editingItemId != null
                    ? `Editing ${(itemsRun.items ?? []).find(i => i.genericPayrollItemId === editingItemId)?.staffName ?? "line"}`
                    : "Add a line"}
                  color="amber" columns={4} stackOnMobile
                  action={editingItemId != null ? (
                    <Button size="sm" variant="ghost" className="h-7 text-white hover:bg-white/20 hover:text-white" onClick={resetItemForm}>Cancel</Button>
                  ) : undefined}
                >
                  <FormField label="Staff">
                    <Select value={String(itemForm.genericStaffId)} onValueChange={(v) => prefillFromStaff(Number(v))} disabled={editingItemId != null}>
                      <SelectTrigger><SelectValue placeholder="Pick staff" /></SelectTrigger>
                      <SelectContent>{staff.filter(s => s.isActive || (itemsRun.items ?? []).some(i => i.genericStaffId === s.genericStaffId)).map(s => {
                        const onRun = (itemsRun.items ?? []).some(i => i.genericStaffId === s.genericStaffId)
                        return (
                          <SelectItem key={s.genericStaffId} value={String(s.genericStaffId)}>
                            {s.firstName} {s.lastName}
                            {onRun && <span className="ml-1 text-xs text-slate-500">· already on this run</span>}
                          </SelectItem>
                        )
                      })}</SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Payment method">
                    <Select value={itemForm.paymentMethod} onValueChange={(v) => setItemForm({ ...itemForm, paymentMethod: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{[...GENERIC_PAYMENT_METHODS].map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Basic pay"><NumberInput step="0.01" value={itemForm.basicPay} onChange={(e) => setItemForm({ ...itemForm, basicPay: Number(e.target.value) || 0 })} /></FormField>
                  <FormField label="Daily wage"><NumberInput step="0.01" value={itemForm.dailyWage} onChange={(e) => setItemForm({ ...itemForm, dailyWage: Number(e.target.value) || 0 })} /></FormField>
                  <FormField label="Commission"><NumberInput step="0.01" value={itemForm.commission} onChange={(e) => setItemForm({ ...itemForm, commission: Number(e.target.value) || 0 })} /></FormField>
                  <FormField label="Bonus"><NumberInput step="0.01" value={itemForm.bonus} onChange={(e) => setItemForm({ ...itemForm, bonus: Number(e.target.value) || 0 })} /></FormField>
                  <FormField label="Other deductions">
                    {/* 442. Typed deductions only (uniform, damage...). Advance
                        repayments are their own rows, listed below and added
                        on save, so this box no longer has to be locked. */}
                    <NumberInput step="0.01" value={itemForm.deductions}
                                 onChange={(e) => setItemForm({ ...itemForm, deductions: Number(e.target.value) || 0 })} />
                  </FormField>
                  <FormField label="Keep as employee credit">
                    <NumberInput step="0.01" value={itemForm.keepCredit}
                                 onChange={(e) => setItemForm({ ...itemForm, keepCredit: Number(e.target.value) || 0 })} />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Part of the wage the worker asked the business to hold. Paid out later from{" "}
                      <a href="/generic-employee-credit" className="underline underline-offset-2 hover:text-indigo-700">Employee Credit</a>.
                    </p>
                  </FormField>
                  <FormField label="Notes"><Input value={itemForm.notes} onChange={(e) => setItemForm({ ...itemForm, notes: e.target.value })} /></FormField>

                  {/* What the worker gets now, worked out as they type. */}
                  {itemForm.genericStaffId > 0 && (() => {
                    const gross = (Number(itemForm.basicPay) || 0) + (Number(itemForm.dailyWage) || 0)
                      + (Number(itemForm.commission) || 0) + (Number(itemForm.bonus) || 0)
                    const advances = editingItemId != null
                      ? lineFixed.advances
                      : staffLoans.reduce((s, e) => s + payrollDeductionFor(e), 0)
                    const other = (Number(itemForm.deductions) || 0) + lineFixed.otherItems
                    const keep = Number(itemForm.keepCredit) || 0
                    const paidNow = gross - advances - other - keep
                    const who = staff.find(s => s.genericStaffId === itemForm.genericStaffId)
                    const row = (label: string, v: number, cls = "") => (
                      <div className={`flex justify-between gap-4 ${cls}`}>
                        <span>{label}</span><span className="tabular-nums">{gh(v)}</span>
                      </div>
                    )
                    return (
                      <FormField label="&nbsp;" full>
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm space-y-1">
                          {row("Gross pay", gross)}
                          {advances > 0 && row("− Advance repayments", advances, "text-slate-600")}
                          {other > 0 && row("− Other deductions", other, "text-slate-600")}
                          {keep > 0 && row(`− Kept for ${who ? who.firstName : "worker"} (employee credit)`, keep, "text-emerald-700")}
                          <div className={`flex justify-between gap-4 border-t pt-1 font-semibold ${paidNow < 0 ? "text-rose-600" : "text-slate-900"}`}>
                            <span>Paid now</span><span className="tabular-nums">{gh(paidNow)}</span>
                          </div>
                          {paidNow < 0 && <p className="text-xs text-rose-600">Deductions are more than the pay.</p>}
                          {keep > 0 && paidNow >= 0 && (
                            <p className="text-[11px] text-slate-500">
                              The full gross is still payroll cost. The kept {gh(keep)} is added to the worker&apos;s
                              Employee Credit when this payroll is approved.
                            </p>
                          )}
                        </div>
                      </FormField>
                    )
                  })()}

                  {/* What this person already owes, BEFORE the line is added.
                      The advance repayment is applied automatically on save, so
                      without this the Deductions figure on the new line would be
                      a number the user never typed and cannot account for.
                      Section 50, moved to where the decision is actually made. */}
                  {itemForm.genericStaffId > 0 && (staffLoansBusy || staffLoans.length > 0) && (
                    <FormField label="&nbsp;" full>
                      <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm">
                        {staffLoansBusy ? (
                          <span className="flex items-center gap-2 text-slate-500">
                            <Loader2 className="h-4 w-4 animate-spin" /> Checking advances…
                          </span>
                        ) : (
                          <>
                            <div className="flex items-center gap-2 font-medium text-indigo-900">
                              <HandCoins className="h-4 w-4" />
                              {staffLoans.length === 1
                                ? "1 active advance"
                                : `${staffLoans.length} active advances`}
                            </div>
                            <ul className="mt-1.5 space-y-1">
                              {staffLoans.map((e) => {
                                // The SAME rules autoAddSuggestedDeductions
                                // applies, so what is promised here is what
                                // actually happens on save.
                                const byPayroll = e.repaymentMethod === "PayrollDeduction"
                                               || e.repaymentMethod === "Mixed"
                                const willDeduct = payrollDeductionFor(e)
                                return (
                                  <li key={e.genericEmployeeLoanId}
                                      className="flex flex-wrap items-baseline justify-between gap-x-3 text-indigo-900">
                                    <span>
                                      {e.loanNumber}
                                      <span className="text-indigo-700/70"> · {gh(e.outstandingBalance)} outstanding</span>
                                    </span>
                                    <span className="text-xs">
                                      {onLineLoanIds.has(e.genericEmployeeLoanId)
                                        ? "already deducted on this line"
                                        : willDeduct > 0
                                        ? <>will deduct <strong className="tabular-nums">{gh(willDeduct)}</strong></>
                                        : byPayroll
                                          ? "no amount set — add it by hand"
                                          : `repaid by ${e.repaymentMethod?.toLowerCase()} — not deducted here`}
                                    </span>
                                  </li>
                                )
                              })}
                            </ul>
                            <p className="mt-2 text-[11px] text-indigo-700/80">
                              {editingItemId != null
                                ? "Advances already on this line are not added again. Nothing is repaid until the payroll is approved."
                                : "Added automatically when you add the line. Nothing is repaid until the payroll is approved."}
                            </p>
                          </>
                        )}
                      </div>
                    </FormField>
                  )}

                  <FormField label="&nbsp;" full>
                    <div className="flex gap-2">
                      {editingItemId != null && (
                        <Button variant="outline" onClick={resetItemForm} disabled={itemSaving}>Cancel</Button>
                      )}
                      <Button onClick={addItem} disabled={itemSaving} className="flex-1">
                        {itemSaving ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>) : editingItemId != null ? "Save changes" : "Add line"}
                      </Button>
                    </div>
                  </FormField>
                </FormSection>
                </div>
              ) : (
                <p className="text-sm text-slate-500">Lines can only be edited while the run is a Draft.</p>
              )}
              {canApprove && (itemsRun.status === "Draft" || itemsRun.status === "Reopened") && (itemsRun.items ?? []).length > 0 && (
                <div className="flex justify-end border-t pt-4">
                  <Button className="bg-blue-600 text-white hover:bg-blue-700" disabled={itemSaving}
                    onClick={() => { const r = itemsRun; setItemsRun(null); openPay(r, "approve") }}>
                    <CheckCircle2 className="h-4 w-4 mr-2" />Approve payroll
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 622. Approve (pay now / later) or Mark paid */}
      <Dialog open={!!payDlg} onOpenChange={(v) => { if (!v) setPayDlg(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="w-5 h-5 text-green-600" /> {payDlg?.mode === "approve" ? "Approve payroll" : "Mark paid"}</DialogTitle>
            <DialogDescription>
              {payDlg ? `${payDlg.run.periodStart.split("T")[0]} → ${payDlg.run.periodEnd.split("T")[0]} · Net ${gh(payDlg.run.totalNetPay)}` : ""}
            </DialogDescription>
          </DialogHeader>
          {payDlg && (() => {
            const paying = payDlg.mode === "pay" || payNow
            const acct = accounts.find((a) => a.genericCashAccountId === payAccountId)
            const short = paying && acct && !acct.allowNegativeBalance && acct.currentBalance < payDlg.run.totalNetPay
            return (
              <div className="space-y-4">
                {payDlg.mode === "approve" && (
                  <div className="grid gap-2">
                    {[{ v: true, t: "Approve and pay now", d: "Approves the payroll and posts the cash-out in one step." },
                      { v: false, t: "Approve, pay later", d: "Approves only. Use Mark paid when the money goes out." }].map((o) => (
                      <label key={String(o.v)} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${payNow === o.v ? "border-blue-500 bg-blue-50" : "border-slate-200"}`}>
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
                      <SelectItem value="0">— None —</SelectItem>
                      {accounts.filter((a) => a.isActive || a.genericCashAccountId === payDlg.run.genericCashAccountId).map((a) => (
                        <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName} · {gh(a.currentBalance)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                {paying && !payAccountId && <p className="text-xs text-amber-700">No cash account picked: the payroll is marked paid but no cash-out is posted, so no balance moves.</p>}
                {short && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                    {acct!.accountName} has {gh(acct!.currentBalance)}, less than {gh(payDlg.run.totalNetPay)}. The payment will be refused unless the owner puts money in first.
                    <Button type="button" size="sm" variant="link" className="h-auto p-0 pl-1 text-xs" onClick={() => { const r = { ...payDlg.run, genericCashAccountId: payAccountId }; setPayDlg(null); openOwner(r) }}>Record owner contribution</Button>
                  </div>
                )}
                <div className="flex gap-3 justify-end pt-2">
                  <Button variant="ghost" onClick={() => setPayDlg(null)}>Cancel</Button>
                  <Button onClick={confirmPay} disabled={payBusy}>
                    {payBusy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                    {payDlg.mode === "pay" ? "Mark paid" : payNow ? "Approve and pay" : "Approve"}
                  </Button>
                </div>
              </div>
            )
          })()}
        </DialogContent>
      </Dialog>

      {/* 622. Change cash account */}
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
                  {accounts.filter((a) => a.isActive).map((a) => (
                    <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName} · {gh(a.currentBalance)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <div className="flex gap-3 justify-end pt-2">
              <Button variant="ghost" onClick={() => setAcctRun(null)}>Cancel</Button>
              <Button onClick={confirmAccount}>Save</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 622. Owner contribution to cover a payroll */}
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
                  {accounts.filter((a) => a.isActive).map((a) => (
                    <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName} · {gh(a.currentBalance)}</SelectItem>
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
            <div className="flex gap-3 justify-end pt-2">
              <Button variant="ghost" onClick={() => setOwnerRun(null)}>Cancel</Button>
              <Button onClick={confirmOwner} disabled={ownerBusy}>{ownerBusy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}Record contribution</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reason (cancel / unapprove) */}
      <Dialog open={reasonDlg.open} onOpenChange={(v) => { if (!v) { setReasonDlg({ open: false }); setReason("") } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{reasonDlg.kind === "unapprove" ? "Reopen run" : "Cancel run"}</DialogTitle>
            <DialogDescription>{reasonDlg.kind === "unapprove" ? "Reverses the linked expense, advance repayments, kept wages and any cash-out, and returns the run to Reopened." : "Cancels this run, removes any linked expense and reverses any advance repayments and kept wages it posted."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <FormField label={reasonDlg.kind === "unapprove" ? "Reason *" : "Reason"}><ReasonSelect options={reasonDlg.kind === "unapprove" ? REOPEN_REASONS : CANCEL_REASONS} value={reason} onChange={setReason} /></FormField>
            <div className="flex gap-3 justify-end pt-2">
              <Button variant="ghost" onClick={() => { setReasonDlg({ open: false }); setReason("") }}>Back</Button>
              <Button onClick={confirmReason}>{reasonDlg.kind === "unapprove" ? "Reopen" : "Cancel run"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 306. Opens on the Deductions figure, from either surface. */}
      <PayrollDeductionsDialog
        target={deductionsFor}
        onClose={() => setDeductionsFor(null)}
        fmt={gh}
        onChanged={async () => {
          // A deduction rewrites the line's total AND the run's totals, so both
          // have to be re-read. refreshItems already does exactly that -- it
          // reloads the open run and swaps it into the list behind the dialog.
          if (itemsRun) await refreshItems(itemsRun.genericPayrollRunId)
        }}
      />

      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}
        title="Delete this payroll run?"
        description="Permanently deletes the run and its lines. Only Draft, Reopened or Cancelled runs can be deleted."
        confirmLabel="Delete run"
        errorTitle="Could not delete run"
        onConfirm={async () => { if (deleteTarget) await performDelete(deleteTarget) }}
      />
    </div>
  )

  // A Draft run offers five actions. On desktop they are icon-only ghost
  // buttons in a table cell; on mobile that same row overflowed the card, and
  // the icon-only ones (Reopen / Cancel / Delete) carried their meaning solely
  // in a `title` tooltip, which never opens on touch. So mobile gets a
  // two-column grid and every button gets a word.
  function renderActions(r: GenericPayrollRun, mobile: boolean) {
    const cls = mobile ? "h-10 w-full" : ""
    const v = mobile ? "outline" : "ghost"
    const label = (text: string) => (mobile ? text : "")
    const buttons = (
      <>
        <Button size="sm" variant={v} className={cls} onClick={() => router.push(`/generic-payroll/${r.genericPayrollRunId}`)} title="Details"><Eye className="h-4 w-4 mr-1" />{label("Details")}</Button>
        <ViewImpactButton type="payroll" id={r.genericPayrollRunId} label={mobile} className={mobile ? "h-10 w-full border" : undefined} />
        {r.status === "Draft" && <Button size="sm" variant={v} className={cls} onClick={() => openItems(r)} title="Edit lines"><Users className="h-4 w-4 mr-1" />{label("Lines")}</Button>}
        {r.status !== "Draft" && <Button size="sm" variant={v} className={cls} onClick={() => openItems(r)} title="View lines"><Users className="h-4 w-4 mr-1" />{label("Lines")}</Button>}
        {canApprove && (r.status === "Draft" || r.status === "Reopened") && <Button size="sm" variant={v} className={`${cls} text-blue-700`} onClick={() => openPay(r, "approve")} title="Approve"><CheckCircle2 className="h-4 w-4 mr-1" />{label("Approve")}</Button>}
        {canApprove && r.status === "Approved" && <Button size="sm" variant={v} className={`${cls} text-green-700`} onClick={() => openPay(r, "pay")} title="Mark paid"><Banknote className="h-4 w-4 mr-1" />{label("Mark paid")}</Button>}
        {(canCreate || canApprove) && !["Paid", "Cancelled"].includes(r.status) && <Button size="sm" variant={v} className={`${cls} text-indigo-700`} onClick={() => { setAcctRun(r); setAcctId(r.genericCashAccountId ?? 0) }} title="Change cash account"><Wallet className="h-4 w-4 mr-1" />{label("Account")}</Button>}
        {r.status !== "Cancelled" && r.totalNetPay > 0 && <Button size="sm" variant={v} className={`${cls} text-amber-600`} onClick={() => openOwner(r)} title="Owner covers this payroll"><Coins className="h-4 w-4 mr-1" />{label("Owner covers")}</Button>}
        {(r.status === "Approved" || r.status === "Paid") && <Button size="sm" variant={v} className={`${cls} text-amber-700`} onClick={() => { setReasonDlg({ open: true, run: r, kind: "unapprove" }); setReason("") }} title="Reopen"><RotateCcw className="h-4 w-4 mr-1" />{label("Reopen")}</Button>}
        {projectLabels.enabled && r.status !== "Cancelled" && <Button size="sm" variant={v} className={`${cls} text-indigo-700`} onClick={() => setProjectFor({ kind: "PayrollRun", id: r.genericPayrollRunId, amount: Number(r.totalGrossPay) || 0, label: `Payroll ${fmtDateTime(r.periodStart, r)} → ${fmtDateTime(r.periodEnd, r)}` })} title="Project / contract (change or split, no reversal needed)"><Briefcase className="h-4 w-4 mr-1" />{label("Project")}</Button>}
        {(r.status === "Draft" || r.status === "Approved") && <Button size="sm" variant={v} className={`${cls} text-rose-600`} onClick={() => { setReasonDlg({ open: true, run: r, kind: "cancel" }); setReason("") }} title="Cancel"><XCircle className="h-4 w-4 mr-1" />{label("Cancel")}</Button>}
        {(r.status === "Draft" || r.status === "Reopened" || r.status === "Cancelled") && <Button size="sm" variant={v} className={`${cls} text-red-600`} onClick={() => setDeleteTarget(r)} title="Delete"><Trash2 className="h-4 w-4 mr-1" />{label("Delete")}</Button>}
      </>
    )
    // w-full so the grid fills MobileCardList's flex row rather than shrinking
    // to its content.
    return mobile ? <div className="grid w-full grid-cols-2 gap-2">{buttons}</div> : buttons
  }
}
