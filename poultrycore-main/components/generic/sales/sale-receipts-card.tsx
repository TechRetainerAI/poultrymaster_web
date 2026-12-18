"use client"

// 697: receipts / pictures on a sale. Evidence only (no money moves), so they
// can be added or removed at any status, like expense receipts (689).

import { useEffect, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { ExpenseReceiptsField, receiptItemsFromSaved, uploadPendingReceipts, type ReceiptItem } from "@/components/expense/expense-receipts-field"
import { getSaleReceipts, setSaleReceipts } from "@/lib/api/generic"

export function SaleReceiptsCard({ saleId, canEdit = true }: { saleId: number; canEdit?: boolean }) {
  const { toast } = useToast()
  const [saved, setSaved] = useState<ReceiptItem[]>([])
  const [items, setItems] = useState<ReceiptItem[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    getSaleReceipts(saleId)
      .then((list) => { if (cancelled) return; const r = receiptItemsFromSaved(list); setSaved(r); setItems(r) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [saleId])

  const changed = items.map((i) => i.key).join(",") !== saved.map((i) => i.key).join(",")

  async function save() {
    setSaving(true)
    try {
      const list = await uploadPendingReceipts(items)
      const r = receiptItemsFromSaved(await setSaleReceipts(saleId, list))
      setSaved(r); setItems(r)
      toast({ title: "Receipts saved" })
    } catch (e: any) {
      toast({ title: "Could not save the receipts", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Card>
      <CardHeader className="pb-1"><CardTitle className="text-xs uppercase tracking-wide text-slate-500">Receipts</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        <ExpenseReceiptsField value={items} onChange={setItems} disabled={saving} readOnly={!canEdit} label="" />
        {canEdit && changed && (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" disabled={saving} onClick={() => setItems(saved)}>Undo</Button>
            <Button size="sm" disabled={saving} onClick={save}>{saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Save receipts</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
