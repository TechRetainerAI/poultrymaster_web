"use client"

/**
 * 589: one stock transfer -- what moved, from which sources, and its reversal.
 * A transfer is reversed exactly (every piece back into the layer it came
 * from) only while the destination has not used the stock; otherwise the
 * dialog lists what used it.
 */

import { useEffect, useState } from "react"
import { ArrowRightLeft, Loader2, Undo2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { ReasonSelect } from "@/components/ui/reason-select"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { STOCK_TRANSFER_REVERSAL_REASONS } from "@/lib/reversal-reasons"
import { getStockTransfer, reverseStockTransfer, type StockTransfer } from "@/lib/api/generic-stock-movements"
import { Figure, SectionLabel, fmtQty } from "./impact-panel"

export function TransferDetailsDialog({ transferId, onClose, canReverse, startReversing = false, onReversed }: {
  transferId: number | null
  onClose: () => void
  canReverse: boolean
  /** open straight at the reversal step */
  startReversing?: boolean
  onReversed?: () => void
}) {
  const { toast } = useToast()
  const gh = useFmt()
  const [t, setT] = useState<StockTransfer | null>(null)
  const [reversing, setReversing] = useState(false)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setT(null); setError(null); setReason(""); setReversing(startReversing)
    if (transferId == null) return
    getStockTransfer(transferId).then(setT).catch((e) => setError(e?.message ?? String(e)))
  }, [transferId, startReversing])

  async function confirm() {
    if (!t?.transferId || !reason.trim()) return
    setBusy(true); setError(null)
    try {
      const res = await reverseStockTransfer(t.transferId, reason.trim())
      toast({ title: "Transfer reversed", description: `${res.reference}: ${fmtQty(res.quantity)} ${res.unit} back to ${res.fromScope}.` })
      onReversed?.()
      onClose()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  const state = t?.reversal
  const reversible = canReverse && t?.status === "Active"

  return (
    <Dialog open={transferId != null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ArrowRightLeft} color="blue">
            {t?.reference ?? "Stock transfer"}
          </FormDialogTitle>
          <DialogDescription>
            {t ? <>{t.productName}: {fmtQty(t.quantity)} {t.unit} from <b>{t.fromScope}</b> to <b>{t.toScope}</b></> : "Loading…"}
          </DialogDescription>
        </DialogHeader>

        {!t ? (
          error ? null : <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        ) : (
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge className={t.status === "Active" ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-700"}>{t.status}</Badge>
              <span className="text-slate-600">{fmtDateTime(t.transferDate, t)} · {t.createdBy ?? "—"}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Figure label="Quantity moved" value={`${fmtQty(t.quantity)} ${t.unit}`} hint="Company stock unchanged" />
              <Figure label="Acquisition value reassigned" value={gh(t.acquisitionValue)} />
              <Figure label="Not yet expensed" value={gh(t.deferredValue)} hint="Expensed by the destination when used" />
              <Figure label="Already expensed" value={gh(t.alreadyExpensed)}
                      hint={t.expenseMoved > 0 ? `Moved to ${t.toScope} (non-cash, nets to 0)` : t.alreadyExpensed > 0 ? `Stays with ${t.fromScope}` : undefined} />
              <Figure label="Cash · supplier · revenue" value={gh(0)} tone="text-slate-500" hint="No money moves" />
              <Figure label="Method" value={t.method === "Chosen" ? "Chosen sources" : t.method} />
            </div>
            <section>
              <SectionLabel>Reason</SectionLabel>
              <p className="text-sm text-slate-700">{t.reason}{t.notes ? ` · ${t.notes}` : ""}</p>
              {t.status === "Reversed" && (
                <p className="mt-1 text-sm text-slate-600">
                  Reversed {t.reversedAt ? fmtDateTime(t.reversedAt) : ""} by {t.reversedBy ?? "—"}: {t.reversalReason}
                </p>
              )}
            </section>
            <section>
              <SectionLabel>Stock sources transferred</SectionLabel>
              <div className="space-y-1.5">
                {t.lines.map((l, i) => (
                  <div key={`${l.sourceLayerId}-${i}`} className="rounded-md border bg-white px-2.5 py-2 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-800">{l.source}</span>
                      <span className="tabular-nums font-semibold">{gh(l.cost)}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      {fmtQty(l.quantity)} {t.unit} @ {gh(l.unitCost)}
                      {l.alreadyExpensed > 0 && <> · already expensed {gh(l.alreadyExpensed)}</>}
                      {l.acquired && <> · acquired {fmtDateTime(l.acquired)}</>}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {reversing && reversible && state && (
              !state.eligible ? (
                <section>
                  <SectionLabel>Cannot be reversed now</SectionLabel>
                  <div className="space-y-2">
                    {state.blockers.map((b) => (
                      <p key={b.code} className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{b.message}</p>
                    ))}
                  </div>
                  {state.dependencies.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      <div className="text-[11px] text-slate-500">Used by {t.toScope} since</div>
                      {state.dependencies.map((d, i) => (
                        <div key={`${d.label}-${i}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                          <span><span className="font-medium">{d.label}</span> · {fmtDateTime(d.date)}</span>
                          <span className="tabular-nums">{fmtQty(d.quantity)} {t.unit}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ) : (
                <section className="rounded-lg border border-rose-200 bg-rose-50/40 p-3">
                  <SectionLabel>Reverse this transfer</SectionLabel>
                  <p className="mb-2 text-sm text-slate-700">
                    {fmtQty(t.quantity)} {t.unit} go back to {t.fromScope}, into the stock sources they came from.
                    {t.expenseMoved > 0 && <> The {gh(t.expenseMoved)} of expensed cost moved with them goes back too.</>}
                  </p>
                  <ReasonSelect options={STOCK_TRANSFER_REVERSAL_REASONS} value={reason} onChange={setReason} />
                </section>
              )
            )}
          </div>
        )}

        {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        <FormDialogFooter onCancel={onClose} cancelLabel="Close" cancelDisabled={busy}>
          {reversible && !reversing && (
            <Button variant="outline" className="border-rose-200 text-rose-700" onClick={() => setReversing(true)}>
              <Undo2 className="mr-1 h-4 w-4" /> Reverse transfer
            </Button>
          )}
          {reversible && reversing && state?.eligible && (
            <Button className={FORM_DIALOG_PRIMARY.rose} onClick={confirm} disabled={busy || !reason.trim()}>
              {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Reversing…</> : "Reverse transfer"}
            </Button>
          )}
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
