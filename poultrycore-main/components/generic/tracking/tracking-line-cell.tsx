"use client"

// 704: under a stock-in line of a Batch / Serial item: how much is entered, and
// the button that opens the batch or item dialog. Quantity items show nothing.

import { useState } from "react"
import { Layers, Hash, CheckCircle2, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { trackingProgress, type BatchEntry, type TrackingEntry, type UnitEntry } from "@/lib/generic/tracking"
import type { TrackingMethod, TrackingSettings } from "@/lib/api/generic-inventory-tracking"
import { BatchAllocationDialog } from "./batch-allocation-dialog"
import { SerialUnitsDialog } from "./serial-units-dialog"

const fmtQty = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(n)

export function TrackingLineCell({
  method, productId, productName, unit, required, unitCost, value, onChange, settings, today, showCost = true,
}: {
  method: TrackingMethod | undefined
  productId: number | undefined
  productName: string
  /** the item's stock unit */
  unit: string
  /** quantity in the stock unit (quantity x unit factor) */
  required: number
  /** cost per stock unit, the default cost of each serial item */
  unitCost: number
  value: TrackingEntry[] | null | undefined
  /** unitCost is set when serial items carry their own costs (their average) */
  onChange: (rows: TrackingEntry[], unitCost?: number) => void
  settings?: Partial<TrackingSettings> | null
  today: string
  showCost?: boolean
}) {
  const [open, setOpen] = useState(false)
  if (!productId || !method || method === "Quantity") return null
  const p = trackingProgress(method, value, required)
  const serial = method === "Serial"
  const wholeOk = !serial || Number.isInteger(required)
  const Icon = serial ? Hash : Layers
  return (
    <div className="mt-1">
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} disabled={!wholeOk || required <= 0}
        className={cn("h-7 gap-1.5 px-2 text-xs", p.done ? "border-emerald-300 text-emerald-800" : "border-amber-300 text-amber-800")}>
        <Icon className="h-3.5 w-3.5" />
        {serial ? `${settings?.identifierLabel || "Serial numbers"}: ${p.entered} of ${fmtQty(required)}`
                : `Batches: ${fmtQty(p.entered)} of ${fmtQty(required)} ${unit}`}
        {p.done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
      </Button>
      {!wholeOk && <p className="mt-0.5 text-[11px] text-rose-700">Items tracked one by one need a whole quantity.</p>}
      {serial ? (
        <SerialUnitsDialog open={open} onOpenChange={setOpen} productId={productId} productName={productName}
          required={required} unitCost={unitCost} value={(value ?? []) as UnitEntry[]} settings={settings} showCost={showCost}
          onSave={(rows) => {
            const costs = rows.map((r) => r.cost)
            const own = rows.length > 0 && rows.length === required && costs.every((c) => c != null && c >= 0)
            onChange(rows, own ? (costs as number[]).reduce((s, c) => s + c, 0) / rows.length : undefined)
          }} />
      ) : (
        <BatchAllocationDialog open={open} onOpenChange={setOpen} productId={productId} productName={productName} unit={unit}
          required={required} value={(value ?? []) as BatchEntry[]} settings={settings} today={today}
          onSave={(rows) => onChange(rows)} />
      )}
    </div>
  )
}
