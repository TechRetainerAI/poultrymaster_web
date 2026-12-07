"use client"

// View a livestock sale -- poultry's SaleDetailsDialog: read-only, because a
// posted sale's money and stock are not edited. What IS allowed: change the
// note, Correct sale (reverse it and enter it again), Reverse sale, and for a
// reversed sale Edit & repost. Payments set against it are listed with their
// numbers and methods.

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { ExternalLink, Loader2, RotateCcw, ShoppingCart, Undo2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormSection } from "@/components/ui/form-section"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn, formatDateShort } from "@/lib/utils"
import { getSale, setSaleNote, type Sale } from "@/lib/api/livestock"
import { saleLineText } from "@/components/livestock/labels"

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-900">{children}</span>
    </div>
  )
}

export function LivestockSaleDetailsDialog({
  saleId, onOpenChange, canReverse, onReverse, onCorrect, onChanged, onRepost,
}: {
  saleId: number | null
  onOpenChange: (open: boolean) => void
  canReverse: boolean
  onReverse: (sale: Sale) => void
  /** Reverse it and enter it again. Defaults to opening Reverse in correct mode. */
  onCorrect?: (sale: Sale) => void
  onChanged?: () => void
  /** Edit & repost a reversed sale. Defaults to the New sale page. */
  onRepost?: (saleId: number) => void
}) {
  const fmt = useFmt()
  const router = useRouter()
  const { toast } = useToast()
  const [sale, setSale] = useState<Sale | null>(null)
  const [note, setNote] = useState("")
  const [savingNote, setSavingNote] = useState(false)

  useEffect(() => {
    setSale(null)
    if (!saleId) return
    getSale(saleId).then((s) => { setSale(s); setNote(s.notes ?? "") })
      .catch((e) => toast({ title: "Could not open the sale", description: e?.message ?? String(e), variant: "destructive" }))
  }, [saleId, toast])

  const reversed = sale?.status === "Reversed"
  const noteChanged = !!sale && (note.trim() || "") !== (sale.notes ?? "")

  return (
    <Dialog open={!!saleId} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ShoppingCart} color="amber">
            <span className="flex flex-wrap items-center gap-2">
              Sale {sale?.reference ?? (saleId ? `#${saleId}` : "")}
              {sale && (reversed
                ? <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700">Reversed</Badge>
                : <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-700">Posted</Badge>)}
            </span>
          </FormDialogTitle>
          <DialogDescription>
            {reversed
              ? "This sale was reversed. It stays here for the record; it no longer counts as income, animals or stock sold, or money owed. Use Edit & repost to enter it again with the mistake fixed."
              : "A posted sale cannot be edited. If something is wrong, use Correct sale (reverse it and enter it again) or Reverse sale."}
          </DialogDescription>
        </DialogHeader>

        {!sale ? (
          <div className="flex items-center gap-2 py-8 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        ) : (
          <div className="min-w-0 space-y-4">
            <FormSection title="Sale" color="amber" tinted columns={1} className="[&>div:last-child]:gap-1.5">
              <Row label="Date">{formatDateShort(sale.date)}</Row>
              <Row label="Customer">{sale.customerName || "Walk-in"}</Row>
              <Row label="Payment method">{sale.paymentMethod || "—"}</Row>
              <Row label="Total">{fmt(sale.total)}</Row>
              {!reversed && <Row label="Paid">{fmt(sale.paid)}</Row>}
              {!reversed && <Row label="Balance">{fmt(sale.owed)}</Row>}
              {!reversed && sale.dueDate && sale.owed > 0 && (
                <Row label="To be paid by"><span className={sale.overdue ? "text-rose-700" : ""}>{formatDateShort(sale.dueDate)}{sale.overdue ? " (overdue)" : ""}</span></Row>
              )}
              {sale.withdrawalOverride && <Row label="Sold under withdrawal">{sale.withdrawalOverride}</Row>}
            </FormSection>

            <FormSection title={sale.lines.length > 1 ? "Lines" : "Item"} color="orange" tinted columns={1} className="[&>div:last-child]:gap-2">
              {sale.lines.map((l) => (
                <div key={l.lineId} className="flex justify-between gap-3 rounded-md border bg-white p-2.5 text-sm">
                  <span>
                    {saleLineText(l)} <span className="text-slate-500">× {fmt(l.unitPrice)}</span>
                    {l.weightKg ? <span className="text-slate-500"> · {l.weightKg} kg live</span> : null}
                  </span>
                  <span className="tabular-nums font-medium">{fmt(l.lineTotal)}</span>
                </div>
              ))}
            </FormSection>

            {sale.payments.length > 0 && (
              <FormSection title="Payments" color="emerald" tinted columns={1} className="[&>div:last-child]:gap-2">
                {sale.payments.map((p) => (
                  <div key={`${p.paymentId}`} className={cn("flex justify-between gap-3 rounded-md border bg-white p-2.5 text-sm", p.reversedAt && "opacity-60 line-through")}>
                    <span>
                      {p.paymentNumber ?? `#${p.paymentId}`} · {formatDateShort(p.date)} · {p.accountName}
                      {p.method ? ` · ${p.method}` : ""}{p.isUpfront ? " · with the sale" : ""}
                    </span>
                    <span className="tabular-nums font-medium">{fmt(p.amount)}</span>
                  </div>
                ))}
              </FormSection>
            )}

            {reversed && (
              <FormSection title="Reversal" color="rose" tinted columns={1}>
                <div className="space-y-1.5">
                  <Row label="Reversed">{sale.reversedAt ? formatDateShort(sale.reversedAt) : "—"}</Row>
                  <Row label="By">{sale.reversedBy || "—"}</Row>
                  <Row label="Reason">{sale.reverseReason || "—"}</Row>
                </div>
              </FormSection>
            )}

            <FormSection title="Note" color="slate" tinted columns={1}>
              {reversed ? (
                <p className="text-sm text-slate-700">{sale.notes || "—"}</p>
              ) : (
                <>
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="bg-white"
                    placeholder="Internal note (does not change the sale's money or stock)" />
                  {noteChanged && (
                    <Button size="sm" variant="outline" disabled={savingNote} className="w-fit bg-white"
                      onClick={async () => {
                        setSavingNote(true)
                        try {
                          await setSaleNote(sale.saleId, note)
                          setSale({ ...sale, notes: note.trim() || null })
                          toast({ title: "Note saved" })
                          onChanged?.()
                        } catch (e: any) {
                          toast({ title: "Not saved", description: e?.message ?? String(e), variant: "destructive" })
                        } finally { setSavingNote(false) }
                      }}>
                      {savingNote && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save note
                    </Button>
                  )}
                </>
              )}
            </FormSection>
          </div>
        )}

        <FormDialogFooter onCancel={() => onOpenChange(false)} cancelLabel="Close">
          {sale && (
            <Button variant="outline" onClick={() => router.push(`/livestock-sales/${sale.saleId}`)}>
              <ExternalLink className="mr-2 h-4 w-4" /> Open
            </Button>
          )}
          {sale && reversed && (
            <Button className="bg-amber-700 text-white hover:bg-amber-800" onClick={() => { if (onRepost) { onOpenChange(false); onRepost(sale.saleId) } else router.push(`/livestock-sales/new?copy=${sale.saleId}`) }}>
              <RotateCcw className="mr-2 h-4 w-4" /> Edit &amp; repost
            </Button>
          )}
          {sale && !reversed && canReverse && (
            <>
              <Button variant="outline" className="border-red-200 text-red-700 hover:bg-red-50" onClick={() => onReverse(sale)}>
                <Undo2 className="mr-2 h-4 w-4" /> Reverse sale
              </Button>
              <Button className="bg-amber-700 text-white hover:bg-amber-800" onClick={() => (onCorrect ?? onReverse)(sale)}>
                <RotateCcw className="mr-2 h-4 w-4" /> Correct sale
              </Button>
            </>
          )}
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
