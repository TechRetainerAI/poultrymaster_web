"use client"

/**
 * 574: one stock movement in full -- the record, its financial effect on the
 * cost layers it touched, and its reversal links / reversal eligibility.
 */

import { useEffect, useState } from "react"
import Link from "next/link"
import { Loader2, ArrowUpDown } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { fmtDateTime, fmtInstant } from "@/lib/utils/company-datetime"
import { COST_SOURCE_LABEL, getMovementDetail, type MovementDetail, type StockMovementRow } from "@/lib/api/generic-stock-movements"
import { ImpactPanel, SectionLabel, fmtQty } from "./impact-panel"

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="text-[11px] leading-tight text-slate-500">{label}</div>
      <div className="break-words text-sm font-medium text-slate-800">{children ?? "—"}</div>
    </div>
  )
}

/** Where the source document of a system movement lives. */
export function sourceLink(r: Pick<StockMovementRow, "referenceType" | "referenceId">): { href: string; label: string } | null {
  if (r.referenceId == null) return null
  switch (r.referenceType) {
    case "Purchase": return { href: `/generic-inventory?tab=purchases&purchase=${r.referenceId}`, label: "View purchase" }
    case "Sale": return { href: `/generic-sales?sale=${r.referenceId}`, label: "View sale" }
    case "GenericInternalUsage": return { href: `/generic-internal-use`, label: "View internal use" }
    case "GenericDelivery": return { href: `/generic-deliveries`, label: "View delivery" }
    case "VehicleLoading": return { href: `/generic-deliveries/${r.referenceId}`, label: "View delivery run" }
    default: return null
  }
}

export function MovementDetailsDialog({ row, onClose, onOpenMovement, onReverse }: {
  row: StockMovementRow | null
  onClose: () => void
  onOpenMovement: (movementId: number) => void
  onReverse: (movementId: number) => void
}) {
  const [data, setData] = useState<MovementDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!row) { setData(null); return }
    let live = true
    setData(null); setError(null)
    getMovementDetail(row.genericStockMovementId)
      .then((d) => { if (live) setData(d) })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [row])

  const link = row ? sourceLink(row) : null

  return (
    <Dialog open={row != null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ArrowUpDown} color="purple">
            {row?.reference ?? `Movement #${row?.genericStockMovementId ?? ""}`}
          </FormDialogTitle>
          <DialogDescription>{row?.productName} · {row?.movementType}</DialogDescription>
        </DialogHeader>

        {row && (
          <div className="min-w-0 space-y-4">
            <section>
              <SectionLabel>Movement</SectionLabel>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Field label="Date">{fmtDateTime(row.movementDate, row)}</Field>
                <Field label="Quantity">{row.quantity > 0 ? "+" : "−"}{fmtQty(Math.abs(row.quantity))} {row.unitOfMeasure}</Field>
                <Field label="Stock after">{fmtQty(row.runningBalance)} {row.unitOfMeasure}</Field>
                <Field label="Reason" className="col-span-2 sm:col-span-3">{row.reasonLabel ?? row.reason ?? "—"}{row.reasonLabel && row.reason && row.reason !== row.reasonLabel ? ` — ${row.reason.replace(`${row.reasonLabel}: `, "")}` : ""}</Field>
                <Field label="Recorded by">{row.createdBy ?? "—"}{row.createdAt ? `, ${fmtInstant(row.createdAt)}` : ""}</Field>
                {row.costSource && <Field label="Cost source">{COST_SOURCE_LABEL[row.costSource] ?? row.costSource}</Field>}
                {row.status && <Field label="Status">{row.status}</Field>}
                {row.notes && <Field label="Notes" className="col-span-2 sm:col-span-3">{row.notes}</Field>}
              </div>
              <div className="mt-2 flex flex-wrap gap-3 text-sm">
                {row.reversedByMovementId && (
                  <button className="text-blue-600 hover:underline" onClick={() => onOpenMovement(row.reversedByMovementId!)}>View reversal</button>
                )}
                {row.reversesMovementId && (
                  <button className="text-blue-600 hover:underline" onClick={() => onOpenMovement(row.reversesMovementId!)}>View original movement</button>
                )}
                {link && <Link className="text-blue-600 hover:underline" href={link.href}>{link.label}</Link>}
              </div>
              {row.reversalReason && <p className="mt-1 text-xs text-rose-700">Reversed: {row.reversalReason}</p>}
            </section>

            {error ? <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>
              : !data ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
              : (
                <>
                  <ImpactPanel impact={data} title="Financial effect" />
                  {row.isManual && !data.reversal.eligible && row.status === "Active" && (
                    <section>
                      <SectionLabel>Reversal</SectionLabel>
                      {data.reversal.blockers.map((b) => (
                        <p key={b.code} className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">{b.message}</p>
                      ))}
                    </section>
                  )}
                </>
              )}
          </div>
        )}

        <FormDialogFooter onCancel={onClose} cancelLabel="Close">
          {row && data?.reversal.eligible && (
            <Button className={FORM_DIALOG_PRIMARY.rose} onClick={() => onReverse(row.genericStockMovementId)}>Reverse movement</Button>
          )}
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
