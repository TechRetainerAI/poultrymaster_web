"use client"

// Sell a domain, database or hosting plan you bought to a customer (migration 754): one normal Generic
// sale on credit. What it cost you is a separate expense and is not touched.

import { useEffect, useState } from "react"
import { Loader2, Tag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { useToast } from "@/hooks/use-toast"
import { newKey } from "@/components/generic/software/pay-hosting-dialog"
import { AddSelect } from "@/components/generic/software/quick-add"
import { F, PRIMARY } from "@/components/generic/software/software-shell"
import type { SoftwareLookups } from "@/lib/api/generic-software"
import { sellHosting, type Hosting } from "@/lib/api/generic-software-running"
import { useKeptForm } from "@/lib/generic/form-return"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

const BLANK = { key: "", customerId: "", productId: "", price: "", tax: "", handOver: false }

export function SellHostingDialog({ hosting, onClose, onSold, lookups }: { hosting: Hosting | null; onClose: () => void; onSold: () => void; lookups: SoftwareLookups | null }) {
  const { toast } = useToast()
  const [f, setF] = useState(BLANK)
  const [busy, setBusy] = useState(false)
  const id = hosting?.hostingId
  useEffect(() => {
    if (hosting) setF({ key: newKey(), customerId: String(hosting.customerId ?? ""), productId: String(hosting.productId ?? ""), price: String(hosting.sellPrice ?? ""), tax: "", handOver: hosting.kind === "Domain" })
    // Only when it opens for this one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useKeptForm("sell hosting", !!hosting, f, setF)
  const set = (x: Partial<typeof BLANK>) => setF((o) => ({ ...o, ...x }))
  const total = Math.round(Number(f.price) * (100 + Number(f.tax))) / 100
  const sell = async () => {
    if (!hosting) return
    setBusy(true)
    try {
      await sellHosting(hosting.hostingId, { key: f.key, customerId: Number(f.customerId), productId: f.productId ? Number(f.productId) : null, price: Number(f.price), taxPercent: Number(f.tax), handOver: f.handOver })
      toast({ title: "Sold", description: `${fmtMoney(total)} is now on their account.` }); onSold()
    } catch (e: any) { toast({ title: "Not sold", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <Dialog open={!!hosting} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader><FormDialogTitle icon={Tag} color="purple">Sell {hosting?.name}</FormDialogTitle><DialogDescription>This makes one sale on credit. Take the money on the Customer payments page.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <F label="Customer *" className="col-span-2"><AddSelect add="customer" id="hs-customer" value={f.customerId} onChange={(customerId) => set({ customerId })}><option value="">Choose the customer</option>{lookups?.clients.map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</AddSelect></F>
          <F label="Selling price *"><Input id="hs-price" type="number" min="0" step="0.01" value={f.price} onChange={(e) => set({ price: e.target.value })} /></F>
          <F label="Tax %"><Input id="hs-tax" type="number" min="0" max="100" step="0.1" placeholder="0" value={f.tax} onChange={(e) => set({ tax: e.target.value })} /></F>
          <F label="Count the sale for this software" className="col-span-2"><AddSelect add="product" id="hs-product" value={f.productId} onChange={(productId) => set({ productId })}><option value="">Not one software</option>{lookups?.products.map((p) => <option key={p.productId} value={p.productId}>{p.name}</option>)}</AddSelect></F>
          <label className="col-span-2 flex items-start gap-2 text-sm"><Checkbox id="hs-hand" checked={f.handOver} onCheckedChange={(x) => set({ handOver: !!x })} /> <span>It belongs to them from now on. Leave this off for something shared, like one database for many customers.</span></label>
          <p className="col-span-2 text-sm text-slate-700">They will owe <b className="tabular-nums">{fmtMoney(total)}</b></p>
        </div>
        <FormDialogFooter onCancel={onClose} cancelDisabled={busy}><Button id="hs-go" className={PRIMARY} disabled={busy || !f.customerId || !(Number(f.price) > 0)} onClick={sell}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Sell it</Button></FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
