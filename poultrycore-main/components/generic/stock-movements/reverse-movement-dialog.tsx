"use client"

/**
 * 574: Reverse Movement. Shows the original movement, what reversing it does
 * (exact layers put back or removed, the P&L effect undone, no cash), any
 * dependency that blocks it, and asks for a reason. The server re-checks
 * everything on post; the preview's fingerprint stops a stale confirmation.
 */

import { useEffect, useState } from "react"
import { Loader2, Undo2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Button } from "@/components/ui/button"
import { ReasonSelect } from "@/components/ui/reason-select"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { STOCK_MOVEMENT_REVERSAL_REASONS } from "@/lib/reversal-reasons"
import {
  StockMoveError, getReversalState, previewReversal, reverseMovement,
  type ReversalImpact, type ReversalState,
} from "@/lib/api/generic-stock-movements"
import { ImpactPanel, SectionLabel, fmtQty } from "./impact-panel"

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] leading-tight text-slate-500">{label}</div>
      <div className="break-words text-sm font-medium text-slate-800">{children ?? "—"}</div>
    </div>
  )
}

export function ReverseMovementDialog({ movementId, onClose, onReversed }: {
  movementId: number | null
  onClose: () => void
  onReversed: () => void
}) {
  const { toast } = useToast()
  const [state, setState] = useState<ReversalState | null>(null)
  const [impact, setImpact] = useState<ReversalImpact | null>(null)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function load(id: number) {
    setState(null); setImpact(null); setError(null)
    try {
      const st = await getReversalState(id)
      setState(st)
      if (st.eligible) setImpact(await previewReversal(id))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  useEffect(() => {
    if (movementId == null) return
    setReason("")
    void load(movementId)
  }, [movementId])

  async function confirm() {
    if (movementId == null || !impact) return
    if (!reason.trim()) { setError("Choose a reason for the reversal."); return }
    setBusy(true); setError(null)
    try {
      const res = await reverseMovement(movementId, reason.trim(), impact.fingerprint)
      toast({ title: "Movement reversed", description: `${state?.reference ?? "Movement"} reversed. Stock is now ${fmtQty(res.resultingStock)} ${res.unit}.` })
      onReversed()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      if (e instanceof StockMoveError && e.code === "ImpactChanged") void load(movementId)
    } finally { setBusy(false) }
  }

  return (
    <Dialog open={movementId != null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={Undo2} color="rose">Reverse movement {state?.reference ?? ""}</FormDialogTitle>
          <DialogDescription>
            The original stays in the history. A linked reversal puts the stock back exactly where it came from
            (or removes exactly the stock it added) and undoes its P&amp;L effect. No cash moves.
          </DialogDescription>
        </DialogHeader>

        {!state && !error ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking…</div>
        ) : state && (
          <div className="min-w-0 space-y-4">
            <section>
              <SectionLabel>Original movement</SectionLabel>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Field label="Reference">{state.reference ?? `#${state.movementId}`}</Field>
                <Field label="Item">{state.productName}</Field>
                <Field label="Date">{fmtDateTime(state.movementDate)}</Field>
                <Field label="Type">{state.movementType}</Field>
                <Field label="Quantity">{state.quantity > 0 ? "+" : "−"}{fmtQty(Math.abs(state.quantity))} {state.unit}</Field>
                <Field label="Reason">{state.reasonLabel ?? state.reason ?? "—"}</Field>
              </div>
            </section>

            {!state.eligible && (
              <section>
                <SectionLabel>Cannot be reversed now</SectionLabel>
                <div className="space-y-2">
                  {state.blockers.map((b) => (
                    <p key={b.code} className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{b.message}</p>
                  ))}
                </div>
                {state.dependencies.length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    <div className="text-[11px] text-slate-500">Later activity using this stock</div>
                    {state.dependencies.map((d) => (
                      <div key={`${d.movementId}-${d.label}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                        <span><span className="font-medium">{d.label}</span> · {fmtDateTime(d.date)}</span>
                        <span className="tabular-nums">{fmtQty(d.quantity)} {state.unit}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {impact && (
              <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-3">
                <ImpactPanel impact={impact} currentStock={impact.state.currentStock} resultingStock={impact.state.resultingStock}
                             title="What the reversal does" />
              </div>
            )}

            {state.eligible && (
              <section>
                <SectionLabel>Reason for the reversal *</SectionLabel>
                <ReasonSelect options={STOCK_MOVEMENT_REVERSAL_REASONS} value={reason} onChange={setReason} />
              </section>
            )}
          </div>
        )}

        {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        <FormDialogFooter onCancel={onClose} cancelLabel={state && !state.eligible ? "Close" : "Cancel"} cancelDisabled={busy}>
          {state?.eligible && (
            <Button className={FORM_DIALOG_PRIMARY.rose} onClick={confirm} disabled={busy || !impact || !reason.trim()}>
              {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Reversing…</> : "Reverse movement"}
            </Button>
          )}
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
