"use client"

// Phase B: "Print delivery documents" for one run. Tick the documents, put the
// stops in the order the driver will visit them (manifest + delivery notes), and
// everything prints as one job. Read-only: nothing is saved.

import { useEffect, useMemo, useState } from "react"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { ArrowDown, ArrowUp, Loader2, Printer } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useAuthStore } from "@/lib/store/auth-store"
import { useFmt } from "@/lib/currency"
import { getProfile } from "@/lib/api/generic"
import { getDeliveryAssignments, getDeliveryAssignmentItems, saveStopSequence } from "@/lib/api/generic-customer-orders"
import {
  getVehicleLoadingItems, getDriverReturns, getDriverReturnItems, getDriverReturnCustomerSales, getDriverReturnExpenses,
  type VehicleLoading, type VehicleLoadingItem, type DriverReturn, type DriverReturnItem,
  type DriverReturnCustomerSale, type DeliveryExpense,
} from "@/lib/api/generic-vehicle-loadings"
import {
  printDocuments, loadingSheetDoc, manifestDoc, deliveryNoteDoc, directStockSheetDoc, driverReturnSummaryDoc,
  type DocCompany, type RunStop,
} from "@/lib/generic/delivery-documents"

type DocKey = "loading" | "manifest" | "notes" | "direct" | "return"

type Data = {
  company: DocCompany
  items: VehicleLoadingItem[]
  stops: RunStop[]
  ret: { r: DriverReturn; items: DriverReturnItem[]; sales: DriverReturnCustomerSale[]; expenses: DeliveryExpense[] } | null
}

