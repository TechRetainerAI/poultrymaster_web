"use client"

// The Generic Add / Edit expense form, shared by the popup on Expenses and the
// full page (/generic-expenses/new). Same fields and rules as before:
//   * saved as a Draft; approving it moves the money;
//   * Paid / Partially paid / Unpaid with the due date (448);
//   * Edit & repost of a reversed expense (520), Repeat previous (Smart repeat);
//   * project / contract, production cycle, tax.
// 686: any number of receipts (uploaded on save, then saved as the expense's
// receipt list). The description list offers only descriptions people typed
// on their own expenses, never the ones the system writes (purchases,
// recognition adjustments, payroll and other automatic expenses).

import { useEffect, useMemo, useRef, useState } from "react"
import { DollarSign, Loader2, Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SingleProjectField, EMPTY_SINGLE_PROJECT, singleAssignment, loadSingleProject, type SingleProjectValue } from "@/components/generic/projects/form-project-field"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { useBusinessDate } from "@/hooks/use-business-date"
import { useToast } from "@/hooks/use-toast"
import { PrefilledBanner, RepeatPreviousButton, ReviewMark } from "@/components/repeat/repeat-previous"
import { buildRepeatPrefill, latestEntry, repeatSubmitBlocker, unconfirmedFields, type RepeatPrefill } from "@/lib/repeat/repeat-previous"
import { FIELD_LABELS, genericExpensePolicy, type GenericExpenseForm as RepeatForm } from "@/lib/repeat/policies"
import { ExpenseReceiptsField, receiptItemsFromSaved, uploadPendingReceipts, type ReceiptItem } from "@/components/expense/expense-receipts-field"
import { PAYMENT_STATUS_LABELS, SELECTABLE_PAYMENT_STATUSES } from "@/lib/expenses/payment-status"
import {
  createExpense, getCashAccounts, getExpenseCategories, getExpenseReceipts, getExpenses, getSuppliers,
  setExpenseReceipts, updateExpense,
  type GenericCashAccount, type GenericExpense, type GenericExpenseCategory, type GenericSupplier,
} from "@/lib/api/generic"
import { getProductionCycles, type ProductionCycle } from "@/lib/api/generic-crop-production"
import { getUserContext } from "@/lib/api/config"
import { companyToday } from "@/lib/regional/business-time"
import { formatCurrency } from "@/lib/utils/currency"
import { cn } from "@/lib/utils"

type PayStatus = (typeof SELECTABLE_PAYMENT_STATUSES)[number]

// "Credit" is not offered: an expense with nothing paid is "Unpaid" (stored as Credit).
export const EXPENSE_PAY_METHODS: Array<{ value: string; label: string }> = [
  { value: "Cash", label: "Cash" },
  { value: "MoMo", label: "Mobile Money" },
  { value: "Bank", label: "Bank" },
  { value: "Card", label: "Card" },
]

type FormState = {
  expenseDate: string
  genericExpenseCategoryId: string
  amount: string
  taxRate: string
  taxAmount: string
  paymentMethod: string
  genericCashAccountId: string
  genericSupplierId: string
  paidTo: string
  paymentStatus: PayStatus
  amountPaid: string
  dueDate: string
  description: string
  notes: string
  genericProductionCycleId: string
}

const emptyForm = (): FormState => ({
  expenseDate: companyToday(), genericExpenseCategoryId: "", amount: "", taxRate: "", taxAmount: "",
  paymentMethod: "Cash",
  genericCashAccountId: "", genericSupplierId: "", paidTo: "", paymentStatus: "Paid",
  amountPaid: "", dueDate: "", description: "", notes: "", genericProductionCycleId: "",
})

const OTHER = "Other"

/**
 * Wording the system writes on expenses it makes itself, some of which carry
 * no source type: purchase mirrors ("Purchase PUR-... — Supplier", 517/681),
 * Money Out's default ("Payment to Ama (16 Nov 2026)", 249), garage outside
 * work ("Outside work for JC-0001: pads", 616), recognition reversals and the
 * tax payment. Never offered as a description to pick.
 */
const SYSTEM_DESCRIPTION = new RegExp([
  String.raw`^Purchase (PUR-|#)`,
  String.raw`^Payment to .+ \(\d{1,2} [A-Za-z]{3} \d{4}\)$`,
  String.raw`^Outside work for [A-Z]+-\d+:`,
  String.raw`^Reversal of cost recognition`,
  String.raw`^Taxes and other payments`,
].join("|"), "i")

