"use client"

// "Change project" on an approved expense or purchase, straight from its list.
// It is the same Project / Contract box as the purchase detail page: it moves or
// splits which project the record is reported under and keeps the history.
// Nothing is re-posted, so the record does not have to be reversed first.

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { getPurchase, type GenericPurchaseDetail } from "@/lib/api/generic"
import { ProjectAssignmentCard } from "./project-assignment-card"

export type ChangeProjectTarget =
  | { kind: "Expense"; id: number; amount: number; label: string }
  | { kind: "PayrollRun"; id: number; amount: number; label: string }
  | { kind: "Purchase"; id: number; label: string }

export function ChangeProjectDialog({
  target, onOpenChange, productName,
}: {
  target: ChangeProjectTarget | null
  /** Purchase lines: the product name for a line that has no description. */
  productName?: (productId: number) => string | undefined
  /** Called with false when it closes, so the list can reload its Project column. */
  onOpenChange: (open: boolean) => void
}) {
  const [purchase, setPurchase] = useState<GenericPurchaseDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setPurchase(null); setError(null)
    if (target?.kind !== "Purchase") return
    getPurchase(target.id).then(setPurchase).catch((e) => setError(e?.message ?? String(e)))
  }, [target])

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Project / contract — {target?.label}</DialogTitle>
          <DialogDescription>
            This is approved, but the project can still change. Only the project it is reported under moves;
            the amounts, cash, stock and supplier balance stay as they are.
          </DialogDescription>
        </DialogHeader>
        {target?.kind === "Expense" && (
          <ProjectAssignmentCard documentType="Expense" documentId={target.id} amount={target.amount} />
        )}
        {target?.kind === "PayrollRun" && (
          <ProjectAssignmentCard documentType="PayrollRun" documentId={target.id} amount={target.amount}
            note="The run's wages and the cash paid follow this split on each project's P&L and cash flow." />
        )}
        {target?.kind === "Purchase" && (
          error ? <p className="text-sm text-rose-600">{error}</p>
          : !purchase ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
          : (
            <ProjectAssignmentCard documentType="Purchase" documentId={purchase.genericPurchaseId}
              note="Bought goods become a project cost only when they are sold or used. Supplier payments follow these lines."
              lines={purchase.items.filter((it) => it.genericPurchaseItemId).map((it) => ({
                lineId: it.genericPurchaseItemId!, description: it.description || productName?.(it.genericProductId) || `Product #${it.genericProductId}`,
                quantity: it.quantity, amount: it.lineTotal ?? it.quantity * it.unitCost, unit: it.purchaseUnit,
              }))} />
          )
        )}
      </DialogContent>
    </Dialog>
  )
}
