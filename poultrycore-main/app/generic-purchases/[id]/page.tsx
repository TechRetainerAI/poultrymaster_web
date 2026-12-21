"use client"

// One purchase, read-only. Opened from every "View" on a purchase (Inventory &
// Purchases tab, Purchases list), like a sale opens /generic-sales/[id].
// Laid out like the New purchase form (header fields, Items, Payment + Totals)
// so a saved purchase reads the way it was entered, then everything else
// captured on it (573 spgenericpurchase_details): supplier, stock usage,
// supplier payments, cost recognition changes, reversal, record.

import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  ArrowLeft, ArrowRightLeft, Briefcase, Check, Layers, Loader2, Package, PackageMinus, Pencil, Printer, RotateCcw, Trash2, Undo2,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { ProjectAssignmentCard } from "@/components/generic/projects/project-assignment-card"
import { PurchaseProjectChange } from "@/components/generic/projects/purchase-project-change"
import { ChangeProjectDialog, type ChangeProjectTarget } from "@/components/generic/projects/change-project-dialog"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { RecognitionBadge, RECOGNITION_LABEL } from "@/components/generic/purchase-details-dialog"
import { PurchaseUsageSection } from "@/components/generic/stock-movements/purchase-usage-section"
import { ChangeCostRecognitionDialog, useCostRecognitionAccess } from "@/components/generic/cost-recognition"
import { ReversePurchaseDialog } from "@/components/purchases/reverse-purchase-dialog"
import { SupplierReturnDialog, SupplierReturnsCard } from "@/components/generic/tracking/supplier-return"
import { TransactionEffectsDialog } from "@/components/generic/inventory-costing"
import { useFmt } from "@/lib/currency"
import {
  approvePurchase, cancelPurchase, getPurchase, getPurchaseFullDetails,
  type GenericPurchaseDetail, type GenericPurchaseFullDetails,
} from "@/lib/api/generic"
import { getUserContext } from "@/lib/api/config"
import { getSelectedCurrency } from "@/lib/utils/currency"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { fmtDateTime, fmtInstant } from "@/lib/utils/company-datetime"
import { usePermissions } from "@/hooks/use-permissions"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"

function statusBadgeClass(s: string) {
  switch (s) {
    case "Approved":  return "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
    case "Cancelled": return "bg-rose-100 text-rose-800 hover:bg-rose-100"
    case "Reversed":  return "bg-slate-200 text-slate-800 hover:bg-slate-200"
    default:          return "bg-slate-100 text-slate-800 hover:bg-slate-100"
  }
}

const RECOVERABILITY_LABEL: Record<string, string> = {
  FullyRecoverable: "Fully recoverable",
  NonRecoverable: "Non-recoverable",
  PartiallyRecoverable: "Partially recoverable",
}

const SOURCE_NOTE: Record<string, string> = {
  "Adjustment": "changed by a recognition adjustment",
  "Stock layer": "set when the purchase was approved",
  "Purchase line": "set on this purchase line",
  "Product": "product default",
  "Company default": "company default",
}

const dash = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v))
const qty = (n?: number | null) => (n === null || n === undefined ? "—" : Number(n).toLocaleString(undefined, { maximumFractionDigits: 4 }))

