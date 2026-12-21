"use client"

/**
 * 707: choose the batches / individual items for an order, vehicle-loading or
 * internal-use line. Order lines reserve the chosen items / batch quantities for that order.
 * Saves straight away; the database checks availability.
 */
import { useEffect, useState } from "react"
import { useToast } from "@/hooks/use-toast"
import {
  getLineTracking, getProductTracking, saveLineTracking,
  type ProductTracking, type TrackedLine, type TrackingLineKind, type TrackingMethod,
} from "@/lib/api/generic-inventory-tracking"
import { SaleTrackingPicker, type SalePick } from "./sale-tracking-picker"

/** loads every tracked line of one order / loading / internal-use record */
export function useLineTracking(kind: TrackingLineKind, parentId: number | null | undefined) {
  const [lines, setLines] = useState<Record<number, TrackedLine>>({})
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!parentId) return
    let live = true
    getLineTracking(kind, parentId)
      .then((r) => { if (live) setLines(Object.fromEntries(r.map((l) => [l.lineId, l]))) })
      .catch(() => { if (live) setLines({}) })
    return () => { live = false }
  }, [kind, parentId, tick])
  return { lines, reload: () => setTick((t) => t + 1) }
}

export function LineTrackingControl({
  kind, lineId, line, productId, productName, unit, required, readOnly, onSaved,
}: {
  kind: TrackingLineKind
  lineId: number
  line: TrackedLine | undefined
  productId: number
  productName: string
  unit: string
  required: number
  readOnly?: boolean
  onSaved?: () => void
}) {
  const { toast } = useToast()
  const [settings, setSettings] = useState<ProductTracking | null>(null)
  const method: TrackingMethod = line?.method ?? "Quantity"
  useEffect(() => {
    if (method === "Quantity") return
    getProductTracking(productId).then(setSettings).catch(() => {})
  }, [method, productId])
  if (!line || method === "Quantity") return null
  // 715: order lines reserve the chosen items or the chosen batch quantities for that order

  const value = line.tracking as SalePick[]
  if (readOnly) {
    if (value.length === 0) return null
    return (
      <div className="mt-1 text-xs text-slate-500">
        {line.tracking.map((t) => t.identifier ?? `${t.label ?? "batch"} × ${t.quantity}`).join(", ")}
      </div>
    )
  }
  return (
    <div className="mt-1">
      <SaleTrackingPicker method={method} productId={productId} productName={productName} unit={unit}
        required={required} value={value} settings={settings}
        onChange={async (rows) => {
          try {
            await saveLineTracking(kind, lineId, rows)
            toast({ title: kind === "order" ? (method === "Batch" ? "Batch quantities reserved for this order" : "Items reserved for this order") : "Batches / items saved" })
            onSaved?.()
          } catch (e) {
            toast({ title: "Could not save", description: e instanceof Error ? e.message : String(e), variant: "destructive" })
          }
        }} />
    </div>
  )
}
