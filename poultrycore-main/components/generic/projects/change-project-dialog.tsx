"use client"

// "Change project" on an approved expense or purchase, straight from its list.
// It moves or splits which project the record is reported under and keeps the
// history. Nothing is re-posted, so the record does not have to be reversed first.
// 613: for a purchase, the stock that came from a changed line and is still on
// hand moves to the new project too (by default) -- see PurchaseProjectChange.

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ProjectAssignmentCard } from "./project-assignment-card"
import { PurchaseProjectChange } from "./purchase-project-change"

export type ChangeProjectTarget =
  | { kind: "Expense"; id: number; amount: number; label: string }
  | { kind: "PayrollRun"; id: number; amount: number; label: string }
  | { kind: "Purchase"; id: number; label: string }

export function ChangeProjectDialog({
  target, onOpenChange,
}: {
  target: ChangeProjectTarget | null
  /** kept for callers; the purchase panel names its own lines */
  productName?: (productId: number) => string | undefined
  /** Called with false when it closes, so the list can reload its Project column. */
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className={target?.kind === "Purchase" ? "max-w-2xl max-h-[90vh] overflow-y-auto" : "max-w-lg max-h-[85vh] overflow-y-auto"}>
        <DialogHeader>
          <DialogTitle>Project / contract — {target?.label}</DialogTitle>
          <DialogDescription>
            {target?.kind === "Purchase"
              ? "This purchase is approved, but its project can still change, line by line. The amounts, cash and the supplier balance stay as they are; the stock still on hand from a changed line moves with it unless you choose otherwise."
              : "This is approved, but the project can still change. Only the project it is reported under moves; the amounts, cash and balances stay as they are."}
          </DialogDescription>
        </DialogHeader>
        {target?.kind === "Expense" && (
          <ProjectAssignmentCard documentType="Expense" documentId={target.id} amount={target.amount} />
        )}
        {target?.kind === "PayrollRun" && (
          <ProjectAssignmentCard documentType="PayrollRun" documentId={target.id} amount={target.amount}
            note="The run's wages and the cash paid follow this split on each project's P&L and cash flow." />
        )}
        {target?.kind === "Purchase" && <PurchaseProjectChange purchaseId={target.id} />}
      </DialogContent>
    </Dialog>
  )
}
