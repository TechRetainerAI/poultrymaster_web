"use client"

/**
 * 715: on a Draft driver return, say which items (or how much of which batch) came back off the
 * vehicle. Those go back into stock; the rest of what the vehicle carried is what was sold.
 * Leaving it empty keeps the automatic choice. The database checks everything again on approval.
 */
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { getOnVehicle, saveLineTracking, type OnVehicleRow, type TrackedLine } from "@/lib/api/generic-inventory-tracking"

const qty = (n: number) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 })

export function DriverReturnTrackingControl({ loadingId, lineId, line, productId, productName, cameBack, editable, onSaved }: {
  loadingId: number; lineId: number; line: TrackedLine | undefined; productId: number; productName: string
  /** how many the return says came back (direct + order returns) */
  cameBack: number; editable: boolean; onSaved?: () => void
}) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<OnVehicleRow[] | null>(null)
  const [units, setUnits] = useState<Set<number>>(new Set())
  const [batches, setBatches] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const method = line?.method
  const chosen = line?.tracking ?? []

  useEffect(() => {
    if (!open) return
    setRows(null)
    setUnits(new Set(chosen.filter((t) => t.unitId).map((t) => t.unitId!)))
    setBatches(Object.fromEntries(chosen.filter((t) => t.batchId).map((t) => [t.batchId!, String(t.quantity)])))
    getOnVehicle(loadingId, productId).then(setRows).catch(() => setRows([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loadingId, productId])

  if (!line || !method || method === "Quantity") return null
  const summary = chosen.length
    ? chosen.map((t) => t.identifier ?? `${t.label ?? "batch"} × ${qty(t.quantity)}`).join(", ")
    : null
  const picked = method === "Serial" ? units.size : Object.values(batches).reduce((s, v) => s + (Number(v) || 0), 0)

  const save = async (clear: boolean) => {
    setBusy(true)
    try {
      const tracking = clear ? [] : method === "Serial"
        ? [...units].map((unitId) => ({ unitId }))
        : Object.entries(batches).filter(([, v]) => Number(v) > 0).map(([b, v]) => ({ batchId: Number(b), quantity: Number(v) }))
      await saveLineTracking("driver-return", lineId, tracking)
      toast({ title: clear ? "Back to the automatic choice" : "Saved what came back" })
      setOpen(false); onSaved?.()
    } catch (e) {
      toast({ title: "Could not save", description: e instanceof Error ? e.message : String(e), variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <div className="mt-1 text-xs">
      {summary ? <span className="text-slate-600">Came back: {summary}</span>
               : editable && cameBack > 0 ? <span className="text-slate-500">Which came back is chosen automatically.</span> : null}
      {editable && cameBack > 0 && (
        <Button variant="link" size="sm" className="h-auto px-1 py-0 text-xs" onClick={() => setOpen(true)}>
          {summary ? "Change" : method === "Serial" ? "Choose the items" : "Choose the batches"}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>What came back: {productName}</DialogTitle>
            <DialogDescription>
              {qty(cameBack)} came back. Choose {method === "Serial" ? "which items" : "from which batches"}; they go back into stock,
              and the rest of what the vehicle carried is recorded as sold.
            </DialogDescription>
          </DialogHeader>
          {!rows ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
            : rows.length === 0 ? <p className="text-sm text-slate-500">Nothing of this item is on the vehicle.</p>
            : method === "Serial" ? (
              <div className="grid gap-1 sm:grid-cols-2">
                {rows.map((r) => (
                  <label key={r.unitId} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={units.has(r.unitId!)} onChange={(e) => setUnits((s) => {
                      const n = new Set(s); if (e.target.checked) n.add(r.unitId!); else n.delete(r.unitId!); return n
                    })} />{r.label}
                  </label>
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                {rows.map((r) => (
                  <label key={r.batchId} className="flex items-center gap-2 text-sm">
                    <Input type="number" min={0} max={r.quantity} step="any" className="w-24" placeholder="0" value={batches[r.batchId!] ?? ""}
                      onChange={(e) => setBatches((b) => ({ ...b, [r.batchId!]: e.target.value }))} />
                    <span>{r.label} <span className="text-slate-500">({qty(r.quantity)} on the vehicle)</span></span>
                  </label>
                ))}
              </div>
            )}
          <p className={`text-xs ${picked > cameBack ? "text-red-600" : "text-slate-500"}`}>{qty(picked)} of {qty(cameBack)} chosen.</p>
          <DialogFooter>
            {chosen.length > 0 && <Button variant="outline" disabled={busy} onClick={() => save(true)}>Choose automatically</Button>}
            <Button disabled={busy || picked <= 0 || picked > cameBack} onClick={() => save(false)}>
              {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
