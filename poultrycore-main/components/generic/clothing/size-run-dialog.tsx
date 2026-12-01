"use client"

// Clothing: buy a style by size (migration 528), used on New purchase.
// Wholesalers sell a style as a size run ("1 carton = 2 pairs of each size 40-45") or a pack of
// loose pieces. Pick the style, type how many of each size x colour arrived and the cost of one,
// and the dialog adds one normal purchase line per variant. Nothing else about the purchase changes.

import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Shirt, Wand2 } from "lucide-react"
import { getClothingStyles, type ClothingStyle } from "@/lib/api/generic-clothing"

export type SizeRunLine = { genericProductId: number; description: string; quantity: number; unitCost: number }

export function SizeRunDialog({ open, onOpenChange, onAdd }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onAdd: (lines: SizeRunLine[]) => void
}) {
  const [styles, setStyles] = useState<ClothingStyle[]>([])
  const [styleId, setStyleId] = useState("")
  const [qty, setQty] = useState<Record<number, string>>({})
  const [cost, setCost] = useState<Record<number, string>>({})
  const [each, setEach] = useState({ qty: "", cost: "" })

  useEffect(() => {
    if (!open) return
    setStyleId(""); setQty({}); setCost({}); setEach({ qty: "", cost: "" })
    getClothingStyles().then(setStyles).catch(() => setStyles([]))
  }, [open])

  const style = styles.find((s) => String(s.genericClothingStyleId) === styleId)
  const variants = useMemo(() => (style?.variants ?? []).filter((v) => v.genericProductId && v.isActive !== false), [style])

  const pick = (id: string) => {
    setStyleId(id)
    const st = styles.find((s) => String(s.genericClothingStyleId) === id)
    const c: Record<number, string> = {}
    for (const v of st?.variants ?? []) if (v.genericProductId) c[v.genericProductId] = v.costPrice ? String(v.costPrice) : ""
    setCost(c); setQty({})
  }
  const fillAll = () => {
    for (const v of variants) {
      const id = v.genericProductId!
      if (each.qty !== "") setQty((q) => ({ ...q, [id]: each.qty }))
      if (each.cost !== "") setCost((c) => ({ ...c, [id]: each.cost }))
    }
  }

  const lines: SizeRunLine[] = variants
    .filter((v) => Number(qty[v.genericProductId!]) > 0)
    .map((v) => ({
      genericProductId: v.genericProductId!, description: v.productName ?? style!.styleName,
      quantity: Number(qty[v.genericProductId!]), unitCost: Number(cost[v.genericProductId!]) || 0,
    }))
  const pieces = lines.reduce((s, l) => s + l.quantity, 0)
  const value = lines.reduce((s, l) => s + l.quantity * l.unitCost, 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Shirt className="h-5 w-5 text-indigo-600" /> Add a style by size</DialogTitle>
          <DialogDescription>How many of each size and colour arrived, and what one cost. One purchase line is added per size.</DialogDescription>
        </DialogHeader>
        <div><Label className="text-xs">Style</Label>
          <Select value={styleId} onValueChange={pick}>
            <SelectTrigger><SelectValue placeholder={styles.length ? "Pick the style" : "No styles yet (Clothing → Styles & sizes)"} /></SelectTrigger>
            <SelectContent>{styles.map((s) => <SelectItem key={s.genericClothingStyleId} value={String(s.genericClothingStyleId)}>{s.styleName}</SelectItem>)}</SelectContent>
          </Select></div>
        {variants.length > 0 && (
          <>
            <div className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-2">
              <span className="self-center text-xs font-medium text-slate-600">Same for every size:</span>
              <div><Label className="text-[11px]">Quantity</Label><NumberInput className="h-8 w-20" min="0" step="1" value={each.qty} onChange={(e) => setEach((x) => ({ ...x, qty: e.target.value }))} /></div>
              <div><Label className="text-[11px]">Cost of one</Label><NumberInput className="h-8 w-24" min="0" step="0.01" value={each.cost} onChange={(e) => setEach((x) => ({ ...x, cost: e.target.value }))} /></div>
              <Button size="sm" variant="outline" onClick={fillAll}><Wand2 className="h-3.5 w-3.5 mr-1" /> Fill</Button>
            </div>
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500"><tr><th className="py-1 text-left">Size</th><th className="text-left">Colour</th><th className="text-right">In stock</th><th className="text-right">Quantity</th><th className="text-right">Cost of one</th></tr></thead>
              <tbody>
                {variants.map((v) => (
                  <tr key={v.genericProductId} className="border-t">
                    <td className="py-1 font-medium">{v.size ?? "—"}</td><td>{v.colour ?? "—"}</td>
                    <td className="text-right text-slate-500">{v.currentStock ?? 0}</td>
                    <td className="py-1"><NumberInput className="h-8 w-20 ml-auto text-right" min="0" step="1" value={qty[v.genericProductId!] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [v.genericProductId!]: e.target.value }))} /></td>
                    <td className="py-1"><NumberInput className="h-8 w-24 ml-auto text-right" min="0" step="0.01" value={cost[v.genericProductId!] ?? ""} onChange={(e) => setCost((c) => ({ ...c, [v.genericProductId!]: e.target.value }))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-sm text-slate-600">{pieces} piece(s)/pair(s), cost {value.toFixed(2)}</p>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={lines.length === 0} className="bg-indigo-600 hover:bg-indigo-700" onClick={() => { onAdd(lines); onOpenChange(false) }}>
            Add {lines.length} line{lines.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
