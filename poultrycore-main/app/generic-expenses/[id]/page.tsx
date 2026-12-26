"use client"

// One Generic expense, on its own page (opened from the eye on Expenses), laid
// out like a sale's page: status and actions on top, what was spent on the
// left, the money and the record on the right. 689: every receipt on the
// expense, and more can be added at any status (a receipt moves no money).

export const dynamic = "force-dynamic"

import { PrintLogoHeader } from "@/components/company/company-logo"
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  ArrowLeft, Banknote, Check, History, Loader2, Pencil, Printer, Receipt, RotateCcw, Save, Trash2, Undo2, X,
} from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { ProjectAssignmentCard } from "@/components/generic/projects/project-assignment-card"
import { ReversePurchaseDialog } from "@/components/purchases/reverse-purchase-dialog"
import { RecordPaymentDialog, type CashAccountOption } from "@/components/balances/record-payment-dialog"
import { PaymentHistoryDialog } from "@/components/balances/payment-history-dialog"
import { ExpenseReceiptsField, receiptItemsFromSaved, uploadPendingReceipts, type ReceiptItem } from "@/components/expense/expense-receipts-field"
import { EXPENSE_PAY_METHODS } from "@/components/generic/expenses/generic-expense-form"
import {
  approveExpense, deleteExpense, getCashAccounts, getExpensePurchaseProducts, getExpenseReceipts, getExpenses,
  rejectExpense, setExpenseReceipts,
  type ExpensePurchaseProducts, type GenericCashAccount, type GenericExpense,
} from "@/lib/api/generic"
import { expenseSourceLabel, policyShortLabel } from "@/lib/api/generic-costing"
import { getUserContext } from "@/lib/api/config"
import { getSelectedCurrency } from "@/lib/utils/currency"
import { fmtMoney } from "@/lib/currency"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"

const fmt = (n: number) => fmtMoney(n)
const dash = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v))
const methodLabel = (m?: string | null) =>
  m === "Credit" ? "Credit (unpaid)" : EXPENSE_PAY_METHODS.find((x) => x.value === m)?.label ?? (m || "—")

function statusBadgeClass(s: string) {
  switch (s) {
    case "Approved":  return "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
    case "Rejected":  return "bg-rose-100 text-rose-800 hover:bg-rose-100"
    case "Reversed":  return "bg-slate-200 text-slate-800 hover:bg-slate-200"
    case "Submitted": return "bg-sky-100 text-sky-800 hover:bg-sky-100"
    default:          return "bg-slate-100 text-slate-800 hover:bg-slate-100"
  }
}