export function PrintRunDocumentsDialog({ loading, open, onOpenChange, onSaved }: {
  loading: VehicleLoading | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 696: called after the stop order is saved on the run */
  onSaved?: () => void
}) {
  const { toast } = useToast()
  const farmId = useAuthStore(s => s.activeFarmId) ?? ""
  const farmName = useAuthStore(s => s.activeFarmName)
  const money = useFmt()
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<Record<DocKey, boolean>>({ loading: true, manifest: true, notes: true, direct: true, return: true })
  const [order, setOrder] = useState<number[]>([])
  const [savedOrder, setSavedOrder] = useState<number[]>([])
  const [savingSeq, setSavingSeq] = useState(false)

  useEffect(() => {
    if (!open || !loading || !farmId) return
    let cancelled = false
    setBusy(true); setData(null)
    ;(async () => {
      try {
        const id = loading.genericVehicleLoadingId
        const [profile, items, assignments, returns] = await Promise.all([
          getProfile().catch(() => null),
          getVehicleLoadingItems(farmId, id).catch(() => [] as VehicleLoadingItem[]),
          getDeliveryAssignments(farmId, id).catch(() => []),
          getDriverReturns(farmId).catch(() => [] as DriverReturn[]),
        ])
        const live = assignments.filter(a => a.assignmentStatus !== "Cancelled")
        const stops: RunStop[] = await Promise.all(live.map(async a => ({
          assignment: a, items: await getDeliveryAssignmentItems(farmId, a.genericDeliveryAssignmentId).catch(() => []),
        })))
        const r = returns.filter(x => x.genericVehicleLoadingId === id && x.status !== "Cancelled")
          .sort((a, b) => b.genericDriverReturnId - a.genericDriverReturnId)[0]
        let ret: Data["ret"] = null
        if (r) {
          const [ri, cs, ex] = await Promise.all([
            getDriverReturnItems(farmId, r.genericDriverReturnId).catch(() => []),
            getDriverReturnCustomerSales(farmId, r.genericDriverReturnId).catch(() => []),
            getDriverReturnExpenses(farmId, r.genericDriverReturnId).catch(() => []),
          ])
          ret = { r, items: ri, sales: cs, expenses: ex }
        }
        if (cancelled) return
        setData({
          company: { name: farmName || "Company", address: profile?.mainLocation, phone: profile?.phoneNumber, email: null },
          items, stops, ret,
        })
        setOrder(stops.map(s => s.assignment.genericDeliveryAssignmentId))
        setSavedOrder(stops.map(s => s.assignment.genericDeliveryAssignmentId))
        const hasDirect = items.some(i => i.loadPurpose !== "Order")
        setPicked({ loading: true, manifest: stops.length > 0, notes: stops.length > 0, direct: hasDirect, return: !!ret })
      } catch (e: any) {
        if (!cancelled) toast({ title: "Could not load the run", description: e?.message, variant: "destructive" })
      } finally {
        if (!cancelled) setBusy(false)
      }
    })()
    return () => { cancelled = true }
  }, [open, loading, farmId, farmName, toast])

  const orderedStops = useMemo(() => {
    if (!data) return []
    const byId = new Map(data.stops.map(s => [s.assignment.genericDeliveryAssignmentId, s]))
    return order.map(id => byId.get(id)).filter((s): s is RunStop => !!s)
  }, [data, order])

  function move(idx: number, dir: -1 | 1) {
    setOrder(o => {
      const j = idx + dir
      if (j < 0 || j >= o.length) return o
      const next = [...o]; [next[idx], next[j]] = [next[j], next[idx]]
      return next
    })
  }

  const hasDirect = !!data?.items.some(i => i.loadPurpose !== "Order")
  const options: Array<{ key: DocKey; label: string; hint: string; disabled?: boolean }> = [
    { key: "loading", label: "Consolidated loading sheet", hint: "Everything to put on the vehicle, orders and direct stock." },
    { key: "manifest", label: "Delivery manifest", hint: "The stops in order, with what to collect at each.", disabled: !data?.stops.length },
    { key: "notes", label: `Delivery notes (${data?.stops.length ?? 0})`, hint: "One per customer stop, for the customer to sign.", disabled: !data?.stops.length },
    { key: "direct", label: "Direct sales stock sheet", hint: "Extra stock for walk-in sales, with columns to fill in.", disabled: !hasDirect },
    { key: "return", label: "Driver return summary", hint: data?.ret ? "Stock, money and expenses that came back." : "Available once the return is recorded.", disabled: !data?.ret },
  ]

  const canSaveOrder = !!loading && (loading.status === "Draft" || loading.status === "Loaded")
  const orderChanged = order.join(",") !== savedOrder.join(",")

  async function saveOrder() {
    if (!loading) return
    setSavingSeq(true)
    try {
      await saveStopSequence(farmId, loading.genericVehicleLoadingId, order)
      setSavedOrder(order)
      toast({ title: "Stop order saved", description: "The run and its documents now use this order." })
      onSaved?.()
    } catch (e: any) {
      toast({ title: "Could not save the stop order", description: e?.message, variant: "destructive" })
    } finally { setSavingSeq(false) }
  }

  function print() {
    if (!data || !loading) return
    const pages: string[] = []
    if (picked.loading) pages.push(loadingSheetDoc(data.company, loading, data.items, money))
    if (picked.manifest && orderedStops.length) pages.push(manifestDoc(data.company, loading, orderedStops, money))
    if (picked.notes) orderedStops.forEach((s, i) => pages.push(deliveryNoteDoc(data.company, loading, s, money, i + 1)))
    if (picked.direct && hasDirect) pages.push(directStockSheetDoc(data.company, loading, data.items, money))
    if (picked.return && data.ret) pages.push(driverReturnSummaryDoc(data.company, loading, data.ret.r, data.ret.items,
      data.ret.sales, data.ret.expenses, orderedStops, money))
    if (pages.length === 0) return toast({ title: "Tick at least one document", variant: "destructive" })
    if (!printDocuments(`Delivery run #${loading.genericVehicleLoadingId}`, pages))
      toast({ title: "The print window was blocked", description: "Allow pop-ups for this site and try again.", variant: "destructive" })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Print delivery documents{loading ? ` · run #${loading.genericVehicleLoadingId}` : ""}</DialogTitle></DialogHeader>
        {busy || !data ? (
          <div className="py-6 text-sm text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading the run…</div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              {options.map(o => (
                <label key={o.key} className={`flex items-start gap-2 text-sm ${o.disabled ? "opacity-50" : "cursor-pointer"}`}>
                  <input type="checkbox" className="mt-1" disabled={o.disabled} checked={!o.disabled && picked[o.key]}
                    onChange={e => setPicked(p => ({ ...p, [o.key]: e.target.checked }))} />
                  <span><span className="font-medium text-slate-900">{o.label}</span><br /><span className="text-xs text-slate-500">{o.hint}</span></span>
                </label>
              ))}
            </div>
            {orderedStops.length > 1 && (picked.manifest || picked.notes) && (
              <div className="rounded-lg border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="text-xs font-medium text-slate-600">Stop order</div>
                  {canSaveOrder && orderChanged && (
                    <Button size="sm" variant="outline" className="h-7" disabled={savingSeq} onClick={saveOrder}>
                      {savingSeq && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}Save this order on the run
                    </Button>
                  )}
                </div>
                <ol className="space-y-1">
                  {orderedStops.map((s, i) => (
                    <li key={s.assignment.genericDeliveryAssignmentId} className="flex items-center gap-2 text-sm">
                      <span className="w-5 text-right tabular-nums text-slate-500">{i + 1}.</span>
                      <span className="flex-1 truncate">{s.assignment.customerName ?? "—"}{s.assignment.deliveryAddress ? <span className="text-xs text-slate-500"> · {s.assignment.deliveryAddress}</span> : null}</span>
                      <Button size="icon" variant="ghost" className="h-7 w-7" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="h-3.5 w-3.5" /></Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" disabled={i === orderedStops.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="h-3.5 w-3.5" /></Button>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={print} disabled={busy || !data}><Printer className="h-4 w-4 mr-1" /> Print</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
