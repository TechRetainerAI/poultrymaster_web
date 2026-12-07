"use client"

// Reverse (or Correct) a livestock sale -- poultry's ReverseSaleDialog: what the
// reversal will do, what happens to money already paid (keep it as customer
// credit, or pay it back out), and a reason. "Correct" reverses the sale and
// opens a new one filled in from it (/livestock-sales/new?copy=<id>).

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, Loader2, RotateCcw, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormSection } from "@/components/ui/form-section"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { REVERSAL_REASONS } from "@/lib/api/sale"
import {
  getSaleReversalPreview, reverseSale,
  type Sale, type SalePaymentHandling, type SaleReversalPreview,
} from "@/lib/api/livestock"
import { saleLineText } from "@/components/livestock/labels"

function Figure({ label, value, tone }: { label: string; value: string; tone?: "good" | "warn" }) {
  return (
    <div className="rounded-md border bg-white p-2.5">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={cn("text-sm font-semibold tabular-nums", tone === "good" && "text-emerald-700", tone === "warn" && "text-amber-700")}>{value}</p>
    </div>
  )
}

export function LivestockReverseSaleDialog({
  sale, mode = "reverse", onOpenChange, onReversed, onEnterAgain,
}: {
  sale: Sale | null
  mode?: "reverse" | "correct"
  onOpenChange: (open: boolean) => void
  onReversed: () => void
  /** Correct mode: open the new sale filled in from this one. Defaults to the New sale page. */
  onEnterAgain?: (saleId: number) => void
}) {
  const fmt = useFmt()
  const router = useRouter()
  const { toast } = useToast()
  const [preview, setPreview] = useState<SaleReversalPreview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [handling, setHandling] = useState<SalePaymentHandling>("KeepAsCredit")
  const [reasonCode, setReasonCode] = useState("")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setPreview(null); setLoadError(null); setReasonCode(""); setReason("")
    if (!sale) return
    getSaleReversalPreview(sale.saleId)
      .then((p) => { setPreview(p); setHandling(p.canKeepAsCredit ? "KeepAsCredit" : "ReversePayment") })
      .catch((e) => setLoadError(e?.message ?? String(e)))
  }, [sale])

  const outstanding = preview ? Math.max(preview.total - preview.paid, 0) : 0
  const outcome = useMemo(() => {
    if (!preview) return { credit: 0, cashOut: 0 }
    let credit = 0, cashOut = 0
    for (const p of preview.payments) {
      if (handling === "KeepAsCredit" || p.onReverse === "BackToCredit") credit += p.amount
      else cashOut += p.amount
    }
    return { credit, cashOut }
  }, [preview, handling])

  const noteRequired = reasonCode === "Other"
  const fullReason = [reasonCode, reason.trim()].filter(Boolean).join(": ")
  const canConfirm = !!preview && !preview.isReversed && !!reasonCode && (!noteRequired || reason.trim().length > 0) && !saving

  const confirm = async () => {
    if (!sale || !canConfirm) return
    setSaving(true)
    try {
      const r = await reverseSale(sale.saleId, fullReason, preview!.payments.length ? handling : "ReversePayment")
      toast({
        title: mode === "correct" ? "Sale reversed — now enter it again" : "Sale reversed",
        description: [r.creditKept > 0 ? `${fmt(r.creditKept)} kept as customer credit` : "", r.paidBack > 0 ? `${fmt(r.paidBack)} paid back` : ""]
          .filter(Boolean).join(" · ") || undefined,
      })
      onReversed()
      if (mode === "correct") { if (onEnterAgain) onEnterAgain(sale.saleId); else router.push(`/livestock-sales/new?copy=${sale.saleId}`) }
    } catch (e: any) {
      toast({ title: "Not reversed", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={!!sale} onOpenChange={(o) => { if (!saving) onOpenChange(o) }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={mode === "correct" ? RotateCcw : Undo2} color={mode === "correct" ? "amber" : "red"}>
            {mode === "correct" ? "Correct sale" : "Reverse sale"} {sale?.reference ?? ""}
          </FormDialogTitle>
          <DialogDescription>
            {mode === "correct"
              ? "A posted sale is not edited. It is reversed, and a new sale is opened filled in from it for you to fix and save."
              : "The sale stays in the history, marked Reversed. Its income, what the customer owes and the animals or stock sold are undone."}
          </DialogDescription>
        </DialogHeader>

        {loadError ? (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{loadError}</div>
        ) : !preview ? (
          <div className="flex items-center gap-2 py-8 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Working out what this would do…</div>
        ) : (
          <div className="min-w-0 space-y-4">
            <FormSection title="The sale" color="amber" tinted columns={4}>
              <Figure label="Customer" value={preview.customerName || "Walk-in"} />
              <Figure label="Sale total" value={fmt(preview.total)} />
              <Figure label="Paid" value={fmt(preview.paid)} tone={preview.paid > 0 ? "good" : undefined} />
              <Figure label="Outstanding" value={fmt(outstanding)} tone={outstanding > 0 ? "warn" : undefined} />
            </FormSection>

            <FormSection title="This reversal will" color="orange" tinted columns={1}>
              <ul className="space-y-1 text-sm text-slate-700">
                <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> Reverse the sale's income of {fmt(preview.total)}</li>
                {sale && sale.lines.length > 0 && (
                  <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> Put back {sale.lines.map(saleLineText).join(", ")}</li>
                )}
                {outstanding > 0 && (
                  <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> Remove the {fmt(outstanding)} the customer still owes on it</li>
                )}
                {preview.payments.length > 0 && (
                  <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> Release the payments set against it (below)</li>
                )}
                <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> Keep the sale and its payments in the history</li>
              </ul>
            </FormSection>

            {preview.payments.length > 0 ? (
              <FormSection title="Payment handling" color="green" tinted columns={1}>
                <p className="text-sm text-slate-600">Reversing a sale does not by itself mean the money left the farm. Choose what happened to it.</p>
                <div className="space-y-1.5">
                  {preview.payments.map((p) => (
                    <div key={`${p.paymentId}-${p.fromCredit}`} className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border bg-white p-2.5 text-sm">
                      <span>
                        {p.paymentNumber ?? `#${p.paymentId}`} · {formatDateShort(p.date)}
                        <span className="ml-2 text-xs text-slate-500">
                          {p.fromCredit ? "customer credit used" : [p.method, p.accountName].filter(Boolean).join(" · ")}
                          {p.isUpfront ? " · with the sale" : ""}
                        </span>
                      </span>
                      <span className="font-semibold tabular-nums">{fmt(p.amount)}</span>
                    </div>
                  ))}
                </div>
                {preview.canKeepAsCredit ? (
                  <RadioGroup value={handling} onValueChange={(v) => setHandling(v as SalePaymentHandling)} className="gap-2">
                    <label className={cn("flex cursor-pointer gap-2 rounded-md border bg-white p-2.5", handling === "KeepAsCredit" && "border-blue-400 bg-blue-50/60")}>
                      <RadioGroupItem value="KeepAsCredit" className="mt-0.5" />
                      <span className="text-sm">
                        <span className="font-medium">Keep it as customer credit</span>
                        <span className="block text-xs text-slate-600">The money stays received. It becomes credit {preview.customerName} can use on another sale. The cash account does not change.</span>
                      </span>
                    </label>
                    <label className={cn("flex cursor-pointer gap-2 rounded-md border bg-white p-2.5", handling === "ReversePayment" && "border-red-300 bg-red-50/60")}>
                      <RadioGroupItem value="ReversePayment" className="mt-0.5" />
                      <span className="text-sm">
                        <span className="font-medium">Pay the money back</span>
                        <span className="block text-xs text-slate-600">
                          The money goes back out of the account it came into, shown in Cash Flow as a reversal or a refund (not an expense).
                          Credit that was used on this sale goes back to the customer as credit.
                        </span>
                      </span>
                    </label>
                  </RadioGroup>
                ) : (
                  <p className="rounded-md bg-red-50 p-2.5 text-xs text-red-800">
                    This sale has no customer to hold the money as credit, so {fmt(outcome.cashOut)} is paid back out of its cash account.
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Figure label="Becomes customer credit" value={fmt(outcome.credit)} />
                  <Figure label="Money out of cash" value={fmt(outcome.cashOut)} tone={outcome.cashOut > 0 ? "warn" : undefined} />
                </div>
              </FormSection>
            ) : (
              <p className="rounded-md bg-slate-50 p-3 text-sm text-slate-600">Nothing was paid on this sale, so no money moves.</p>
            )}

            <FormSection title="Reason" color="slate" tinted columns={1}>
              <div className="grid gap-2 sm:grid-cols-[200px_1fr]">
                <div>
                  <Label className="sr-only">Reason</Label>
                  <Select value={reasonCode} onValueChange={setReasonCode}>
                    <SelectTrigger className="w-full bg-white"><SelectValue placeholder="Choose a reason" /></SelectTrigger>
                    <SelectContent>
                      {REVERSAL_REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="bg-white"
                  placeholder={noteRequired ? "Say what happened (needed for Other)" : "Note (optional)"} />
              </div>
            </FormSection>
          </div>
        )}

        <FormDialogFooter onCancel={() => onOpenChange(false)} cancelDisabled={saving}>
          <Button onClick={confirm} disabled={!canConfirm}
            className={cn("px-6", mode === "correct" ? "bg-amber-700 text-white hover:bg-amber-800" : FORM_DIALOG_PRIMARY.red)}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {mode === "correct" ? "Reverse and correct" : "Reverse sale"}{preview ? ` · ${fmt(preview.total)}` : ""}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
