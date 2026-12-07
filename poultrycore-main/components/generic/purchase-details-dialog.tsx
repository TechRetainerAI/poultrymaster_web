"use client"

/**
 * Inventory & Supply Purchases -> eye icon. Everything captured on one purchase
 * (migration 573, spgenericpurchase_details): header, supplier, money, who and
 * when, every line with its cost recognition, payments, recognition
 * adjustments and the reversal. Read modal: stacked sections and cards, no
 * wide tables (see the modal design pattern).
 */

import { useEffect, useState, type ReactNode } from "react"
import { ShoppingCart, Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Badge } from "@/components/ui/badge"
import { ProjectLabels } from "@/components/generic/projects/project-column"
import { getPurchaseFullDetails, type GenericPurchaseFullDetails } from "@/lib/api/generic"
import { PurchaseUsageSection } from "@/components/generic/stock-movements/purchase-usage-section"
import { getUserContext } from "@/lib/api/config"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { fmtDateTime, fmtInstant } from "@/lib/utils/company-datetime"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"

export const RECOGNITION_LABEL: Record<string, string> = {
  EXPENSE_AT_PURCHASE: "Expense at purchase",
  DEFERRED: "Deferred",
  MIXED: "Mixed",
}

const RECOGNITION_TONE: Record<string, string> = {
  EXPENSE_AT_PURCHASE: "border-blue-200 bg-blue-50 text-blue-700",
  DEFERRED: "border-amber-300 bg-amber-50 text-amber-700",
  MIXED: "border-violet-200 bg-violet-50 text-violet-700",
}

/** The purchase's cost recognition, as the list and the details show it. */
export function RecognitionBadge({ policy }: { policy?: string | null }) {
  if (!policy) return <span className="text-slate-400">—</span>
  return (
    <Badge variant="outline" className={cn("whitespace-nowrap", RECOGNITION_TONE[policy] ?? "border-slate-200 text-slate-600")}>
      {RECOGNITION_LABEL[policy] ?? policy}
    </Badge>
  )
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{children}</div>
}

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="text-[11px] leading-tight text-slate-500">{label}</div>
      <div className="break-words text-sm font-medium text-slate-800">{children ?? "—"}</div>
    </div>
  )
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-white p-2.5">
      <div className="text-[11px] leading-tight text-slate-500">{label}</div>
      <div className={cn("text-base font-semibold tabular-nums leading-snug", tone)}>{value}</div>
    </div>
  )
}

const dash = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v))
const qty = (n?: number | null) => (n === null || n === undefined ? "—" : Number(n).toLocaleString(undefined, { maximumFractionDigits: 4 }))
const SOURCE_NOTE: Record<string, string> = {
  "Adjustment": "changed by a recognition adjustment",
  "Stock layer": "set when the purchase was approved",
  "Purchase line": "set on this purchase line (applies on approval)",
  "Product": "product default (applies on approval)",
  "Company default": "company default (applies on approval)",
}