export default function GenericExpenseDetailPage() {
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const id = Number(params.id)
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const { can } = usePermissions()
  const canCreate = can("generic.expenses.create" as any)
  const canEdit = can("generic.expenses.edit" as any)
  const canDelete = can("generic.expenses.delete" as any)
  const canApprove = can("generic.expenses.approve" as any)
  const canReverse = can("generic.expenses.reverse" as any)
  const canPay = can("generic.supplier-payments.create")

  const [e, setE] = useState<GenericExpense | null>(null)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [purchase, setPurchase] = useState<ExpensePurchaseProducts | null>(null)
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])
  const [receipts, setReceipts] = useState<ReceiptItem[]>([])
  const [savedReceipts, setSavedReceipts] = useState<string>("[]")
  const [savingReceipts, setSavingReceipts] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState("")
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [reverseOpen, setReverseOpen] = useState(false)
  const [payOpen, setPayOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  const loadReceipts = async (fallback?: string | null) => {
    try {
      const list = await getExpenseReceipts(id)
      const items = receiptItemsFromSaved(list.length ? list : fallback ? [{ url: fallback }] : [])
      setReceipts(items); setSavedReceipts(JSON.stringify(items.map((r) => r.url)))
    } catch {
      const items = receiptItemsFromSaved(fallback ? [{ url: fallback }] : [])
      setReceipts(items); setSavedReceipts(JSON.stringify(items.map((r) => r.url)))
    }
  }

  const load = async () => {
    setLoading(true)
    try {
      // The list carries everything the page shows (reversal, repost links, payments applied).
      const all = await getExpenses(null)
      const row = all.find((x) => x.genericExpenseId === id) ?? null
      setE(row)
      if (row) {
        await loadReceipts(row.receiptUrl)
        setPurchase(row.sourceType === "Purchase" ? await getExpensePurchaseProducts(id).catch(() => null) : null)
      }
    } catch (err: any) {
      toast({ title: "Could not load the expense", description: err?.message ?? String(err), variant: "destructive" })
    } finally { setLoading(false) }
  }

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    void load()
    getCashAccounts().then(setCashAccounts).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, id])

  const paid = e ? (e.paymentStatus === "NonCash" ? Number(e.amount) : Number(e.amountPaid ?? e.amount)) : 0
  const balance = e ? Math.max(Number(e.amount) - paid, 0) : 0
  const own = !!e && !e.sourceType
  const reversed = !!e?.expenseReversalId
  const shownStatus = reversed ? "Reversed" : (e?.status ?? "")
  const draft = e?.status === "Draft" || e?.status === "Submitted"
  const editable = own && (draft || e?.status === "Rejected")
  const isOverdue = !!e && e.status === "Approved" && !!e.dueDate && balance > 0 && new Date(e.dueDate) < new Date(new Date().toDateString())
  const payable = !!e && e.status === "Approved" && own && !!e.genericSupplierId && balance > 0
  const receiptsDirty = JSON.stringify(receipts.map((r) => r.url ?? r.key)) !== savedReceipts
  const canAttach = canCreate || canEdit
  const activeAccounts = useMemo(() => cashAccounts.filter((a) => a.isActive), [cashAccounts])

  const onApprove = async () => {
    setActing(true)
    try { await approveExpense(id); toast({ title: `Expense #${id} approved.` }); await load() }
    catch (err: any) { toast({ title: "Approve failed", description: err?.message ?? String(err), variant: "destructive" }) }
    finally { setActing(false) }
  }
  const onReject = async () => {
    if (!rejectReason.trim()) return
    setActing(true)
    try { await rejectExpense(id, rejectReason.trim()); setRejectOpen(false); setRejectReason(""); toast({ title: `Expense #${id} rejected.` }); await load() }
    catch (err: any) { toast({ title: "Reject failed", description: err?.message ?? String(err), variant: "destructive" }) }
    finally { setActing(false) }
  }
  const onDelete = async () => {
    setActing(true)
    try { await deleteExpense(id); toast({ title: "Expense deleted" }); router.push("/generic-expenses") }
    catch (err: any) { toast({ title: "Delete failed", description: err?.message ?? String(err), variant: "destructive" }); setActing(false) }
  }
  const onSaveReceipts = async () => {
    setSavingReceipts(true)
    try {
      const list = await uploadPendingReceipts(receipts)
      const saved = await setExpenseReceipts(id, list)
      const items = receiptItemsFromSaved(saved)
      setReceipts(items); setSavedReceipts(JSON.stringify(items.map((r) => r.url)))
      toast({ title: saved.length ? `${saved.length} receipt${saved.length === 1 ? "" : "s"} saved` : "Receipts removed" })
    } catch (err: any) {
      toast({ title: "Could not save the receipts", description: err?.message ?? String(err), variant: "destructive" })
    } finally { setSavingReceipts(false) }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 pb-16 lg:pb-6">
          <Link href="/generic-expenses" className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2 print:hidden">
            <ArrowLeft className="h-3 w-3 mr-1" /> Back to expenses
          </Link>

          <PrintLogoHeader />
          {loading && !e ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : !e ? (
            <Card><CardContent className="py-8 text-center text-slate-500">Expense not found.</CardContent></Card>
          ) : (
            <>
              {reversed && (
                <div className="mb-4 rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700">
                  <strong>Reversed</strong>{e.reversalNumber ? ` (${e.reversalNumber})` : ""}: its cost is off Profit &amp; Loss and its money was handled on reversal.
                  {e.correctedByExpenseId
                    ? <> Reposted as <Link href={`/generic-expenses/${e.correctedByExpenseId}`} className="font-medium text-blue-700 underline">expense #{e.correctedByExpenseId}</Link>.</>
                    : own ? " Was it entered wrongly? Use \"Edit & repost\" to enter it again, corrected." : ""}
                </div>
              )}
              {e.status === "Rejected" && e.rejectionReason && (
                <div className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                  <strong>Rejected:</strong> {e.rejectionReason}. Edit it and it goes back to Draft.
                </div>
              )}

              <div className="mb-4 flex items-start justify-between flex-wrap gap-2">
                <div>
                  <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                    <Receipt className="h-6 w-6 text-red-600" />
                    Expense #{e.genericExpenseId}
                    <Badge className={statusBadgeClass(shownStatus)}>{shownStatus}</Badge>
                  </h1>
                  <p className="text-sm text-slate-500">
                    {fmtDateTime(e.expenseDate, e)} · {e.sourceType ? expenseSourceLabel(e.sourceType) : "Manual expense"}
                    {e.correctsExpenseId != null && <> · reposts <Link href={`/generic-expenses/${e.correctsExpenseId}`} className="text-blue-700 hover:underline">expense #{e.correctsExpenseId}</Link></>}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 print:hidden">
                  {canEdit && editable && (
                    <Button variant="outline" disabled={acting} asChild>
                      <Link href={`/generic-expenses/new?edit=${id}`}><Pencil className="h-4 w-4 mr-1" /> Edit</Link>
                    </Button>
                  )}
                  {canApprove && draft && (
                    <Button onClick={onApprove} disabled={acting} className="bg-emerald-600 hover:bg-emerald-700"
                      title="Take the money from the cash account and put any unpaid part on the supplier">
                      {acting ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Check className="h-4 w-4 mr-1" />} Approve
                    </Button>
                  )}
                  {canApprove && draft && (
                    <Button variant="outline" disabled={acting} onClick={() => { setRejectReason(""); setRejectOpen(true) }}>
                      <X className="h-4 w-4 mr-1" /> Reject
                    </Button>
                  )}
                  {canPay && payable && (
                    <Button variant="outline" onClick={() => setPayOpen(true)}><Banknote className="h-4 w-4 mr-1" /> Record payment</Button>
                  )}
                  {Number(e.paymentsApplied ?? 0) > 0 && (
                    <Button variant="outline" onClick={() => setHistoryOpen(true)}><History className="h-4 w-4 mr-1" /> Payments</Button>
                  )}
                  {canReverse && own && e.status === "Approved" && !reversed && (
                    <Button variant="outline" disabled={acting} onClick={() => setReverseOpen(true)}><Undo2 className="h-4 w-4 mr-1" /> Reverse</Button>
                  )}
                  {canCreate && own && reversed && !e.correctedByExpenseId && (
                    <Button variant="outline" asChild>
                      <Link href={`/generic-expenses/new?corrects=${id}`}><RotateCcw className="h-4 w-4 mr-1" /> Edit &amp; repost</Link>
                    </Button>
                  )}
                  {canDelete && editable && (
                    <Button variant="outline" className="text-red-600" disabled={acting} onClick={() => setDeleteOpen(true)}>
                      <Trash2 className="h-4 w-4 mr-1" /> Delete
                    </Button>
                  )}
                  <ViewImpactButton type="expense" id={id} label className="border" />
                  <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" /> Print</Button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-7 gap-4">
                <div className="lg:col-span-4 space-y-4">
                  <Card>
                    <CardHeader className="pb-1"><CardTitle className="text-xs uppercase tracking-wide text-slate-500">Expense</CardTitle></CardHeader>
                    <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
                      <Field label="Description" className="sm:col-span-2"><span className="font-medium">{dash(e.description)}</span></Field>
                      <Field label="Category">{dash(e.categoryName)}</Field>
                      <Field label="Date">{fmtDateTime(e.expenseDate, e)}</Field>
                      <Field label="Supplier / Paid to">{e.supplierName || e.paidTo || "—"}</Field>
                      <Field label="Payment method">{methodLabel(e.paymentMethod)}</Field>
                      <Field label="Paid from">{e.cashAccountName || (e.paymentMethod === "Credit" ? "None (owed to the supplier)" : "—")}</Field>
                      <Field label="Due date">{e.dueDate ? fmtDateTime(e.dueDate, e) : "—"}</Field>
                      {e.notes && <Field label="Notes" className="sm:col-span-2"><span className="whitespace-pre-wrap break-words">{e.notes}</span></Field>}
                    </CardContent>
                  </Card>

                  {/* 614: an expense made by a purchase shows what was bought */}
                  {purchase && (
                    <Card>
                      <CardHeader className="pb-1">
                        <CardTitle className="text-xs uppercase tracking-wide text-slate-500 flex flex-wrap items-center justify-between gap-2">
                          <span>Products purchased</span>
                          <Link href={`/generic-purchases/${purchase.purchaseId}`} className="normal-case tracking-normal text-blue-700 hover:underline">
                            {purchase.reference}{purchase.supplier ? ` · ${purchase.supplier}` : ""}
                          </Link>
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2 text-sm">
                        {purchase.lines.map((l) => (
                          <div key={l.lineId} className="flex items-start justify-between gap-3 border-t pt-2 first:border-t-0 first:pt-0">
                            <div className="min-w-0">
                              <div className="font-medium text-slate-800">{l.product}</div>
                              <div className="text-xs text-slate-500">
                                {Number(l.quantity).toLocaleString()} {l.unit ?? ""} × {fmt(Number(l.unitCost))} = {fmt(Number(l.lineTotal))}
                                {l.tracksStock && l.recognitionPolicy && <> · {policyShortLabel(l.recognitionPolicy)}</>}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <div className={cn("font-semibold tabular-nums", Number(l.expensed) > 0 ? "text-slate-800" : "text-slate-400")}>{fmt(Number(l.expensed))}</div>
                              <div className="text-[10px] text-slate-500">{Number(l.expensed) > 0 ? "in this expense" : "expensed when used / sold"}</div>
                            </div>
                          </div>
                        ))}
                        <div className="text-right text-xs text-slate-500">Purchase total {fmt(Number(purchase.total))}</div>
                      </CardContent>
                    </Card>
                  )}

                  {/* 689: receipts -- any number, at any status */}
                  <Card>
                    <CardHeader className="pb-1">
                      <CardTitle className="text-xs uppercase tracking-wide text-slate-500 flex items-center justify-between gap-2">
                        <span>Receipts ({receipts.length})</span>
                        {canAttach && receiptsDirty && (
                          <span className="flex gap-2 normal-case tracking-normal">
                            <Button size="sm" variant="ghost" disabled={savingReceipts} onClick={() => void loadReceipts(e.receiptUrl)}>Undo</Button>
                            <Button size="sm" disabled={savingReceipts} onClick={onSaveReceipts}>
                              {savingReceipts ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Save className="h-4 w-4 mr-1" />} Save receipts
                            </Button>
                          </span>
                        )}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ExpenseReceiptsField value={receipts} onChange={setReceipts} disabled={savingReceipts} readOnly={!canAttach}
                        label="" />
                      {canAttach && <p className="mt-2 text-xs text-slate-500">Adding or removing a receipt changes no money, so it works on approved and reversed expenses too.</p>}
                    </CardContent>
                  </Card>
                </div>

                <div className="lg:col-span-3 space-y-4">
                  <Card>
                    <CardHeader className="pb-1"><CardTitle className="text-xs uppercase tracking-wide text-slate-500">Totals</CardTitle></CardHeader>
                    <CardContent>
                      <dl className="space-y-1 text-sm">
                        <Row label="Amount" value={fmt(Number(e.amount))} bold />
                        {Number((e as any).taxAmount ?? 0) > 0 && <Row label={`Tax${(e as any).taxRate ? ` (${(e as any).taxRate}%)` : ""}`} value={fmt(Number((e as any).taxAmount))} />}
                        <Row label="Paid" value={fmt(paid)} valueClass="text-emerald-700" />
                        <Row label="Balance owed" value={fmt(balance)} valueClass={balance > 0 ? (isOverdue ? "text-red-700 font-bold" : "text-amber-700 font-bold") : ""} />
                      </dl>
                      <div className="mt-3 text-sm text-slate-600">
                        Payment status: <strong>{e.paymentStatus === "NonCash" ? "Non-cash" : balance <= 0 ? "Paid" : isOverdue ? "Overdue" : paid > 0 ? "Partially paid" : "Unpaid"}</strong>
                      </div>
                    </CardContent>
                  </Card>

                  <ProjectAssignmentCard documentType="Expense" documentId={id} amount={Number(e.amount) || 0}
                    note="Supplier payments on this expense follow its project." />

                  <Card>
                    <CardHeader className="pb-1"><CardTitle className="text-xs uppercase tracking-wide text-slate-500">Record</CardTitle></CardHeader>
                    <CardContent className="space-y-1 text-sm text-slate-700">
                      <div>Entered: {fmtDateTime(e.createdAt, e)}</div>
                      {e.approvedBy && <div>Approved by {e.approvedBy}{e.approvedAt ? ` · ${fmtDateTime(e.approvedAt, e)}` : ""}</div>}
                      {e.sourceType && <div>Made by: {expenseSourceLabel(e.sourceType)}</div>}
                      {e.correctsExpenseId && <div>Reposts reversed expense <Link className="text-blue-700 hover:underline" href={`/generic-expenses/${e.correctsExpenseId}`}>#{e.correctsExpenseId}</Link></div>}
                      {e.correctedByExpenseId && <div>Reposted as <Link className="text-blue-700 hover:underline" href={`/generic-expenses/${e.correctedByExpenseId}`}>#{e.correctedByExpenseId}</Link></div>}
                    </CardContent>
                  </Card>
                </div>
              </div>
            </>
          )}

          {/* Reject */}
          <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Reject expense?</DialogTitle>
                <DialogDescription>A rejected expense moves no money. You can edit it later and it goes back to Draft.</DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label>Reason *</Label>
                <Textarea value={rejectReason} maxLength={500} rows={3} onChange={(ev) => setRejectReason(ev.target.value)} placeholder="Why is it rejected?" />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
                <Button className="bg-rose-600 hover:bg-rose-700" disabled={!rejectReason.trim() || acting} onClick={onReject}>Reject</Button>
              </div>
            </DialogContent>
          </Dialog>

          {/* Delete (drafts and rejected only) */}
          <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete expense #{id}?</AlertDialogTitle>
                <AlertDialogDescription>It moved no money yet; the record is removed.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={onDelete}>Delete</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          {e && payOpen && (
            <RecordPaymentDialog
              open={payOpen}
              onOpenChange={setPayOpen}
              module="generic"
              side="supplier"
              party={{
                partyId: e.genericSupplierId!,
                partyName: e.supplierName ?? e.paidTo ?? "Supplier",
                paymentTermsDays: 0,
                totalBalance: balance,
                openDocumentCount: 1,
                overdueAmount: isOverdue ? balance : 0,
                totalInvoiced: Number(e.amount),
                totalPaid: paid,
              }}
              singleDocument={{
                documentType: "Expense",
                documentId: e.genericExpenseId,
                reference: `E${e.genericExpenseId}`,
                documentDate: e.expenseDate,
                label: e.description || e.categoryName || "Expense",
                totalAmount: Number(e.amount),
                amountPaid: paid,
                balance,
                dueDate: e.dueDate ?? null,
                ageDays: Math.max(Math.floor((Date.now() - new Date(e.expenseDate).getTime()) / 86_400_000), 0),
                status: e.paymentStatus ?? "",
                isOverdue,
                cashAccountId: e.genericCashAccountId ?? null,
              }}
              cashAccounts={activeAccounts.map<CashAccountOption>((a) => ({
                id: a.genericCashAccountId,
                name: a.accountName,
                currentBalance: Number(a.currentBalance ?? 0),
                allowNegativeBalance: !!a.allowNegativeBalance,
              }))}
              sourceType="ExpenseEntry"
              onPosted={() => { setPayOpen(false); void load() }}
            />
          )}

          {e && historyOpen && (
            <PaymentHistoryDialog
              open={historyOpen}
              onOpenChange={setHistoryOpen}
              module="generic"
              side="supplier"
              partyId={e.genericSupplierId ?? null}
              partyName={e.supplierName ?? e.paidTo ?? null}
              documentType="Expense"
              documentId={e.genericExpenseId}
              canReverse={canReverse}
              onReversed={() => void load()}
            />
          )}

          <ReversePurchaseDialog
            open={reverseOpen}
            module="generic-expense"
            purchaseId={reverseOpen ? id : null}
            purchaseLabel={`#${id}`}
            farmId={getUserContext().farmId ?? ""}
            userId={getUserContext().userId ?? undefined}
            currencyCode={getSelectedCurrency()}
            onOpenChange={setReverseOpen}
            onReversed={async ({ reversal }) => {
              setReverseOpen(false)
              toast({
                title: `Expense reversed${reversal?.reversalNumber ? ` (${reversal.reversalNumber})` : ""}`,
                description: reversal
                  ? [reversal.refunded > 0 ? `${fmt(reversal.refunded)} refunded` : "",
                     reversal.creditCreated > 0 ? `${fmt(reversal.creditCreated)} kept as supplier credit` : ""]
                      .filter(Boolean).join(" · ") || "Its cost is off Profit & Loss; nothing was paid."
                  : undefined,
              })
              await load()
            }}
          />
        </main>
      </div>
    </div>
  )
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="break-words text-slate-800">{children}</div>
    </div>
  )
}

function Row({ label, value, bold = false, valueClass = "" }: { label: string; value: string; bold?: boolean; valueClass?: string }) {
  return (
    <div className="flex justify-between">
      <dt className={bold ? "font-semibold" : "text-slate-600"}>{label}</dt>
      <dd className={`${bold ? "font-semibold" : ""} ${valueClass}`}>{value}</dd>
    </div>
  )
}
