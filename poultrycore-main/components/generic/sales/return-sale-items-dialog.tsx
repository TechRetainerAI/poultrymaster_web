"use client"

/**
 * 609: Return items from an approved sale. Each return is against the actual
 * sale line: the stock goes back to the project (or General) it was sold from,
 * at the cost it left at; revenue, header discount and tax come back in the
 * same proportion as the sale. Damaged items come back and are written off as
 * a loss of that project. The customer gets a credit (their balance drops), or
 * is refunded in cash (never more than they paid).
 * "Review return" runs the real return and rolls it back; nothing here is
 * recomputed in the browser beyond a rough estimate while typing.
 */

import { useEffect, useRef, useState } from "react"
import { Loader2, PackageOpen } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { NumberInput } from "@/components/ui/number-input"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { ReasonSelect } from "@/components/ui/reason-select"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { companyToday } from "@/lib/regional/business-time"
import { SALE_RETURN_REASONS } from "@/lib/reversal-reasons"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import {
  getSaleReturnable, postSaleReturn, previewSaleReturn,
  type ReturnCondition, type ReturnHandling, type SaleReturn, type SaleReturnable, type SaleReturnInput,
} from "@/lib/api/generic-project-sales"
import { Figure, SectionLabel, fmtQty } from "@/components/generic/stock-movements/impact-panel"

const today = () => companyToday()
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

