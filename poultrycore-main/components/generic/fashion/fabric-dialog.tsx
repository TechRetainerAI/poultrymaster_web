"use client"

// Add or change a fabric (migration 693): a Generic stock item counted in yards, with the
// other ways it is sold (Full piece = 12 yards, Half piece, Strip...) and a price for each.
// Buying more of it later is a normal purchase (Inventory -> Purchases).

import { useEffect, useState } from "react"
import { Loader2, Plus, Save, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { F, NativeSelect } from "@/components/generic/fashion/fashion-shell"
import { saveFabric, type Fabric } from "@/lib/api/generic-fashion"
import { FABRIC_KINDS, UNIT_PRESETS } from "@/lib/generic/fashion"
import { fmtMoney } from "@/lib/currency"

type UnitRow = { unit: string; yards: string; price: string }

export function FabricDialog({ open, fabric, onClose, onSaved }: {
  open: boolean
  /** null = a new fabric. */
  fabric: Fabric | null
  onClose: () => void
  onSaved: (productId: number) => void
}) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ name: "", kind: "Kente", colour: "", widthInches: "", notes: "", pricePerYard: "", costPerYard: "", openingYards: "", minYards: "" })
  const [units, setUnits] = useState<UnitRow[]>([])

  useEffect(() => {
    if (!open) return
    if (fabric) {
      setF({
        name: fabric.name, kind: fabric.kind, colour: fabric.colour ?? "", widthInches: fabric.widthInches?.toString() ?? "",
        notes: fabric.notes ?? "", pricePerYard: String(fabric.pricePerYard), costPerYard: String(fabric.costPerYard),
        openingYards: "", minYards: String(fabric.minYards ?? 0),
      })
      setUnits(fabric.units.map((u) => ({ unit: u.unit, yards: String(u.yards), price: String(u.price) })))
    } else {
      setF({ name: "", kind: "Kente", colour: "", widthInches: "", notes: "", pricePerYard: "", costPerYard: "", openingYards: "", minYards: "" })
      setUnits((UNIT_PRESETS["Kente"] ?? []).map((u) => ({ unit: u.unit, yards: String(u.yards), price: "" })))
    }
  }, [open, fabric])

  const pickKind = (k: string) => {
    setF((x) => ({ ...x, kind: k }))
    // Offer the usual units for that cloth while none were typed by hand.
    if (!fabric && units.every((u) => !u.price)) setUnits((UNIT_PRESETS[k] ?? []).map((u) => ({ unit: u.unit, yards: String(u.yards), price: "" })))
  }

  const perYard = Number(f.pricePerYard) || 0

  const save = async () => {
    if (!f.name.trim()) { toast({ title: "Give the fabric a name", variant: "destructive" }); return }
    if (!(perYard > 0)) { toast({ title: "Enter the selling price per yard", variant: "destructive" }); return }
    setBusy(true)
    try {
      const r = await saveFabric({
        productId: fabric?.productId ?? null, name: f.name.trim(), kind: f.kind, colour: f.colour || null,
        widthInches: f.widthInches === "" ? null : Number(f.widthInches), notes: f.notes || null,
        pricePerYard: perYard, costPerYard: Number(f.costPerYard) || 0,
        openingYards: fabric ? null : Number(f.openingYards) || 0, minYards: Number(f.minYards) || 0,
        units: units.filter((u) => u.unit.trim()).map((u) => ({ unit: u.unit.trim(), yards: Number(u.yards) || 0, price: u.price === "" ? null : Number(u.price) })),
      })
      toast({ title: fabric ? "Fabric saved" : "Fabric added" })
      onSaved(r.productId)
    } catch (e: any) {
      toast({ title: "Not saved", description: e?.message, variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{fabric ? `Change ${fabric.name}` : "Add a fabric"}</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Name" hint="What the staff call it, e.g. “Kente, gold and green”"><Input id="fd-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></F>
          <F label="Type of cloth"><NativeSelect value={f.kind} onChange={pickKind}>{FABRIC_KINDS.map((k) => <option key={k}>{k}</option>)}</NativeSelect></F>
          <F label="Colour / pattern"><Input value={f.colour} onChange={(e) => setF({ ...f, colour: e.target.value })} /></F>
          <F label="Width (inches)" hint="Optional"><Input type="number" min="0" value={f.widthInches} onChange={(e) => setF({ ...f, widthInches: e.target.value })} /></F>
          <F label="Selling price per yard"><Input id="fd-price" type="number" min="0" step="0.01" value={f.pricePerYard} onChange={(e) => setF({ ...f, pricePerYard: e.target.value })} /></F>
          <F label="What a yard costs you" hint="For profit; purchases update it"><Input type="number" min="0" step="0.01" value={f.costPerYard} onChange={(e) => setF({ ...f, costPerYard: e.target.value })} /></F>
          {!fabric && <F label="Yards on the shelf today" hint="Later stock comes in through Purchases"><Input id="fd-open" type="number" min="0" step="0.5" value={f.openingYards} onChange={(e) => setF({ ...f, openingYards: e.target.value })} /></F>}
          <F label="Warn me below (yards)"><Input type="number" min="0" step="0.5" value={f.minYards} onChange={(e) => setF({ ...f, minYards: e.target.value })} /></F>
          <F label="Notes" className="sm:col-span-2"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></F>
        </div>

        <div className="space-y-2 rounded-md border p-3">
          <div className="flex items-center gap-2">
            <p className="flex-1 text-sm font-medium text-slate-700">Also sold as</p>
            <Button size="sm" variant="outline" onClick={() => setUnits([...units, { unit: "", yards: "", price: "" }])}><Plus className="h-4 w-4" /> Add a unit</Button>
          </div>
          <p className="text-xs text-slate-500">Always sold by the yard (half yards too). Add the other ways you sell it. An empty price = yards × price per yard.</p>
          {units.length === 0 && <p className="text-xs text-slate-400">Only by the yard.</p>}
          {units.map((u, i) => (
            <div key={i} className="grid grid-cols-[1fr_90px_110px_auto] items-end gap-2">
              <F label={i === 0 ? "Unit" : ""}><Input value={u.unit} placeholder="Full piece" onChange={(e) => setUnits(units.map((x, j) => j === i ? { ...x, unit: e.target.value } : x))} /></F>
              <F label={i === 0 ? "Yards in one" : ""}><Input type="number" min="0" step="0.5" value={u.yards} onChange={(e) => setUnits(units.map((x, j) => j === i ? { ...x, yards: e.target.value } : x))} /></F>
              <F label={i === 0 ? "Price" : ""}><Input type="number" min="0" step="0.01" value={u.price}
                placeholder={perYard && Number(u.yards) ? fmtMoney(perYard * Number(u.yards)) : ""}
                onChange={(e) => setUnits(units.map((x, j) => j === i ? { ...x, price: e.target.value } : x))} /></F>
              <Button size="icon" variant="ghost" title="Remove" onClick={() => setUnits(units.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4 text-rose-600" /></Button>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button id="fd-save" onClick={save} disabled={busy} className="bg-violet-600 hover:bg-violet-700">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