/** Paid so far, as the list reads it. */
function paidOf(e: GenericExpense) {
  return e.paymentStatus === "NonCash" ? Number(e.amount) : Number(e.amountPaid ?? e.amount)
}

function AddExpenseDescription({ value, options, disabled, onChange }: {
  value: string
  options: string[]
  disabled?: boolean
  onChange: (description: string) => void
}) {
  const known = (v: string) => !!v && options.includes(v)
  const [choice, setChoice] = useState(() => (known(value) ? value : value ? OTHER : ""))
  const [note, setNote] = useState(() => (known(value) ? "" : value))
  useEffect(() => {
    const emitted = choice === OTHER ? note.trim() : choice
    if (emitted === (value ?? "")) return
    setChoice(known(value) ? value : value ? OTHER : "")
    setNote(known(value) ? "" : value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <div className="space-y-2">
      <Select value={choice} disabled={disabled}
        onValueChange={(v) => {
          setChoice(v)
          if (v === OTHER) onChange(note.trim())
          else { setNote(""); onChange(v) }
        }}>
        <SelectTrigger><SelectValue placeholder="What was this expense for?" /></SelectTrigger>
        <SelectContent>
          {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
          <SelectItem value={OTHER}>{OTHER} (type your own)</SelectItem>
        </SelectContent>
      </Select>
      {choice === OTHER && (
        <Input autoFocus value={note} disabled={disabled}
          onChange={(e) => { setNote(e.target.value); onChange(e.target.value.trim()) }}
          placeholder="Enter your description" />
      )}
    </div>
  )
}

export type GenericExpenseFormProps = {
  /** create: a new expense. edit: change a Draft / Rejected one. repost: a new expense filled in from a reversed one (520). */
  mode: "create" | "edit" | "repost"
  /** The expense being edited, or the reversed one being reposted. */
  source?: GenericExpense | null
  /** dialog: the footer sticks to the bottom of a scrolling popup. page: plain page flow. */
  layout: "dialog" | "page"
  /** Fill in from the last expense once loaded (the list's Repeat previous buttons). */
  repeat?: "describe" | "withAmount" | null
  /** Preselect a project / contract (Add expense from a project). */
  initialProjectId?: number | null
  /** The list page already has the expenses; the full page lets the form load them. */
  expenses?: GenericExpense[]
  onSaved: (expenseId: number | null) => void
  onCancel: () => void
  /** Extra buttons beside Cancel (e.g. "Open full page" in the popup). */
  footerExtra?: React.ReactNode
}

export function GenericExpenseForm({
  mode, source, layout, repeat, initialProjectId, expenses: givenExpenses, onSaved, onCancel, footerExtra,
}: GenericExpenseFormProps) {
  const { toast } = useToast()
  const modules = useGenericModules()
  const { enabled: projectsEnabled } = useProjectsEnabled()
  const { businessDate } = useBusinessDate()

  const editing = mode === "edit" ? source ?? null : null
  const [correcting, setCorrecting] = useState<GenericExpense | null>(mode === "repost" ? source ?? null : null)

  const [categories, setCategories] = useState<GenericExpenseCategory[]>([])
  const [suppliers, setSuppliers] = useState<GenericSupplier[]>([])
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])
  const [productionCycles, setProductionCycles] = useState<ProductionCycle[]>([])
  const [loadedExpenses, setLoadedExpenses] = useState<GenericExpense[] | null>(null)
  const [lookupsReady, setLookupsReady] = useState(false)
  const expenses = givenExpenses ?? loadedExpenses ?? []

  const [form, setForm] = useState<FormState>(emptyForm())
  const [project, setProject] = useState<SingleProjectValue>(
    initialProjectId ? { ...EMPTY_SINGLE_PROJECT, projectId: initialProjectId } : EMPTY_SINGLE_PROJECT)
  const [receipts, setReceipts] = useState<ReceiptItem[]>([])
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [prefill, setPrefill] = useState<RepeatPrefill<RepeatForm> | null>(null)
  const [prefillConfirmed, setPrefillConfirmed] = useState(false)

  useEffect(() => {
    let live = true
    Promise.all([getExpenseCategories(), getSuppliers(), getCashAccounts()])
      .then(([cs, ss, as]) => { if (live) { setCategories(cs); setSuppliers(ss); setCashAccounts(as) } })
      .catch(() => { /* the form says what is missing */ })
      .finally(() => { if (live) setLookupsReady(true) })
    const fid = getUserContext().farmId
    if (fid) getProductionCycles(fid).then((c) => { if (live) setProductionCycles(c) }).catch(() => {})
    if (!givenExpenses) getExpenses(null).then((x) => { if (live) setLoadedExpenses(x) }).catch(() => { if (live) setLoadedExpenses([]) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const activeCategories = categories.filter((c: any) => c.isActive !== false)
  const activeAccounts = cashAccounts.filter((a) => a.isActive)
  const activeSuppliers = suppliers.filter((s: any) => s.isActive !== false)

  const defaultAccountId = () => {
    const expenseDefault = modules.businessSettings?.defaultExpenseCashAccountId
    const paymentDefault = modules.businessSettings?.defaultCashAccountForPayments
    const a = (expenseDefault ? activeAccounts.find((x) => x.genericCashAccountId === expenseDefault) : null)
      ?? (paymentDefault ? activeAccounts.find((x) => x.genericCashAccountId === paymentDefault) : null)
      ?? activeAccounts[0]
    return a ? String(a.genericCashAccountId) : ""
  }

  // Own expenses only (no automatic ones), latest first, for Repeat previous.
  const previousExpense = useMemo(
    () => latestEntry(expenses.filter((e) => !e.sourceType && e.status !== "Rejected"), (e) => e.expenseDate, (e) => e.genericExpenseId),
    [expenses],
  )
  // Descriptions people typed themselves; the system's own wording is left out.
  const usedDescriptions = useMemo(() => Array.from(new Set(
    expenses.filter((e) => !e.sourceType).map((e) => (e.description ?? "").trim()).filter(Boolean),
  )).filter((d) => !SYSTEM_DESCRIPTION.test(d)).sort((a, b) => a.localeCompare(b)), [expenses])

  const createUnconfirmed = editing ? [] : unconfirmedFields(prefill, form as unknown as Partial<RepeatForm>)

  const fillFrom = (e: GenericExpense) => {
    const paid = paidOf(e)
    const balance = Math.max(Number(e.amount) - paid, 0)
    const status: PayStatus = e.paymentMethod === "Credit" && paid <= 0 ? "Unpaid" : balance > 0 ? "PartiallyPaid" : "Paid"
    setForm({
      expenseDate: (e.expenseDate ?? "").slice(0, 10),
      genericExpenseCategoryId: String(e.genericExpenseCategoryId ?? ""),
      amount: String(e.amount ?? ""),
      paymentMethod: e.paymentMethod === "Credit" ? "Cash" : e.paymentMethod,
      genericCashAccountId: e.genericCashAccountId ? String(e.genericCashAccountId) : defaultAccountId(),
      genericSupplierId: e.genericSupplierId ? String(e.genericSupplierId) : "",
      paidTo: e.paidTo ?? "",
      paymentStatus: status,
      amountPaid: status === "PartiallyPaid" ? String(paid) : "",
      dueDate: (e.dueDate ?? "").slice(0, 10),
      description: e.description ?? "",
      notes: e.notes ?? "",
      taxRate: String((e as any).taxRate ?? ""),
      taxAmount: String((e as any).taxAmount ?? ""),
      genericProductionCycleId: String((e as any).genericProductionCycleId ?? ""),
    })
  }

  const applyRepeat = (includeAmount: boolean) => {
    if (!previousExpense) return
    const today = businessDate || companyToday()
    const p = buildRepeatPrefill(genericExpensePolicy({ includeAmount }), previousExpense, {
      businessDate: today,
      valid: {
        supplier: new Set(activeSuppliers.map((x) => String(x.genericSupplierId))),
        cashAccount: new Set(activeAccounts.map((a) => String(a.genericCashAccountId))),
        category: new Set(activeCategories.map((c) => String(c.genericExpenseCategoryId))),
      },
    })
    setFormError(null)
    setForm({ ...emptyForm(), expenseDate: today, genericCashAccountId: includeAmount ? "" : defaultAccountId(),
      ...(p.values as Partial<FormState>) })
    setPrefill(p); setPrefillConfirmed(false)
  }

  const clearPrefill = () => {
    setPrefill(null); setPrefillConfirmed(false); setFormError(null)
    setForm({ ...emptyForm(), genericCashAccountId: defaultAccountId() })
  }

  // Fill the form once the lookups are in (the default account needs them).
  const initialised = useRef(false)
  useEffect(() => {
    if (initialised.current || !lookupsReady) return
    if (repeat && !givenExpenses && loadedExpenses === null) return   // wait for the last expense
    initialised.current = true
    if (source && (mode === "edit" || mode === "repost")) {
      fillFrom(source)
      getExpenseReceipts(source.genericExpenseId)
        .then((list) => setReceipts(receiptItemsFromSaved(list.length ? list : source.receiptUrl ? [{ url: source.receiptUrl }] : [])))
        .catch(() => setReceipts(source.receiptUrl ? receiptItemsFromSaved([{ url: source.receiptUrl }]) : []))
      if (mode === "edit" && projectsEnabled) void loadSingleProject("Expense", source.genericExpenseId).then(setProject)
      return
    }
    setForm({ ...emptyForm(), genericCashAccountId: defaultAccountId() })
    if (repeat) applyRepeat(repeat === "withAmount")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupsReady, loadedExpenses])

  // An approved expense with a supplier payment applied keeps its money as it is.
  const moneyLocked = !!editing && editing.status === "Approved" && Number(editing.paymentsApplied ?? 0) > 0
  const amountNum = Number(form.amount) || 0
  const unpaid = form.paymentStatus === "Unpaid"
  const amountPaidNow = form.paymentStatus === "Paid" ? amountNum : unpaid ? 0 : Number(form.amountPaid) || 0
  const approvalThreshold = modules.businessSettings?.requireApprovalAboveAmount ?? null
  const exceedsThreshold = approvalThreshold !== null && approvalThreshold > 0 && amountNum > approvalThreshold

  const validate = (): string | null => {
    if (!form.genericExpenseCategoryId) return "Select a category."
    if (amountNum <= 0) return "Enter an amount greater than zero."
    if (!form.description.trim()) return "Enter a description."
    if (form.paymentStatus === "PartiallyPaid" && (amountPaidNow <= 0 || amountPaidNow >= amountNum))
      return "For a part payment, the amount paid must be more than 0 and less than the amount."
    if (!unpaid && !form.genericCashAccountId) return "Select the cash account this expense is paid from."
    if (form.paymentStatus !== "Paid" && !form.genericSupplierId)
      return "Select a supplier if you want this unpaid expense to appear in Supplier Balances."
    return null
  }

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!editing) {
      const repeatBlock = repeatSubmitBlocker(prefill, form as unknown as Partial<RepeatForm>, prefillConfirmed, FIELD_LABELS.genericExpense)
      if (repeatBlock) { setFormError(repeatBlock); return }
    }
    const problem = validate()
    if (problem) { setFormError(problem); return }
    setSaving(true); setFormError(null)

    // 686: upload the picked receipts first; the expense keeps the main one in receiptUrl.
    let receiptList: { url: string; fileName?: string | null }[]
    try { receiptList = await uploadPendingReceipts(receipts) }
    catch (e: any) { setSaving(false); setFormError(e?.message ?? "Could not upload the receipts."); return }

    const input = {
      expenseDate: form.expenseDate,
      genericExpenseCategoryId: Number(form.genericExpenseCategoryId),
      genericSupplierId: form.genericSupplierId ? Number(form.genericSupplierId) : null,
      description: form.description.trim(),
      amount: amountNum,
      paidTo: form.genericSupplierId ? null : ((editing ?? correcting)?.paidTo ?? null),
      paymentMethod: unpaid ? "Credit" : form.paymentMethod,
      genericCashAccountId: unpaid ? null : Number(form.genericCashAccountId),
      notes: form.notes.trim() || null,
      receiptUrl: receiptList[0]?.url ?? null,
      amountPaid: form.paymentStatus === "Paid" ? null : amountPaidNow,
      dueDate: form.paymentStatus === "Paid" ? null : (form.dueDate || null),
      taxAmount: Number(form.taxAmount) || null,
      taxRate: Number(form.taxRate) || null,
      genericProductionCycleId: form.genericProductionCycleId ? Number(form.genericProductionCycleId) : null,
      projects: projectsEnabled ? singleAssignment(project) : undefined,
    }
    try {
      let id: number | null
      if (editing) {
        await updateExpense(editing.genericExpenseId, input)
        id = editing.genericExpenseId
      } else {
        const created = await createExpense({ ...input, correctsExpenseId: correcting?.genericExpenseId ?? null })
        id = created?.genericExpenseId ?? null
      }
      let receiptsSaved = true
      if (id != null) {
        try { await setExpenseReceipts(id, receiptList) } catch { receiptsSaved = false }
      }
      toast(editing
        ? { title: "Expense updated", description: editing.status === "Approved" ? "Cash and supplier balances follow the change." : undefined }
        : {
          title: `Expense #${id ?? ""} created as Draft${correcting ? ` (reposts #${correcting.genericExpenseId})` : ""}`,
          description: "Approve it to take the money from the cash account and put any unpaid part on the supplier.",
        })
      if (!receiptsSaved && receiptList.length > 1) {
        toast({ title: "Only the main receipt was saved", description: "Open the expense and add the other receipts again.", variant: "destructive" })
      }
      onSaved(id)
    } catch (e: any) {
      setFormError(e?.message ?? String(e))
    } finally { setSaving(false) }
  }

  const fields = (
    <>
      <div className="rounded-xl border border-slate-200 overflow-hidden">
        <div className="bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Date</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-white">
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Expense Date *</Label>
            <Input type="date" value={form.expenseDate} onChange={(e) => setForm((f) => ({ ...f, expenseDate: e.target.value }))} required disabled={saving} />
          </div>
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 overflow-hidden">
        <div className="bg-green-600 px-4 py-2 text-sm font-semibold text-white">Category &amp; Payment</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-white">
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Category *</Label>
            <Select value={form.genericExpenseCategoryId} onValueChange={(v) => setForm((f) => ({ ...f, genericExpenseCategoryId: v }))}>
              <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
              <SelectContent>
                {activeCategories.length === 0 && <SelectItem value="none" disabled>No categories yet (Setup → Expense categories)</SelectItem>}
                {activeCategories.map((c) => <SelectItem key={c.genericExpenseCategoryId} value={String(c.genericExpenseCategoryId)}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {activeCategories.find((c) => String(c.genericExpenseCategoryId) === form.genericExpenseCategoryId)?.name?.toLowerCase().includes("other") && (
              <Input placeholder="Specify the expense category…" maxLength={200}
                value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                disabled={saving} />
            )}
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Amount *<ReviewMark show={createUnconfirmed.includes("amount")} /></Label>
            <NumberInput step="0.01" min="0" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
              placeholder="0.00" required disabled={saving || moneyLocked} className="max-w-[200px]" />
            {exceedsThreshold && (
              <div className="text-xs text-amber-700">Exceeds approval threshold of {approvalThreshold!.toFixed(2)} — will require manager approval.</div>
            )}
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Tax</Label>
            <div className="flex items-center gap-2">
              <NumberInput step="0.01" min="0" value={form.taxAmount} onChange={(e) => setForm((f) => ({ ...f, taxAmount: e.target.value }))}
                placeholder="0.00" disabled={saving || moneyLocked} className="max-w-[120px]" />
              {form.taxRate && <span className="text-xs text-slate-500">({form.taxRate}%)</span>}
            </div>
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Payment Method *</Label>
            <Select value={form.paymentMethod} onValueChange={(v) => setForm((f) => ({ ...f, paymentMethod: v }))} disabled={saving || unpaid || moneyLocked}>
              <SelectTrigger><SelectValue placeholder="Select payment method" /></SelectTrigger>
              <SelectContent>
                {EXPENSE_PAY_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Pay from cash account{unpaid ? "" : " *"}<ReviewMark show={createUnconfirmed.includes("genericCashAccountId")} /></Label>
            <Select value={unpaid ? "none" : (form.genericCashAccountId || "none")} disabled={saving || unpaid || moneyLocked}
              onValueChange={(v) => setForm((f) => ({ ...f, genericCashAccountId: v === "none" ? "" : v }))}>
              <SelectTrigger><SelectValue placeholder="Select cash account" /></SelectTrigger>
              <SelectContent>
                {unpaid && <SelectItem value="none">None (no cash movement)</SelectItem>}
                {!unpaid && <SelectItem value="none" disabled>Select cash account</SelectItem>}
                {activeAccounts.map((a) => (
                  <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>
                    {a.accountName} ({formatCurrency(Number(a.currentBalance ?? 0))})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="text-xs text-slate-500">
              {unpaid ? "Nothing is paid now: the whole amount is owed to the supplier." : "Posts a cash-out and reduces the account balance when the expense is approved."}
            </div>
          </div>
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 overflow-hidden">
        <div className="bg-sky-600 px-4 py-2 text-sm font-semibold text-white">Supplier &amp; Payment Status</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-white">
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Supplier / Paid To</Label>
            <Select value={form.genericSupplierId || "none"} disabled={saving || moneyLocked}
              onValueChange={(v) => setForm((f) => ({ ...f, genericSupplierId: v === "none" ? "" : v }))}>
              <SelectTrigger><SelectValue placeholder="Not linked to a supplier" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not linked to a supplier</SelectItem>
                {activeSuppliers.map((s) => <SelectItem key={s.genericSupplierId} value={String(s.genericSupplierId)}>{s.supplierName}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Payment Status *<ReviewMark show={createUnconfirmed.includes("paymentStatus")} /></Label>
            <Select value={form.paymentStatus} disabled={saving || moneyLocked}
              onValueChange={(v) => setForm((f) => ({ ...f, paymentStatus: v as PayStatus }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {SELECTABLE_PAYMENT_STATUSES.map((st) => <SelectItem key={st} value={st}>{PAYMENT_STATUS_LABELS[st]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Amount Paid {form.paymentStatus === "PartiallyPaid" ? "*" : ""}</Label>
            <NumberInput step="0.01" min="0"
              value={form.paymentStatus === "PartiallyPaid" ? form.amountPaid : (form.paymentStatus === "Paid" ? form.amount : "0")}
              onChange={(e) => setForm((f) => ({ ...f, amountPaid: e.target.value }))}
              placeholder="0.00" disabled={saving || moneyLocked || form.paymentStatus !== "PartiallyPaid"} className="max-w-[200px]" />
            <div className="text-xs text-slate-500">Balance: {formatCurrency(Math.max(amountNum - amountPaidNow, 0))}</div>
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium text-slate-700">Due Date</Label>
            <Input type="date" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))}
              disabled={saving || form.paymentStatus === "Paid"} />
            <div className="text-xs text-slate-500">Overrides the supplier&apos;s payment terms.</div>
          </div>
          {form.paymentStatus !== "Paid" && !form.genericSupplierId && (
            <div className="md:col-span-2 self-end">
              <Alert>
                <AlertDescription className="text-sm">
                  Select a supplier if you want this unpaid expense to appear in Supplier Balances.
                </AlertDescription>
              </Alert>
            </div>
          )}
          {moneyLocked && (
            <div className="md:col-span-3">
              <Alert>
                <AlertDescription className="text-sm">
                  A supplier payment is applied to this expense, so its amount, payment and supplier are locked.
                  Reverse that payment on Supplier Payments to change them.
                </AlertDescription>
              </Alert>
            </div>
          )}
        </div>
      </div>
      {productionCycles.length > 0 && (
        <div className="rounded-xl border border-slate-200 overflow-hidden">
          <div className="bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">Production Cycle</div>
          <div className="p-4 bg-white space-y-2">
            <Label className="text-sm font-medium text-slate-700">Related Production Cycle</Label>
            <Select value={form.genericProductionCycleId || "__none__"} disabled={saving}
              onValueChange={(v) => setForm((f) => ({ ...f, genericProductionCycleId: v === "__none__" ? "" : v }))}>
              <SelectTrigger><SelectValue placeholder="Not related to crop production" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Not related to crop production</SelectItem>
                {productionCycles.filter((c) => c.status !== "Cancelled" && c.status !== "Finalized").map((c) => (
                  <SelectItem key={c.genericProductionCycleId} value={String(c.genericProductionCycleId)}>
                    {c.cycleName} {c.productName ? `(${c.productName})` : ""} — {c.status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-slate-500">Link this expense to a crop production cycle to track production costs.</p>
          </div>
        </div>
      )}
      {projectsEnabled && (
        <div className="rounded-xl border border-slate-200 overflow-hidden">
          <div className="bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Project / Contract</div>
          <div className="p-4 bg-white">
            <SingleProjectField value={project} onChange={setProject} amount={amountNum} label="Related project / contract"
              budgetCheck={{ kind: "Expense", expenseCategoryId: Number(form.genericExpenseCategoryId) || null, excludeExpenseId: editing?.genericExpenseId ?? null }}
              hint="Recorded once, for the company. This only says which project the cost belongs to; share it to split one bill between projects." />
          </div>
        </div>
      )}
      <div className="rounded-xl border border-slate-200 overflow-hidden">
        <div className="bg-amber-600 px-4 py-2 text-sm font-semibold text-white">Description</div>
        <div className="p-4 bg-white space-y-4">
          {!editing ? (
            <AddExpenseDescription value={form.description} options={usedDescriptions} disabled={saving}
              onChange={(description) => setForm((f) => ({ ...f, description }))} />
          ) : (
            <Textarea value={form.description} maxLength={500} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Enter expense description..." rows={3} required disabled={saving} />
          )}
          <div className="space-y-2">
            <Label htmlFor="expense-notes" className="text-sm font-medium text-slate-700">Notes</Label>
            <Textarea id="expense-notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="Write as much as you need: details, context, follow-ups…" rows={6}
              className="min-h-[140px] resize-y" disabled={saving} />
            <p className="text-xs text-slate-500">Optional, no length limit. Kept with the expense and shown on its details page.</p>
          </div>
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 overflow-hidden">
        <div className="bg-teal-600 px-4 py-2 text-sm font-semibold text-white">Receipts</div>
        <div className="p-4 bg-white">
          <ExpenseReceiptsField value={receipts} onChange={setReceipts} disabled={saving} />
        </div>
      </div>
    </>
  )

  const banners = (
    <>
      {formError && <Alert variant="destructive" className="shrink-0"><AlertDescription>{formError}</AlertDescription></Alert>}
      {correcting && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          <span>
            Expense #{correcting.genericExpenseId}{correcting.reversalNumber ? ` (${correcting.reversalNumber})` : ""} was reversed.
            Fix what was wrong and save: the new expense is a Draft linked to it, and approving it moves the money.
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setCorrecting(null)}>Save as an unlinked expense</Button>
        </div>
      )}
      {prefill && !editing && (
        <div className="shrink-0">
          <PrefilledBanner prefill={prefill} fieldLabels={FIELD_LABELS.genericExpense}
            unconfirmed={createUnconfirmed} confirmed={prefillConfirmed} onConfirmedChange={setPrefillConfirmed}
            onClear={clearPrefill} />
        </div>
      )}
      {mode === "create" && !prefill && !correcting && previousExpense && (
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          <RepeatPreviousButton available={!!previousExpense}
            label={genericExpensePolicy({ includeAmount: false }).describe(previousExpense)}
            onClick={() => applyRepeat(false)} />
          <Button type="button" variant="ghost" size="sm" className="text-xs text-slate-600" onClick={() => applyRepeat(true)}
            title="Also copy the amount, cash account and paid status — each marked for you to check.">
            …incl. amount
          </Button>
        </div>
      )}
    </>
  )

  const footer = (
    <div className={cn("flex flex-wrap gap-3 justify-end", layout === "dialog" ? "shrink-0 border-t pt-3 mt-2" : "pt-2")}>
      {footerExtra}
      <Button type="button" onClick={onCancel} className="bg-red-600 hover:bg-red-700 text-white" disabled={saving}>Cancel</Button>
      <Button type="submit" disabled={saving || !lookupsReady}>
        {saving
          ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{editing ? "Saving..." : "Creating..."}</>
          : editing ? <><Pencil className="w-4 h-4 mr-2" />Save Changes</> : <><DollarSign className="w-4 h-4 mr-2" />Create Expense</>}
      </Button>
    </div>
  )

  if (layout === "dialog") {
    return (
      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-3">
        {banners}
        <div className="min-h-0 flex-1 overflow-y-auto space-y-4 pr-2">{fields}</div>
        {footer}
      </form>
    )
  }
  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {banners}
      {!lookupsReady
        ? <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        : fields}
      {footer}
    </form>
  )
}