export function ReturnSaleItemsDialog({ open, onOpenChange, saleId, onPosted }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  saleId: number
  onPosted?: (r: SaleReturn) => void
}) {
  const { toast } = useToast()
  const gh = useFmt()
  const [data, setData] = useState<SaleReturnable | null>(null)
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [qty, setQty] = useState<Record<number, string>>({})
  const [cond, setCond] = useState<Record<number, ReturnCondition>>({})
  const [handling, setHandling] = useState<ReturnHandling>("Credit")
  const [accountId, setAccountId] = useState("")
  const [date, setDate] = useState(today())
  const [reason, setReason] = useState("")
  const [notes, setNotes] = useState("")
  const [preview, setPreview] = useState<SaleReturn | null>(null)
  const [busy, setBusy] = useState<"load" | "preview" | "post" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const requestKey = useRef(newKey())

  useEffect(() => {
    if (!open) return
    setQty({}); setCond({}); setDate(today()); setReason(""); setNotes(""); setPreview(null); setError(null)
    requestKey.current = newKey()
    setBusy("load")
    Promise.all([getSaleReturnable(saleId), getCashAccounts().catch(() => [] as GenericCashAccount[])])
      .then(([r, a]) => {
        setData(r)
        const active = a.filter((x) => x.isActive !== false)
        setAccounts(active)
        setAccountId(active[0] ? String(active[0].genericCashAccountId) : "")
        setHandling(r.hasCustomer ? "Credit" : "Refund")
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(null))
  }, [open, saleId])

  useEffect(() => { setPreview(null); setError(null) }, [qty, cond, handling, accountId, date, reason, notes])

  const lines = (data?.lines ?? []).filter((l) => l.returnable > 0)
  const estimate = lines.reduce((a, l) => a + (Number(qty[l.saleItemId]) || 0) * l.creditPerUnit, 0)
  const maxRefund = Math.max((data?.paid ?? 0) - (data?.refunded ?? 0), 0)

  function buildInput(): SaleReturnInput | string {
    const picked = lines
      .map((l) => ({ l, q: Number(qty[l.saleItemId]) || 0 }))
      .filter((x) => x.q > 0)
    if (picked.length === 0) return "Enter how many of at least one item came back."
    const over = picked.find((x) => x.q > x.l.returnable + 0.0005)
    if (over) return `${over.l.description}: only ${fmtQty(over.l.returnable)} ${over.l.unit} can still be returned.`
    if (handling === "Refund" && !accountId) return "Choose the cash account the refund is paid from."
    if (!reason.trim()) return "Give a reason for the return."
    return {
      lines: picked.map((x) => ({ saleItemId: x.l.saleItemId, quantity: x.q, condition: cond[x.l.saleItemId] ?? "Resaleable" })),
      handling,
      cashAccountId: handling === "Refund" ? Number(accountId) : null,
      reason: reason.trim(),
      notes: notes.trim() || null,
      date: date || null,
      requestKey: requestKey.current,
    }
  }

  async function review() {
    const input = buildInput()
    if (typeof input === "string") { setError(input); return }
    setBusy("preview"); setError(null)
    try { setPreview(await previewSaleReturn(saleId, input)) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }

  async function post() {
    const input = buildInput()
    if (typeof input === "string" || !preview) return
    setBusy("post"); setError(null)
    try {
      const res = await postSaleReturn(saleId, input)
      toast({
        title: "Return recorded",
        description: `${res.reference ?? "Return"}: ${gh(res.creditAmount)} ${res.handling === "Refund" ? "refunded" : "credited to the customer"}`,
      })
      onPosted?.(res)
      onOpenChange(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(null) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={PackageOpen} color="orange">Return items</FormDialogTitle>
          <DialogDescription>
            Items come back against this sale&apos;s own lines: stock returns to the project it was sold from, and revenue,
            discount and tax are taken back in the same proportion. To undo the whole sale, use Reverse instead.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
          {busy === "load" && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading the sale…</div>}

          {data && lines.length === 0 && (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">Everything on this sale has already been returned.</div>
          )}

          {lines.length > 0 && (
            <FormSection title="What came back" color="orange" tinted columns={1} stackOnMobile>
              <div className="space-y-2">
                {lines.map((l) => (
                  <div key={l.saleItemId} className="rounded-md border border-slate-200 bg-white p-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <div className="font-medium text-slate-800">{l.description}</div>
                      <div className="text-xs text-slate-500">
                        Sold {fmtQty(l.quantity)} {l.unit}{l.returned > 0 ? `, ${fmtQty(l.returned)} returned already` : ""}
                        {l.project ? ` · ${l.project}` : ""}
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <FormField label="Quantity returned" hint={`Up to ${fmtQty(l.returnable)} · ${gh(l.creditPerUnit)} each`}>
                        <NumberInput value={qty[l.saleItemId] ?? ""} placeholder="0"
                                     onChange={(e) => setQty((s) => ({ ...s, [l.saleItemId]: e.target.value }))} />
                      </FormField>
                      {l.itemType === "Product" ? (
                        <FormField label="Condition">
                          <Select value={cond[l.saleItemId] ?? "Resaleable"}
                                  onValueChange={(v) => setCond((s) => ({ ...s, [l.saleItemId]: v as ReturnCondition }))}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Resaleable">Good, back into stock</SelectItem>
                              <SelectItem value="Damaged">Damaged, written off</SelectItem>
                            </SelectContent>
                          </Select>
                        </FormField>
                      ) : <div />}
                    </div>
                  </div>
                ))}
              </div>
            </FormSection>
          )}

          {lines.length > 0 && (
            <FormSection title="The customer's money" color="blue" tinted>
              <FormField label="Give back as *" hint={!data?.hasCustomer ? "A walk-in sale has no balance to credit." : undefined}>
                <Select value={handling} onValueChange={(v) => setHandling(v as ReturnHandling)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Credit" disabled={!data?.hasCustomer}>Credit (reduce what they owe)</SelectItem>
                    <SelectItem value="Refund">Cash refund</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              {handling === "Refund" ? (
                <FormField label="Paid from *" hint={`They paid ${gh(maxRefund)} that can be refunded.`}>
                  <Select value={accountId} onValueChange={setAccountId}>
                    <SelectTrigger><SelectValue placeholder="Cash account" /></SelectTrigger>
                    <SelectContent>
                      {accounts.map((a) => (
                        <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
              ) : <div />}
              <FormField label="Return date">
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </FormField>
              <FormField label="Reason *">
                <ReasonSelect options={SALE_RETURN_REASONS} value={reason} onChange={setReason} />
              </FormField>
              <FormField label="Notes" full>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
              </FormField>
            </FormSection>
          )}

          {estimate > 0 && !preview && (
            <div className="text-sm text-slate-600">About {gh(estimate)} goes back to the customer. Review the return for the exact figures.</div>
          )}

          {preview && (
            <div className="space-y-3 rounded-lg border border-orange-200 bg-orange-50/40 p-3">
              <SectionLabel>What this return does</SectionLabel>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Figure label="Revenue taken back" value={gh(preview.revenueAmount)} />
                <Figure label="Tax taken back" value={gh(preview.taxAmount)} />
                <Figure label={preview.handling === "Refund" ? "Cash refunded" : "Credited to the customer"}
                        value={gh(preview.creditAmount)} tone="text-orange-700" />
              </div>
              <div className="space-y-1 text-sm">
                {preview.lines.map((l) => (
                  <div key={l.saleItemId} className="flex flex-wrap justify-between gap-x-3 border-t border-orange-100 pt-1">
                    <span>{fmtQty(l.quantity)} × {l.description}{l.condition === "Damaged" ? " (damaged, written off)" : ""}</span>
                    <span className="text-slate-600">
                      {l.scopes?.length ? `back to ${l.scopes.join(", ")} · ` : ""}cost {gh(l.cost)} · {gh(l.creditAmount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && <div className="rounded-md border border-red-200 bg-red-50 p-2.5 text-sm text-red-700">{error}</div>}
        </div>

        <FormDialogFooter onCancel={() => onOpenChange(false)} cancelDisabled={busy === "post"}>
          {!preview ? (
            <Button onClick={review} disabled={busy !== null || lines.length === 0} className={FORM_DIALOG_PRIMARY.orange}>
              {busy === "preview" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Review return
            </Button>
          ) : (
            <Button onClick={post} disabled={busy !== null} className={FORM_DIALOG_PRIMARY.orange}>
              {busy === "post" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Record return
            </Button>
          )}
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
