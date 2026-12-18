"use client"

// 696: customer order & delivery settings. Only settings the system enforces
// are shown here; each one says what it changes.

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useAuthStore } from "@/lib/store/auth-store"
import { getOrderDeliverySettings, saveOrderDeliverySettings, type OrderDeliverySettings } from "@/lib/api/generic-customer-orders"

const TOGGLES: Array<{ key: keyof OrderDeliverySettings; label: string; on: string; off: string }> = [
  { key: "reserveInventoryOnConfirm", label: "Hold stock when an order is confirmed",
    on: "Confirmed orders reserve their stock, so direct sales and other loads cannot take it.",
    off: "Stock is only taken when the order goes on a delivery run." },
  { key: "allowBackorders", label: "Allow orders for more than is in stock",
    on: "An order can be confirmed even when there is not enough free stock yet.",
    off: "An order can only be confirmed when free stock covers all of it." },
  { key: "allowPartialFulfillment", label: "Allow sending part of an order on a run",
    on: "You choose how much of each line goes on a run; the rest can follow later.",
    off: "Everything still to be sent on an order goes on the same run." },
  { key: "allowMultiRunAssignment", label: "Allow one order on several runs at once",
    on: "Parts of the same order can be out on different vehicles.",
    off: "An order must come back from one run before it goes on another." },
  { key: "allowCreditSalesDuringDelivery", label: "Allow leaving goods on credit during a delivery",
    on: "A customer can pay later; what they owe goes on their account.",
    off: "Every stop and direct sale must be paid in full (deposits count)." },
]

const DELIVERY_TYPES = [
  { value: "DirectSales", label: "Direct sales" },
  { value: "CustomerOrder", label: "Customer orders" },
  { value: "Mixed", label: "Mixed (orders + direct sales)" },
]
const FULFILMENT = [
  { value: "CompanyDelivery", label: "Company delivery" },
  { value: "CustomerCollection", label: "Customer collection" },
  { value: "ThirdParty", label: "Third-party delivery" },
  { value: "ServiceFulfillment", label: "Service fulfilment" },
  { value: "Other", label: "Other" },
]

export function OrderSettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { toast } = useToast()
  const farmId = useAuthStore(s => s.activeFarmId) ?? ""
  const [s, setS] = useState<OrderDeliverySettings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !farmId) return
    setS(null)
    getOrderDeliverySettings(farmId).then(setS).catch((e) => {
      toast({ title: "Could not load the settings", description: e?.message, variant: "destructive" })
      onOpenChange(false)
    })
  }, [open, farmId, toast, onOpenChange])

  async function save() {
    if (!s) return
    setSaving(true)
    try {
      setS(await saveOrderDeliverySettings(farmId, s))
      toast({ title: "Settings saved" })
      onOpenChange(false)
    } catch (e: any) {
      toast({ title: "Could not save the settings", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Order &amp; delivery settings</DialogTitle>
          <DialogDescription>Apply to the whole company from the next order or run.</DialogDescription>
        </DialogHeader>
        {!s ? (
          <div className="py-6 text-sm text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        ) : (
          <div className="space-y-4">
            {TOGGLES.map(t => {
              const on = !!s[t.key]
              return (
                <label key={t.key} className="flex items-start gap-3 cursor-pointer">
                  <input type="checkbox" className="mt-1" checked={on} onChange={e => setS({ ...s, [t.key]: e.target.checked })} />
                  <span className="text-sm"><span className="font-medium text-slate-900">{t.label}</span><br />
                    <span className="text-xs text-slate-500">{on ? t.on : t.off}</span></span>
                </label>
              )
            })}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div className="space-y-1">
                <label className="text-xs text-slate-600">New delivery runs start as</label>
                <Select value={s.defaultDeliveryType} onValueChange={v => setS({ ...s, defaultDeliveryType: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{DELIVERY_TYPES.map(d => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-slate-600">New orders are fulfilled by</label>
                <Select value={s.defaultFulfillmentMethod} onValueChange={v => setS({ ...s, defaultFulfillmentMethod: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{FULFILMENT.map(d => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!s || saving} onClick={save}>{saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