export default function GenericPurchaseDetailPage() {
  const { id: idParam } = useParams<{ id: string }>()
  const id = Number(idParam)
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const fmt = useFmt()
  const { toast } = useToast()
  const permissions = usePermissions()
  const canViewCosting = permissions.isAdmin || permissions.can("generic.inventory-costing.view")
  const canCreate = permissions.isAdmin || permissions.can("generic.purchases.create" as any)
  const canApprove = permissions.isAdmin || permissions.can("generic.purchases.approve" as any)
  const recAccess = useCostRecognitionAccess()
  const { enabled: projectsEnabled } = useProjectsEnabled()

  const [p, setP] = useState<GenericPurchaseDetail | null>(null)
  const [d, setD] = useState<GenericPurchaseFullDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [acting, setActing] = useState(false)
  const [effectsOpen, setEffectsOpen] = useState(false)
  const [reverseOpen, setReverseOpen] = useState(false)
  // 714: return chosen goods to the supplier
  const [returnOpen, setReturnOpen] = useState(false)
  const [returnsRev, setReturnsRev] = useState(0)
  const [recognitionOpen, setRecognitionOpen] = useState(false)
  const [projectFor, setProjectFor] = useState<ChangeProjectTarget | null>(null)
  // Bumped when the project dialog closes, so the Project card below re-reads.
  const [projectRev, setProjectRev] = useState(0)

  const load = async () => {
    setError(null)
    try {
      // Header + lines as saved (tax per line), and everything recorded around it.
      const [head, full] = await Promise.all([getPurchase(id), getPurchaseFullDetails(id)])
      setP(head); setD(full)
    } catch (e: any) {
      setError(e?.message ?? String(e))
    }
  }

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFarmType, id])

  const onApprove = async () => {
    setActing(true)
    try {
      await approvePurchase(id)
      toast({ title: `Purchase #${id} approved`, description: "Inventory, cash and supplier balances updated." })
      await load()
    } catch (e: any) {
      toast({ title: "Approve failed", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setActing(false) }
  }

  const onCancel = async () => {
    setActing(true)
    try {
      await cancelPurchase(id)
      toast({ title: `Purchase #${id} cancelled.` })
      await load()
    } catch (e: any) {
      toast({ title: "Cancel failed", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setActing(false) }
  }

  const reversed = !!(d?.reversal || p?.purchaseReversalId)
  const shownStatus = reversed ? "Reversed" : (d?.status ?? p?.status ?? "")
  const receiptHref = d?.receiptUrl ? toReceiptViewUrl(d.receiptUrl, getUserContext().farmId) : null
  // Line tax comes from the saved purchase lines; matched by line id.
  const lineTax = (lineId: number) => p?.items.find((it) => it.genericPurchaseItemId === lineId)
  const taxInclusive = !!p?.items.some((it) => it.taxInclusive)
  const deferredTotal = d ? d.lines.reduce((s, l) => s + (l.deferredCost ?? 0), 0) : 0

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <button type="button" onClick={() => router.back()}
            className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Back to purchases
          </button>

          {error ? (
            <Card><CardContent className="py-8 text-center text-rose-600">{error}</CardContent></Card>
          ) : !p || !d ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : (
            <>
              {d.reversal && (
                <div className="mb-4 rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700">
                  <strong>Reversed</strong>{d.reversal.number ? ` (${d.reversal.number})` : ""}
                  {d.reversal.businessDate ? ` on ${fmtDateTime(d.reversal.businessDate, { createdAt: d.reversal.occurredAt })}` : ""}
                  {d.reversal.reversedBy ? ` by ${d.reversal.reversedBy}` : ""}: {dash(d.reversal.reason ?? d.reversal.reasonCode)}.
                  {(d.reversal.refunded ?? 0) > 0 && ` ${fmt(d.reversal.refunded!)} refunded.`}
                  {(d.reversal.creditCreated ?? 0) > 0 && ` ${fmt(d.reversal.creditCreated!)} kept as supplier credit.`}
                  {d.correctedByPurchaseId
                    ? <> Reposted as <Link href={`/generic-purchases/${d.correctedByPurchaseId}`} className="font-medium text-blue-700 underline">purchase #{d.correctedByPurchaseId}</Link>.</>
                    : " Was it entered wrongly? Use \"Edit & repost\" to enter it again, corrected."}
                </div>
              )}

              <div className="mb-4 flex items-start justify-between flex-wrap gap-2">
                <div>
                  <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                    <Package className="h-6 w-6 text-orange-600" />
                    Purchase #{d.genericPurchaseId}
                    <Badge className={statusBadgeClass(shownStatus)}>{shownStatus}</Badge>
                  </h1>
                  <p className="text-sm text-slate-500">
                    {d.supplier?.name ?? p.supplierName ?? "No supplier"} · {fmtDateTime(d.purchaseDate, { createdAt: d.createdAt })}
                    {d.correctsPurchaseId != null && <> · reposts <Link href={`/generic-purchases/${d.correctsPurchaseId}`} className="text-blue-700 hover:underline">purchase #{d.correctsPurchaseId}</Link></>}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 print:hidden">
                  {d.status === "Draft" && (
                    <>
                      {canCreate && (
                        <Button variant="outline" disabled={acting} asChild>
                          <Link href={`/generic-purchases/new?edit=${id}`}><Pencil className="mr-1 h-4 w-4" />Edit</Link>
                        </Button>
                      )}
                      {canApprove && (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button disabled={acting} className="bg-emerald-600 hover:bg-emerald-700">
                              {acting ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Check className="h-4 w-4 mr-1" />}Approve
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Approve purchase #{id}?</AlertDialogTitle>
                              <AlertDialogDescription>Inventory will go up, cash will go down by the amount paid, and any unpaid balance will be added to the supplier ledger.</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction onClick={onApprove}>Approve</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="outline" disabled={acting}><Trash2 className="h-4 w-4 mr-1" />Cancel</Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Cancel this draft purchase?</AlertDialogTitle>
                            <AlertDialogDescription>This marks the purchase as Cancelled. It has no inventory or cash impact (the purchase was never approved).</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Keep it</AlertDialogCancel>
                            <AlertDialogAction onClick={onCancel}>Yes, cancel</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </>
                  )}
                  {d.status === "Approved" && !reversed && (
                    <>
                      {projectsEnabled && (
                        <Button variant="outline" className="text-indigo-700" onClick={() => setProjectFor({ kind: "Purchase", id, label: `Purchase #${id}` })}>
                          <Briefcase className="h-4 w-4 mr-1" /> Change project / contract
                        </Button>
                      )}
                      {recAccess.view && (
                        <Button variant="outline" onClick={() => setRecognitionOpen(true)}>
                          <ArrowRightLeft className="h-4 w-4 mr-1" /> Cost recognition
                        </Button>
                      )}
                      {canApprove && (
                        <Button variant="outline" onClick={() => setReturnOpen(true)}>
                          <PackageMinus className="h-4 w-4 mr-1" /> Return to supplier
                        </Button>
                      )}
                      <Button variant="outline" onClick={() => setReverseOpen(true)}>
                        <Undo2 className="h-4 w-4 mr-1" /> Reverse
                      </Button>
                    </>
                  )}
                  {reversed && !d.correctedByPurchaseId && canCreate && (
                    <Button variant="outline" asChild>
                      <Link href={`/generic-purchases/new?corrects=${id}`}><RotateCcw className="h-4 w-4 mr-1" />Edit &amp; repost</Link>
                    </Button>
                  )}
                  {d.status !== "Draft" && canViewCosting && (
                    <Button variant="outline" onClick={() => setEffectsOpen(true)}><Layers className="mr-1 h-4 w-4" />Transaction effects</Button>
                  )}
                  <ViewImpactButton type="purchase" id={id} label className="border" />
                  <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" /> Print</Button>
                </div>
              </div>

              <div className="space-y-4">
                {/* ---- Header: same fields, same order as the New purchase form ---- */}
                <Card>
                  <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-6">
                    <ReadField label="Purchase date">{fmtDateTime(d.purchaseDate, { createdAt: d.createdAt })}</ReadField>
                    <ReadField label="Supplier">{d.supplier?.name ?? p.supplierName ?? "— none —"}</ReadField>
                    <ReadField label="Invoice number">{dash(d.invoiceNumber)}</ReadField>
                    <ReadField label="Cost recognition"><RecognitionBadge policy={purchaseRecognition(d)} /></ReadField>
                    <ReadField label="Received by">
                      {d.receivedBy ? `${d.receivedBy.name || `Staff #${d.receivedBy.id}`}${d.receivedBy.role ? ` (${d.receivedBy.role})` : ""}` : "—"}
                    </ReadField>
                    <ReadField label="Receipt">
                      {receiptHref ? <a href={receiptHref} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">View receipt</a> : "—"}
                    </ReadField>
                    {d.branchId != null && <ReadField label="Branch">#{d.branchId}</ReadField>}
                    {d.supplier && <>
                      <ReadField label="Supplier phone">{dash(d.supplier.phone)}</ReadField>
                      <ReadField label="Supplier email">{dash(d.supplier.email)}</ReadField>
                      <ReadField label="Supplier location">{dash(d.supplier.location ?? d.supplier.address)}</ReadField>
                      <ReadField label="Payment terms">{d.supplier.paymentTermsDays ? `${d.supplier.paymentTermsDays} days` : "—"}</ReadField>
                    </>}
                  </CardContent>
                </Card>

                {/* ---- Items ---- */}
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Items ({d.lines.length})</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    <div className="hidden lg:block overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Product</TableHead>
                            <TableHead className="w-[110px] text-right">Qty</TableHead>
                            <TableHead className="w-[120px]">Unit</TableHead>
                            <TableHead className="w-[130px] text-right">Cost per unit</TableHead>
                            <TableHead className="w-[120px] text-right">Discount</TableHead>
                            <TableHead className="w-[130px] text-right">Line total</TableHead>
                            <TableHead className="w-[100px] text-right">Tax</TableHead>
                            <TableHead className="w-[150px]">Recoverability</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {d.lines.map((l) => {
                            const t = lineTax(l.genericPurchaseItemId)
                            return (
                              <TableRow key={l.genericPurchaseItemId}>
                                <TableCell className="align-top">
                                  <LineProduct l={l} fmt={fmt} />
                                </TableCell>
                                <TableCell className="align-top text-right tabular-nums">{qty(l.quantity)}</TableCell>
                                <TableCell className="align-top">
                                  {l.purchaseUnit || l.baseUnit || "—"}
                                  {(l.unitFactor ?? 1) !== 1 && (
                                    <div className="text-[11px] text-slate-500">1 {l.purchaseUnit} = {qty(l.unitFactor)} {l.baseUnit ?? ""}</div>
                                  )}
                                </TableCell>
                                <TableCell className="align-top text-right tabular-nums">{fmt(l.unitCost)}</TableCell>
                                <TableCell className="align-top text-right tabular-nums">{fmt(l.discountAmount)}</TableCell>
                                <TableCell className="align-top text-right font-semibold tabular-nums">{fmt(l.lineTotal)}</TableCell>
                                <TableCell className="align-top text-right text-xs text-slate-600">
                                  {(t?.taxAmount ?? 0) > 0 ? <span title={`${t?.taxRate ?? 0}%`}>{fmt(t!.taxAmount!)}</span> : "—"}
                                </TableCell>
                                <TableCell className="align-top text-xs text-slate-600">
                                  {(t?.taxAmount ?? 0) > 0 ? (RECOVERABILITY_LABEL[t?.recoverability ?? ""] ?? dash(t?.recoverability)) : "—"}
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    <div className="lg:hidden p-3 space-y-3">
                      {d.lines.map((l) => {
                        const t = lineTax(l.genericPurchaseItemId)
                        const unit = l.purchaseUnit || l.baseUnit || ""
                        return (
                          <div key={l.genericPurchaseItemId} className="rounded-lg border border-slate-200 bg-white p-3 space-y-3">
                            <LineProduct l={l} fmt={fmt} />
                            <div className="grid grid-cols-2 gap-2 text-sm">
                              <MiniField label="Qty">{qty(l.quantity)} {unit}</MiniField>
                              <MiniField label={`Cost per ${unit || "unit"}`}>{fmt(l.unitCost)}</MiniField>
                              <MiniField label="Discount">{fmt(l.discountAmount)}</MiniField>
                              <MiniField label="Line total"><span className="font-semibold">{fmt(l.lineTotal)}</span></MiniField>
                              <MiniField label={(t?.taxAmount ?? 0) > 0 ? `Tax (${t?.taxRate ?? 0}%)` : "Tax"}>{(t?.taxAmount ?? 0) > 0 ? fmt(t!.taxAmount!) : "—"}</MiniField>
                              <MiniField label="Recoverability">{(t?.taxAmount ?? 0) > 0 ? (RECOVERABILITY_LABEL[t?.recoverability ?? ""] ?? dash(t?.recoverability)) : "—"}</MiniField>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </CardContent>
                </Card>

                {/* ---- Payment + Totals, as on the form ---- */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-base">Payment</CardTitle></CardHeader>
                    <CardContent className="grid grid-cols-2 gap-3">
                      <ReadField label="Discount (header)">{fmt(d.discountAmount)}</ReadField>
                      <ReadField label="Tax">{fmt(d.taxAmount)}</ReadField>
                      <ReadField label="Pricing" className="col-span-2">{taxInclusive ? "Tax included in price" : "Tax excluded (added on top)"}</ReadField>
                      <ReadField label="Amount paid">{fmt(d.amountPaid)}</ReadField>
                      <ReadField label="Method">{dash(d.paymentMethod)}</ReadField>
                      <ReadField label="Cash account (paid from)" className="col-span-2">
                        {d.cashAccount ? `${d.cashAccount.name ?? `#${d.cashAccount.id}`}${d.cashAccount.type ? ` (${d.cashAccount.type})` : ""}` : "— none / credit —"}
                      </ReadField>
                      <ReadField label="Notes" className="col-span-2" multiline>{d.notes || "—"}</ReadField>
                      {d.cancellationReason && <ReadField label="Cancellation reason" className="col-span-2">{d.cancellationReason}</ReadField>}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-base">Totals</CardTitle></CardHeader>
                    <CardContent>
                      <dl className="space-y-1 text-sm">
                        <TotalRow label={taxInclusive ? "Subtotal (incl. tax)" : "Subtotal"} value={fmt(d.subtotalAmount)} />
                        <TotalRow label="Discount" value={fmt(d.discountAmount)} />
                        <TotalRow label={taxInclusive ? "Tax (included)" : "Tax"} value={fmt(d.taxAmount)} />
                        <TotalRow label="Total" value={fmt(d.totalAmount)} bold />
                        <TotalRow label="Paid" value={fmt(d.amountPaid)} valueClass="text-emerald-700" />
                        <TotalRow label="Balance owed to supplier" value={fmt(d.balance)} valueClass={d.balance > 0 ? "text-rose-700 font-bold" : ""} />
                        {deferredTotal > 0 && <TotalRow label="Deferred until sold or used" value={fmt(deferredTotal)} valueClass="text-teal-700" />}
                      </dl>
                      <div className="mt-3 flex items-center gap-2 text-sm text-slate-600">
                        Payment status: <strong>{dash(d.paymentStatus)}</strong>
                      </div>
                    </CardContent>
                  </Card>
                </div>

                {/* ---- Project / contract ---- */}
                {d.status === "Approved" && !reversed ? (
                  <Card><CardContent className="space-y-2 p-4">
                    <div className="text-base font-semibold">Project / Contract</div>
                    <PurchaseProjectChange key={projectRev} purchaseId={id} onChanged={() => void load()} />
                  </CardContent></Card>
                ) : (
                  <ProjectAssignmentCard documentType="Purchase" documentId={id}
                    note="Inventory is assigned to the project selected on each line. Supplier payments follow these lines."
                    lines={d.lines.map((l) => ({
                      lineId: l.genericPurchaseItemId, description: l.description || l.productName || `Product #${l.genericProductId}`,
                      quantity: l.quantity, amount: l.lineTotal, unit: l.purchaseUnit,
                    }))} />
                )}

                {/* ---- 574: what happened to the stock ---- */}
                {(d.status === "Approved" || reversed) && (
                  <>
                  <Card><CardContent className="p-4"><PurchaseUsageSection purchaseId={id} /></CardContent></Card>
                  <SupplierReturnsCard purchaseId={id} refreshKey={returnsRev} canApprove={canApprove} onChanged={() => void load()} />
                  </>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* ---- Supplier payments ---- */}
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-base">Supplier payments ({d.payments.length})</CardTitle></CardHeader>
                    <CardContent>
                      {d.payments.length === 0 ? <p className="text-sm text-slate-500">No payment recorded against this purchase.</p> : (
                        <div className="space-y-2">
                          {d.payments.map((pm) => (
                            <div key={pm.id} className={cn("rounded-md border p-3", pm.reversedAt && "border-rose-200 bg-rose-50/40")}>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-sm font-medium">{fmtDateTime(pm.date)} · {dash(pm.method)}{pm.cashAccount ? ` · ${pm.cashAccount}` : ""}</div>
                                <div className="font-semibold tabular-nums">{fmt(pm.amount)}</div>
                              </div>
                              <div className="mt-1 text-xs text-slate-500">
                                Payment #{pm.id}{pm.referenceNo ? ` · Ref ${pm.referenceNo}` : ""} · {dash(pm.status)}{pm.reversedAt ? ` · reversed ${fmtInstant(pm.reversedAt)}` : ""}
                              </div>
                              {pm.notes && <div className="mt-1 text-xs text-slate-600">{pm.notes}</div>}
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {/* ---- Record ---- */}
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-base">Record</CardTitle></CardHeader>
                    <CardContent className="grid grid-cols-2 gap-3">
                      <MiniField label="Entered">{fmtInstant(d.createdAt)}{d.createdBy ? ` · ${d.createdBy}` : ""}</MiniField>
                      <MiniField label="Approved">{d.approvedAt ? `${fmtInstant(d.approvedAt)}${d.approvedBy ? ` · ${d.approvedBy}` : ""}` : "—"}</MiniField>
                      {d.cancelledAt && <MiniField label="Cancelled">{fmtInstant(d.cancelledAt)}{d.cancelledBy ? ` · ${d.cancelledBy}` : ""}</MiniField>}
                      {d.updatedAt && <MiniField label="Last updated">{fmtInstant(d.updatedAt)}</MiniField>}
                      {d.expenseId != null && <MiniField label="Expense record">#{d.expenseId}</MiniField>}
                    </CardContent>
                  </Card>
                </div>

                {/* ---- Cost recognition changes ---- */}
                {d.recognitionAdjustments.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-base">Cost recognition changes ({d.recognitionAdjustments.length})</CardTitle></CardHeader>
                    <CardContent className="space-y-2">
                      {d.recognitionAdjustments.map((a) => (
                        <div key={a.id} className={cn("rounded-md border p-3", a.reversedAt && "border-rose-200 bg-rose-50/40")}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-sm font-medium">
                              {a.reference} · {RECOGNITION_LABEL[a.fromPolicy ?? ""] ?? a.fromPolicy} → {RECOGNITION_LABEL[a.toPolicy ?? ""] ?? a.toPolicy}
                            </div>
                            <div className="font-semibold tabular-nums">{a.amount != null ? fmt(a.amount) : "—"}</div>
                          </div>
                          <div className="mt-1 text-xs text-slate-500">
                            Effective {a.effectiveDate ? fmtDateTime(a.effectiveDate) : "—"} · {dash(a.status)}
                            {a.createdBy ? ` · by ${a.createdBy}` : ""}{a.createdAt ? `, ${fmtInstant(a.createdAt)}` : ""}
                          </div>
                          {a.reason && <div className="mt-1 text-xs text-slate-600">Reason: {a.reason}</div>}
                          {a.reversedAt && <div className="mt-1 text-xs text-rose-700">Reversed {fmtInstant(a.reversedAt)}{a.reversalReason ? ` — ${a.reversalReason}` : ""}</div>}
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}
              </div>
            </>
          )}

          <TransactionEffectsDialog type="Purchase" id={d?.genericPurchaseId ?? null} open={effectsOpen} onOpenChange={setEffectsOpen}
            title={d ? `Purchase #${d.genericPurchaseId}` : undefined} />
          <ChangeProjectDialog target={projectFor}
            onOpenChange={(o) => { if (!o) { setProjectFor(null); setProjectRev((n) => n + 1); void load() } }} />
          <ChangeCostRecognitionDialog purchaseId={recognitionOpen ? id : null} open={recognitionOpen}
            onOpenChange={(o) => { if (!o) { setRecognitionOpen(false); void load() } }} />
          <SupplierReturnDialog purchaseId={id} open={returnOpen} onOpenChange={setReturnOpen}
            onDone={() => { setReturnsRev((n) => n + 1); void load() }} />
          <ReversePurchaseDialog
            open={reverseOpen}
            module="generic"
            purchaseId={reverseOpen ? id : null}
            purchaseLabel={`#${id}`}
            farmId={getUserContext().farmId ?? ""}
            userId={getUserContext().userId ?? undefined}
            currencyCode={getSelectedCurrency()}
            onOpenChange={setReverseOpen}
            onReversed={async ({ reversal }) => {
              setReverseOpen(false)
              toast({
                title: `Purchase reversed${reversal?.reversalNumber ? ` (${reversal.reversalNumber})` : ""}`,
                description: reversal
                  ? [reversal.refunded > 0 ? `${fmt(reversal.refunded)} refunded` : "",
                     reversal.creditCreated > 0 ? `${fmt(reversal.creditCreated)} kept as supplier credit` : ""]
                      .filter(Boolean).join(" · ") || "Stock taken back out; nothing was paid."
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

/** A form field shown read-only: the label and a box that looks like the input it was typed into. */
function ReadField({ label, children, className, multiline = false }: { label: string; children: ReactNode; className?: string; multiline?: boolean }) {
  return (
    <div className={cn("min-w-0", className)}>
      <Label>{label}</Label>
      <div className={cn(
        "mt-1.5 flex w-full items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-slate-800",
        multiline ? "min-h-[3.5rem] items-start whitespace-pre-wrap py-2" : "min-h-9 py-1.5",
      )}>
        <span className="min-w-0 break-words">{children}</span>
      </div>
    </div>
  )
}

function MiniField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="break-words text-sm text-slate-800">{children}</div>
    </div>
  )
}

function LineProduct({ l, fmt }: { l: GenericPurchaseFullDetails["lines"][number]; fmt: (n: number) => string }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="font-medium text-slate-900">{l.productName ?? l.description ?? `Product #${l.genericProductId}`}</div>
      {l.sku && <div className="text-xs text-slate-500">SKU {l.sku}</div>}
      {l.description && l.description !== l.productName && <div className="text-xs text-slate-500">{l.description}</div>}
      {(l.batchNumber || l.expiryDate) && (
        <div className="text-xs text-slate-500">
          {l.batchNumber ? `Batch ${l.batchNumber}` : ""}{l.batchNumber && l.expiryDate ? " · " : ""}{l.expiryDate ? `Expires ${fmtDateTime(l.expiryDate)}` : ""}
        </div>
      )}
      {(l.unitFactor ?? 1) !== 1 && l.baseQuantity != null && (
        <div className="text-xs text-slate-500">Into stock: {qty(l.baseQuantity)} {l.baseUnit ?? ""}</div>
      )}
      {l.remainingQuantity != null && <div className="text-xs text-slate-500">Still on hand: {qty(l.remainingQuantity)} {l.baseUnit ?? ""}</div>}
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
        <RecognitionBadge policy={l.recognitionPolicy} />
        {l.recognitionSource && <span>{SOURCE_NOTE[l.recognitionSource] ?? l.recognitionSource}</span>}
        {l.originalPolicy && l.originalPolicy !== l.recognitionPolicy && <span>· was {RECOGNITION_LABEL[l.originalPolicy] ?? l.originalPolicy} when approved</span>}
        {(l.deferredCost ?? 0) > 0 && <span>· {fmt(l.deferredCost!)} deferred</span>}
      </div>
      {l.notes && <p className="whitespace-pre-wrap text-xs text-slate-600">{l.notes}</p>}
    </div>
  )
}

function TotalRow({ label, value, bold = false, valueClass = "" }: { label: string; value: string; bold?: boolean; valueClass?: string }) {
  return (
    <div className="flex justify-between">
      <dt className={bold ? "font-semibold" : "text-slate-600"}>{label}</dt>
      <dd className={`${bold ? "font-semibold" : ""} ${valueClass}`}>{value}</dd>
    </div>
  )
}

function purchaseRecognition(d: GenericPurchaseFullDetails): string | null {
  const set = new Set(d.lines.map((l) => l.recognitionPolicy).filter(Boolean) as string[])
  if (set.size === 0) return null
  if (set.size > 1 || set.has("MIXED")) return "MIXED"
  return [...set][0]
}
