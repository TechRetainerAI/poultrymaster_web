"use client"

// 704: which batches a stock-in line (purchase, opening stock, found stock) goes into.
// A line may be split over several batches; a batch may be an existing one (a
// second delivery of the same lot) or a new one. The database creates the
// batches and spreads the line's cost when the document is approved.

import { useEffect, useMemo, useState } from "react"
import { Plus, Trash2, Loader2, AlertTriangle, CheckCircle2, Layers } from "lucide-react"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { batchTotal, type BatchEntry } from "@/lib/generic/tracking"
import { getProductBatches, type InventoryBatch, type TrackingSettings } from "@/lib/api/generic-inventory-tracking"

const fmtQty = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(n)
const NEW = "__new__"

export function BatchAllocationDialog({
  open, onOpenChange, productId, productName, unit, required, value, onSave, settings, today,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  productId: number
  productName: string
  unit: string
  /** quantity the line brings in, in the item's stock unit */
  required: number
  value: BatchEntry[]
  onSave: (rows: BatchEntry[]) => void
  settings?: Partial<TrackingSettings> | null
  /** the company's business date (yyyy-mm-dd), for the expired check */
  today: string
}) {
  const [rows, setRows] = useState<BatchEntry[]>([])
  const [batches, setBatches] = useState<InventoryBatch[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setRows(value.length ? value.map((r) => ({ ...r })) : [{ quantity: required }])
    setBatches(null); setLoadError(null)
    getProductBatches(productId, true)
      .then((bs) => setBatches(bs.filter((b) => !b.isPreTracking)))
      .catch((e) => { setBatches([]); setLoadError(e?.message ?? String(e)) })
  }, [open, productId]) // eslint-disable-line react-hooks/exhaustive-deps

  const total = batchTotal(rows)
  const diff = required - total
  const patch = (i: number, p: Partial<BatchEntry>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)))

  const problems = useMemo(() => rows.map((r) => {
    const out: string[] = []
    if (!(Number(r.quantity) > 0)) out.push("Enter a quantity.")
    if (!r.batchId) {
      if (settings?.requireLotNumber && !r.lotNumber?.trim()) out.push("Batch no. is required.")
      if (settings?.requireExpiry && !r.expiryDate) out.push("Expiry date is required.")
      if (settings?.requireMfgDate && !r.mfgDate) out.push("Manufacturing date is required.")
      if (r.expiryDate && r.expiryDate < today) out.push("This expiry date has passed.")
      if (r.mfgDate && r.expiryDate && r.expiryDate < r.mfgDate) out.push("Expires before it was made.")
    }
    return out
  }), [rows, settings, today])
  const dupLots = useMemo(() => {
    const keys = rows.map((r) => (r.batchId ? `#${r.batchId}` : r.lotNumber?.trim() ? `L:${r.lotNumber.trim().toLowerCase()}` : null))
    return new Set(keys.filter((k, i) => k && keys.indexOf(k) !== i))
  }, [rows])

  const pick = (i: number, v: string) => {
    if (v === NEW) return patch(i, { batchId: null })
    const b = batches?.find((x) => String(x.batchId) === v)
    if (b) patch(i, { batchId: b.batchId, lotNumber: b.lotNumber, manufacturer: b.manufacturer, mfgDate: b.mfgDate, expiryDate: b.expiryDate })
  }

  const done = Math.abs(diff) < 0.0005
  const pct = required > 0 ? Math.min(100, (total / required) * 100) : 0
  const label = (b: InventoryBatch) => b.lotNumber ?? b.internalRef
  const fmtDate = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-5 w-5 text-orange-600" />Batches for {productName}</DialogTitle>
          <DialogDescription>
            Put the {fmtQty(required)} {unit} received into the batches they belong to. Choosing a batch already on record adds to it.
          </DialogDescription>
        </DialogHeader>

        {/* how much is placed */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-sm">
            <span className={cn("flex items-center gap-1.5 font-medium", done ? "text-emerald-700" : "text-amber-700")}>
              {done ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              {fmtQty(total)} of {fmtQty(required)} {unit} placed
            </span>
            <span className="text-xs text-slate-500">
              {diff > 0.0005 && <>{fmtQty(diff)} still to place</>}
              {diff < -0.0005 && <span className="text-rose-600">{fmtQty(-diff)} too many</span>}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div className={cn("h-full rounded-full transition-all", diff < -0.0005 ? "bg-rose-500" : done ? "bg-emerald-500" : "bg-amber-500")}
              style={{ width: `${pct}%` }} />
          </div>
        </div>

        {loadError && <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">Existing batches could not be loaded: {loadError}. You can still enter new batches.</p>}

        <div className="max-h-[50vh] space-y-3 overflow-y-auto pr-1">
          {rows.map((r, i) => {
            const existing = r.batchId != null
            const dup = dupLots.has(existing ? `#${r.batchId}` : `L:${(r.lotNumber ?? "").trim().toLowerCase()}`)
            const errs = [...problems[i], ...(dup ? ["The same batch is listed twice. Put its quantity on one row."] : [])]
            const chosen = existing ? batches?.find((b) => b.batchId === r.batchId) : undefined
            return (
              <div key={i} className={cn("rounded-lg border bg-white p-3 shadow-sm", errs.length ? "border-rose-300 bg-rose-50/40" : "border-slate-200")}>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Batch {i + 1}</span>
                  <div className="flex items-center gap-1">
                    {diff > 0.0005 && (
                      <Button type="button" variant="ghost" size="sm" className="h-7 text-xs"
                        onClick={() => patch(i, { quantity: (Number(r.quantity) || 0) + diff })}>
                        Put the rest here
                      </Button>
                    )}
                    {rows.length > 1 && (
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Remove batch"
                        onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                        <Trash2 className="h-4 w-4 text-rose-600" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.4fr_1fr_0.8fr]">
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-600">Batch</Label>
                    <Select value={existing ? String(r.batchId) : NEW} onValueChange={(v) => pick(i, v)}>
                      <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NEW}>+ New batch</SelectItem>
                        {batches === null && <SelectItem value="__loading" disabled>Loading…</SelectItem>}
                        {(batches ?? []).filter((b) => !b.expired).map((b) => (
                          <SelectItem key={b.batchId} value={String(b.batchId)}>
                            {label(b)}{b.expiryDate ? ` · exp ${fmtDate(b.expiryDate)}` : ""} · {fmtQty(b.qtyOnHand)} on hand
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-600">
                      Batch / lot no.{!existing && settings?.requireLotNumber && <span className="text-rose-600"> *</span>}
                    </Label>
                    <Input className="h-9" disabled={existing} value={r.lotNumber ?? ""} maxLength={80}
                      placeholder={settings?.requireLotNumber ? "e.g. B001" : "Optional"} onChange={(e) => patch(i, { lotNumber: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-600">Quantity ({unit})</Label>
                    <NumberInput className="h-9 text-right font-medium" min="0" step="0.001" value={r.quantity}
                      onChange={(e) => patch(i, { quantity: Number(e.target.value) || 0 })} />
                  </div>
                </div>

                {existing ? (
                  <p className="mt-2 text-xs text-slate-600">
                    Adding to batch <strong>{chosen ? label(chosen) : r.lotNumber}</strong>
                    {r.manufacturer ? ` · ${r.manufacturer}` : ""}
                    {r.mfgDate ? ` · made ${fmtDate(r.mfgDate)}` : ""}
                    {r.expiryDate ? ` · expires ${fmtDate(r.expiryDate)}` : ""}
                    {chosen ? ` · ${fmtQty(chosen.qtyOnHand)} on hand now` : ""}
                  </p>
                ) : (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label className="text-xs text-slate-600">Manufacturer</Label>
                      <Input className="h-9" value={r.manufacturer ?? ""} maxLength={120} placeholder="Optional"
                        onChange={(e) => patch(i, { manufacturer: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-slate-600">Made{settings?.requireMfgDate && <span className="text-rose-600"> *</span>}</Label>
                      <Input type="date" className="h-9" value={r.mfgDate?.slice(0, 10) ?? ""}
                        onChange={(e) => patch(i, { mfgDate: e.target.value || null })} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-slate-600">Expires{settings?.requireExpiry && <span className="text-rose-600"> *</span>}</Label>
                      <Input type="date" className="h-9" value={r.expiryDate?.slice(0, 10) ?? ""}
                        onChange={(e) => patch(i, { expiryDate: e.target.value || null })} />
                    </div>
                  </div>
                )}

                {errs.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs text-rose-700">
                    {errs.map((m) => <li key={m} className="flex items-center gap-1"><AlertTriangle className="h-3 w-3" />{m}</li>)}
                  </ul>
                )}
              </div>
            )
          })}
        </div>

        <Button type="button" variant="outline" size="sm" className="w-full border-dashed"
          onClick={() => setRows((rs) => [...rs, { quantity: Math.max(0, required - batchTotal(rs)) }])}>
          <Plus className="mr-1 h-4 w-4" /> Add another batch
        </Button>

        <DialogFooter className="items-center">
          <p className="mr-auto text-xs text-slate-500">A draft may be saved unfinished. Approval needs every {unit} in a batch.</p>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => { onSave(rows.filter((r) => Number(r.quantity) > 0)); onOpenChange(false) }}
            disabled={batches === null && !loadError}>
            {batches === null && !loadError && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            Keep these batches
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
