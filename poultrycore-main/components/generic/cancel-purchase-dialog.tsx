"use client"

// Cancelling a draft purchase asks why (saved with it), like reversing an approved one does. A draft
// never moved stock or money, so there is nothing to undo.

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { cancelPurchase } from "@/lib/api/generic"

export function CancelPurchaseDialog({ purchaseId, onClose, onCancelled }: {
  purchaseId: number; onClose: () => void; onCancelled: () => void | Promise<void>
}) {
  const { toast } = useToast()
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  async function confirm() {
    setBusy(true)
    try {
      await cancelPurchase(purchaseId, reason.trim())
      toast({ title: `Purchase #${purchaseId} cancelled` })
      onClose()
      await onCancelled()
    } catch (e: any) {
      toast({ title: "Cancel failed", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel draft purchase #{purchaseId}?</DialogTitle>
          <DialogDescription>
            It was never approved, so no stock, cash or supplier balance changes. It stays in the list as cancelled, with your reason.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="cancel-purchase-reason">Why is it cancelled? *</Label>
          <Textarea id="cancel-purchase-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Keep the purchase</Button>
          <Button variant="destructive" onClick={confirm} disabled={busy || !reason.trim()}>
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Cancel the purchase
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