export function PurchaseDetailsDialog({ purchaseId, projectLabels, onClose }: {
  purchaseId: number | null
  /** Project / contract labels, when the Projects module is on. */
  projectLabels?: string[] | null
  onClose: () => void
}) {
  const gh = useFmt()
  const [data, setData] = useState<GenericPurchaseFullDetails | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (purchaseId == null) { setData(null); setError(null); return }
    let live = true
    setData(null); setError(null)
    getPurchaseFullDetails(purchaseId)
      .then((d) => { if (live) setData(d) })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not load the purchase.") })
    return () => { live = false }
  }, [purchaseId])

  const receiptHref = data?.receiptUrl ? toReceiptViewUrl(data.receiptUrl, getUserContext().farmId) : null

  return (
    <Dialog open={purchaseId != null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-3xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ShoppingCart} color="blue">
            Purchase {data?.invoiceNumber ?? (purchaseId != null ? `#${purchaseId}` : "")}
          </FormDialogTitle>
          <DialogDescription>Everything recorded on this purchase.</DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>
        ) : !data ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div className="space-y-5">
            {/* ---- Purchase ---- */}
            <section>
              <SectionLabel>Purchase</SectionLabel>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Field label="Purchase no.">#{data.genericPurchaseId}</Field>
                <Field label="Invoice">{dash(data.invoiceNumber)}</Field>
                <Field label="Date">{fmtDateTime(data.purchaseDate, { createdAt: data.createdAt })}</Field>
                <Field label="Status">
                  {data.reversal ? <Badge variant="outline" className="border-rose-200 bg-rose-50 text-rose-700">Reversed</Badge> : data.status}
                </Field>
                <Field label="Cost recognition">
                  <RecognitionBadge policy={purchaseRecognition(data)} />
                </Field>
                {projectLabels && projectLabels.length > 0 && (
                  <Field label="Project / contract"><ProjectLabels labels={projectLabels} /></Field>
                )}
                {data.branchId != null && <Field label="Branch">#{data.branchId}</Field>}
                <Field label="Received by">
                  {data.receivedBy ? `${data.receivedBy.name || `Staff #${data.receivedBy.id}`}${data.receivedBy.role ? ` (${data.receivedBy.role})` : ""}` : "—"}
                </Field>
                <Field label="Receipt">
                  {receiptHref
                    ? <a href={receiptHref} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">View receipt</a>
                    : "—"}
                </Field>
              </div>
            </section>

            {/* ---- Supplier ---- */}
            <section>
              <SectionLabel>Supplier</SectionLabel>
              {data.supplier ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Field label="Name">{dash(data.supplier.name)}</Field>
                  <Field label="Type">{dash(data.supplier.type)}</Field>
                  <Field label="Phone">{dash(data.supplier.phone)}</Field>
                  <Field label="Email">{dash(data.supplier.email)}</Field>
                  <Field label="Location">{dash(data.supplier.location ?? data.supplier.address)}</Field>
                  <Field label="Payment terms">{data.supplier.paymentTermsDays ? `${data.supplier.paymentTermsDays} days` : "—"}</Field>
                </div>
              ) : <p className="text-sm text-slate-500">No supplier (walk-in).</p>}
            </section>

            {/* ---- Money ---- */}
            <section>
              <SectionLabel>Money</SectionLabel>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Figure label="Subtotal" value={gh(data.subtotalAmount)} />
                <Figure label="Discount" value={gh(data.discountAmount)} />
                <Figure label="Tax" value={gh(data.taxAmount)} />
                <Figure label="Total" value={gh(data.totalAmount)} tone="text-slate-900" />
                <Figure label="Paid" value={gh(data.amountPaid)} tone="text-emerald-700" />
                <Figure label="Balance owed" value={gh(data.balance)} tone={data.balance > 0 ? "text-red-600" : "text-slate-500"} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Field label="Payment status">{dash(data.paymentStatus)}</Field>
                <Field label="Payment method">{dash(data.paymentMethod)}</Field>
                <Field label="Paid from">{data.cashAccount ? data.cashAccount.name : "None"}</Field>
              </div>
            </section>

            {/* ---- Items ---- */}
            <section>
              <SectionLabel>Items ({data.lines.length})</SectionLabel>
              <div className="space-y-2">
                {data.lines.map((l) => {
                  const unit = l.purchaseUnit || l.baseUnit || ""
                  const converted = (l.unitFactor ?? 1) !== 1
                  return (
                    <div key={l.genericPurchaseItemId} className="rounded-md border p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">{l.productName ?? l.description ?? `Product #${l.genericProductId}`}</div>
                          {l.sku && <div className="text-xs text-slate-500">SKU {l.sku}</div>}
                          {l.description && l.description !== l.productName && <div className="text-xs text-slate-500">{l.description}</div>}
                        </div>
                        <div className="text-right font-semibold tabular-nums">{gh(l.lineTotal)}</div>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <Field label="Quantity">{qty(l.quantity)} {unit}</Field>
                        <Field label="Unit cost">{gh(l.unitCost)}{unit ? ` / ${unit}` : ""}</Field>
                        <Field label="Line discount">{gh(l.discountAmount)}</Field>
                        {converted && <Field label="Into stock">{qty(l.baseQuantity)} {l.baseUnit ?? ""} <span className="text-xs text-slate-500">(1 {l.purchaseUnit} = {qty(l.unitFactor)})</span></Field>}
                        {l.batchNumber && <Field label="Batch">{l.batchNumber}</Field>}
                        {l.expiryDate && <Field label="Expiry">{fmtDateTime(l.expiryDate)}</Field>}
                        {l.remainingQuantity != null && <Field label="Still on hand">{qty(l.remainingQuantity)} {l.baseUnit ?? ""}</Field>}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <RecognitionBadge policy={l.recognitionPolicy} />
                        {l.recognitionSource && <span>{SOURCE_NOTE[l.recognitionSource] ?? l.recognitionSource}</span>}
                        {l.originalPolicy && l.originalPolicy !== l.recognitionPolicy && (
                          <span>· was {RECOGNITION_LABEL[l.originalPolicy] ?? l.originalPolicy} when approved</span>
                        )}
                        {(l.deferredCost ?? 0) > 0 && <span>· {gh(l.deferredCost!)} deferred</span>}
                      </div>
                      {l.notes && <p className="mt-2 whitespace-pre-wrap text-xs text-slate-600">{l.notes}</p>}
                    </div>
                  )
                })}
              </div>
            </section>

            {/* ---- 574: what happened to the stock ---- */}
            {(data.status === "Approved" || data.reversal) && <PurchaseUsageSection purchaseId={data.genericPurchaseId} />}

            {/* ---- Payments ---- */}
            <section>
              <SectionLabel>Supplier payments ({data.payments.length})</SectionLabel>
              {data.payments.length === 0 ? <p className="text-sm text-slate-500">No payment recorded against this purchase.</p> : (
                <div className="space-y-2">
                  {data.payments.map((pm) => (
                    <div key={pm.id} className={cn("rounded-md border p-3", pm.reversedAt && "border-rose-200 bg-rose-50/40")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-medium">{fmtDateTime(pm.date)} · {dash(pm.method)}{pm.cashAccount ? ` · ${pm.cashAccount}` : ""}</div>
                        <div className="font-semibold tabular-nums">{gh(pm.amount)}</div>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        Payment #{pm.id}{pm.referenceNo ? ` · Ref ${pm.referenceNo}` : ""} · {dash(pm.status)}{pm.reversedAt ? ` · reversed ${fmtInstant(pm.reversedAt)}` : ""}
                      </div>
                      {pm.notes && <div className="mt-1 text-xs text-slate-600">{pm.notes}</div>}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* ---- Recognition adjustments ---- */}
            {data.recognitionAdjustments.length > 0 && (
              <section>
                <SectionLabel>Cost recognition changes ({data.recognitionAdjustments.length})</SectionLabel>
                <div className="space-y-2">
                  {data.recognitionAdjustments.map((a) => (
                    <div key={a.id} className={cn("rounded-md border p-3", a.reversedAt && "border-rose-200 bg-rose-50/40")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-medium">
                          {a.reference} · {RECOGNITION_LABEL[a.fromPolicy ?? ""] ?? a.fromPolicy} → {RECOGNITION_LABEL[a.toPolicy ?? ""] ?? a.toPolicy}
                        </div>
                        <div className="font-semibold tabular-nums">{a.amount != null ? gh(a.amount) : "—"}</div>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        Effective {a.effectiveDate ? fmtDateTime(a.effectiveDate) : "—"} · {dash(a.status)}
                        {a.createdBy ? ` · by ${a.createdBy}` : ""}{a.createdAt ? `, ${fmtInstant(a.createdAt)}` : ""}
                      </div>
                      {a.reason && <div className="mt-1 text-xs text-slate-600">Reason: {a.reason}</div>}
                      {a.reversedAt && <div className="mt-1 text-xs text-rose-700">Reversed {fmtInstant(a.reversedAt)}{a.reversalReason ? ` — ${a.reversalReason}` : ""}</div>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* ---- Reversal ---- */}
            {data.reversal && (
              <section>
                <SectionLabel>Reversal</SectionLabel>
                <div className="rounded-md border border-rose-200 bg-rose-50/40 p-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <Field label="Reversal no.">{dash(data.reversal.number)}</Field>
                    <Field label="Date">{data.reversal.businessDate ? fmtDateTime(data.reversal.businessDate, { createdAt: data.reversal.occurredAt }) : "—"}</Field>
                    <Field label="By">{dash(data.reversal.reversedBy)}</Field>
                    <Field label="Reason" className="col-span-2 sm:col-span-3">{dash(data.reversal.reason ?? data.reversal.reasonCode)}</Field>
                  </div>
                </div>
              </section>
            )}

            {/* ---- Notes ---- */}
            {(data.notes || data.cancellationReason) && (
              <section>
                <SectionLabel>Notes</SectionLabel>
                {data.notes && <p className="whitespace-pre-wrap text-sm text-slate-700">{data.notes}</p>}
                {data.cancellationReason && <p className="mt-1 text-sm text-slate-700">Cancellation reason: {data.cancellationReason}</p>}
              </section>
            )}

            {/* ---- Record ---- */}
            <section>
              <SectionLabel>Record</SectionLabel>
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <Field label="Entered">{fmtInstant(data.createdAt)}{data.createdBy ? ` · ${data.createdBy}` : ""}</Field>
                <Field label="Approved">{data.approvedAt ? `${fmtInstant(data.approvedAt)}${data.approvedBy ? ` · ${data.approvedBy}` : ""}` : "—"}</Field>
                {data.cancelledAt && <Field label="Cancelled">{fmtInstant(data.cancelledAt)}{data.cancelledBy ? ` · ${data.cancelledBy}` : ""}</Field>}
                {data.updatedAt && <Field label="Last updated">{fmtInstant(data.updatedAt)}</Field>}
                {data.expenseId != null && <Field label="Expense record">#{data.expenseId}</Field>}
                {data.correctsPurchaseId != null && <Field label="Reposts">Purchase #{data.correctsPurchaseId}</Field>}
                {data.correctedByPurchaseId != null && <Field label="Reposted as">Purchase #{data.correctedByPurchaseId}</Field>}
              </div>
            </section>
          </div>
        )}

        <FormDialogFooter onCancel={onClose} cancelLabel="Close" />
      </DialogContent>
    </Dialog>
  )
}

function purchaseRecognition(d: GenericPurchaseFullDetails): string | null {
  const set = new Set(d.lines.map((l) => l.recognitionPolicy).filter(Boolean) as string[])
  if (set.size === 0) return null
  if (set.size > 1 || set.has("MIXED")) return "MIXED"
  return [...set][0]
}
