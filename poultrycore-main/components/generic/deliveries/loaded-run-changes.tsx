"use client"

// 696: changing a run while the vehicle is out (before its return is recorded).
//  * AddOrderToRunDialog — add a customer order (stock from the warehouse or
//    from the direct-sale stock on the vehicle), or move one stop's stock to
//    another order ("reassign": the first order comes off, the second takes
//    what it needs from that stock).
//  * UnloadOrderDialog — take an order off: its stock goes back to the
//    warehouse, or stays on the vehicle for direct sales.
// Nothing here posts money; sales are made when the return is approved.

import { useEffect, useMemo, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useAuthStore } from "@/lib/store/auth-store"
import {
  getEligibleOrders, getCustomerOrderItems, addOrderToLoadedRun, reassignDeliveryAssignment, unloadDeliveryAssignment,
  type EligibleOrder, type CustomerOrderItem,
} from "@/lib/api/generic-customer-orders"
import { getVehicleLoadingItems, type VehicleLoading, type VehicleLoadingItem } from "@/lib/api/generic-vehicle-loadings"

export type AddOrderMode =
  | { kind: "add" }
  | { kind: "reassign"; fromAssignmentId: number; fromOrderId: number; fromName: string; fromItemIds: number[] }

export function AddOrderToRunDialog({ loading, mode, open, onOpenChange, onDone }: {
  loading: VehicleLoading
  mode: AddOrderMode
  open: boolean
  onOpenChange: (o: boolean) => void
  onDone: () => void
}) {
  const { toast } = useToast()
  const farmId = useAuthStore(s => s.activeFarmId) ?? ""
  const [orders, setOrders] = useState<EligibleOrder[]>([])
  const [orderId, setOrderId] = useState<number | null>(null)
  const [lines, setLines] = useState<Array<CustomerOrderItem & { qty: number }>>([])
  const [vehicle, setVehicle] = useState<VehicleLoadingItem[]>([])
  const [source, setSource] = useState<"Warehouse" | "Vehicle">(mode.kind === "reassign" ? "Vehicle" : "Warehouse")
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !farmId) return
    setOrderId(null); setLines([]); setSource(mode.kind === "reassign" ? "Vehicle" : "Warehouse")
    setBusy(true)
    Promise.all([
      getEligibleOrders(farmId).catch(() => [] as EligibleOrder[]),
      getVehicleLoadingItems(farmId, loading.genericVehicleLoadingId).catch(() => [] as VehicleLoadingItem[]),
    ]).then(([o, v]) => {
      setOrders(o.filter(x => mode.kind !== "reassign" || x.genericCustomerOrderId !== mode.fromOrderId))
      setVehicle(v)
    }).finally(() => setBusy(false))
  }, [open, farmId, loading.genericVehicleLoadingId, mode])

  useEffect(() => {
    if (!orderId || !farmId) { setLines([]); return }
    let cancelled = false
    getCustomerOrderItems(farmId, orderId).then(items => {
      if (cancelled) return
      setLines(items.filter(i => (i.itemType ?? "Product") === "Product" && (i.unassignedQuantity ?? 0) > 0)
        .map(i => ({ ...i, qty: i.unassignedQuantity ?? 0 })))
    }).catch(() => setLines([]))
    return () => { cancelled = true }
  }, [orderId, farmId])

  // Direct-sale stock on the vehicle per product + project (for "from the vehicle").
  // In reassign mode the first stop's order stock joins it once that order comes off.
  const directStock = useMemo(() => {
    const m = new Map<string, number>()
    const freedIds = new Set(mode.kind === "reassign" ? mode.fromItemIds : [])
    for (const v of vehicle) {
      const freed = v.loadPurpose === "Order" && v.genericDeliveryAssignmentItemId != null && freedIds.has(v.genericDeliveryAssignmentItemId)
      if (v.loadPurpose !== "Order" || freed) {
        const k = `${v.genericProductId}:${v.genericProjectId ?? ""}`
        m.set(k, (m.get(k) ?? 0) + v.quantityLoaded)
      }
    }
    return m
  }, [vehicle, mode])

  const needs = useMemo(() => {
    const m = new Map<string, { name: string; qty: number }>()
    for (const l of lines) {
      if (!l.genericProductId || l.qty <= 0) continue
      const k = `${l.genericProductId}:${l.genericProjectId ?? ""}`
      const e = m.get(k) ?? { name: l.productName ?? "Item", qty: 0 }
      e.qty += l.qty * (l.unitFactor || 1)
      m.set(k, e)
    }
    return m
  }, [lines])

  const shortOnVehicle = source === "Vehicle"
    ? Array.from(needs.entries()).filter(([k, n]) => (directStock.get(k) ?? 0) < n.qty - 0.0005).map(([, n]) => n.name)
    : []
  const tooMuch = lines.find(l => l.qty < 0 || l.qty > (l.unassignedQuantity ?? 0) + 0.0005)
  const nothing = lines.every(l => l.qty <= 0)

  async function save() {
    if (!orderId) return
    setSaving(true)
    try {
      const items = lines.filter(l => l.qty > 0).map(l => ({ genericCustomerOrderItemId: l.genericCustomerOrderItemId, quantity: l.qty }))
      if (mode.kind === "reassign") {
        await reassignDeliveryAssignment(farmId, mode.fromAssignmentId, orderId, items)
        toast({ title: "Stock moved", description: `${mode.fromName} is off the run; the order now takes that stock.` })
      } else {
        await addOrderToLoadedRun(farmId, loading.genericVehicleLoadingId, orderId, source, items)
        toast({ title: "Order added to the run", description: source === "Warehouse" ? "Its stock has left the warehouse." : "It takes stock already on the vehicle." })
      }
      onOpenChange(false)
      onDone()
    } catch (e: any) {
      toast({ title: "Could not change the run", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{mode.kind === "reassign" ? `Move ${mode.fromName}'s stock to another order` : "Add a customer order to this run"}</DialogTitle>
          <DialogDescription>
            {mode.kind === "reassign"
              ? "The first order comes off the run (it can go on another run later). The order you pick takes what it needs from that stock; anything left stays on the vehicle for direct sales."
              : "The vehicle is already out. Nothing is sold until the driver's return is approved."}
          </DialogDescription>
        </DialogHeader>
        {busy ? (
          <div className="py-6 text-sm text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading orders…</div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs text-slate-600">Order</label>
              <Select value={orderId ? String(orderId) : ""} onValueChange={v => setOrderId(Number(v))}>
                <SelectTrigger><SelectValue placeholder={orders.length ? "Pick an order" : "No confirmed orders are waiting"} /></SelectTrigger>
                <SelectContent>
                  {orders.map(o => (
                    <SelectItem key={o.genericCustomerOrderId} value={String(o.genericCustomerOrderId)}>
                      {o.customerName ?? "—"} · {o.orderReference ?? `#${o.genericCustomerOrderId}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {lines.length > 0 && (
              <div className="rounded-lg border border-slate-200 divide-y">
                {lines.map((l, i) => (
                  <div key={l.genericCustomerOrderItemId} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <div className="flex-1 min-w-0">
                      <div className="truncate font-medium">{l.productName ?? "Item"}</div>
                      <div className="text-xs text-slate-500">{l.unassignedQuantity} not on a run{l.projectName ? ` · ${l.projectName}` : ""}</div>
                    </div>
                    <NumberInput className="w-24 h-8 text-right" min={0} max={l.unassignedQuantity ?? 0} value={l.qty}
                      onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, qty: Number(e.target.value) || 0 } : x))} />
                  </div>
                ))}
              </div>
            )}
            {orderId && lines.length === 0 && <div className="text-sm text-slate-500">Everything on this order is already on a run.</div>}

            {mode.kind === "add" && (
              <div className="space-y-2 text-sm">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="radio" className="mt-1" checked={source === "Warehouse"} onChange={() => setSource("Warehouse")} />
                  <span><strong>Take it from the warehouse</strong><br /><span className="text-xs text-slate-500">The stock leaves the warehouse now, as if it had been loaded with the run.</span></span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="radio" className="mt-1" checked={source === "Vehicle"} onChange={() => setSource("Vehicle")} />
                  <span><strong>Use stock already on the vehicle</strong><br /><span className="text-xs text-slate-500">Comes out of the extra stock loaded for direct sales (same product and project).</span></span>
                </label>
              </div>
            )}
            {shortOnVehicle.length > 0 && (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                Not enough direct-sale stock on the vehicle for: {shortOnVehicle.join(", ")}.
              </div>
            )}
            {tooMuch && <div className="text-xs text-rose-700">{tooMuch.productName}: more than is left to send.</div>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={saving || busy || !orderId || nothing || !!tooMuch || shortOnVehicle.length > 0} onClick={save}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{mode.kind === "reassign" ? "Move the stock" : "Add to run"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function UnloadOrderDialog({ assignmentId, customerName, open, onOpenChange, onDone }: {
  assignmentId: number | null
  customerName: string
  open: boolean
  onOpenChange: (o: boolean) => void
  onDone: () => void
}) {
  const { toast } = useToast()
  const farmId = useAuthStore(s => s.activeFarmId) ?? ""
  const [mode, setMode] = useState<"Return" | "KeepForDirect">("Return")
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) setMode("Return") }, [open])

  async function save() {
    if (!assignmentId) return
    setSaving(true)
    try {
      await unloadDeliveryAssignment(farmId, assignmentId, mode)
      toast({ title: "Order taken off the run", description: mode === "Return" ? "Its stock is back in the warehouse." : "Its stock stays on the vehicle for direct sales." })
      onOpenChange(false)
      onDone()
    } catch (e: any) {
      toast({ title: "Could not take the order off", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Take {customerName}&apos;s order off this run</DialogTitle>
          <DialogDescription>The order stays open, so it can go on another run later.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="radio" className="mt-1" checked={mode === "Return"} onChange={() => setMode("Return")} />
            <span><strong>Return the stock to the warehouse</strong><br /><span className="text-xs text-slate-500">It goes back at the cost it left at.</span></span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="radio" className="mt-1" checked={mode === "KeepForDirect"} onChange={() => setMode("KeepForDirect")} />
            <span><strong>Keep it on the vehicle for direct sales</strong><br /><span className="text-xs text-slate-500">The driver can sell it to walk-in customers; it is counted on the return.</span></span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={saving} onClick={save}>{saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Take off</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
