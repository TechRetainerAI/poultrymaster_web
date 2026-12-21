"use client"

// 721: add several variants of one family to a purchase or sale at once.
// Pick the family, type a quantity next to each variant (or fill one quantity
// for all), and each variant with a quantity becomes its own line. Lines are
// ordinary product lines, so batch / serial details, tax and projects are
// entered on each line as usual.
import * as React from "react"
import { Layers } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { GenericProduct } from "@/lib/api/generic"
import { useVariantMap } from "@/components/generic/variant-product-picker"

export interface BulkLine { productId: number; quantity: number }

export function VariantBulkAddDialog({ open, onOpenChange, products, purpose, onAdd, money }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  products: GenericProduct[]
  purpose: "Sale" | "Purchase"
  onAdd: (lines: BulkLine[]) => void
  money?: (n: number) => string
}) {
  const map = useVariantMap()
  const fmt = money ?? ((n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  const families = React.useMemo(() => {
    const f = new Map<number, string>()
    for (const p of products) { const v = map.get(p.genericProductId); if (v && v.familyStatus !== "Archived") f.set(v.familyId, v.familyName) }
    return Array.from(f.entries()).sort((a, b) => a[1].localeCompare(b[1]))
  }, [products, map])
  const [familyId, setFamilyId] = React.useState<number | null>(null)
  const [qty, setQty] = React.useState<Record<number, number>>({})
  const [filter, setFilter] = React.useState("")
  const [all, setAll] = React.useState<number>(0)

  React.useEffect(() => { if (!open) { setQty({}); setFilter(""); setAll(0) } }, [open])
  React.useEffect(() => { if (open && familyId == null && families.length === 1) setFamilyId(families[0][0]) }, [open, families, familyId])

  const variants = React.useMemo(() => products
    .filter((p) => p.isActive !== false && map.get(p.genericProductId)?.familyId === familyId)
    .map((p) => ({ p, v: map.get(p.genericProductId)! }))
    .filter(({ p, v }) => !filter.trim() || `${v.label} ${p.sku ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => a.v.label.localeCompare(b.v.label, undefined, { numeric: true })), [products, map, familyId, filter])

  const stopped = (v: { purchaseBlocked: boolean | null; salesBlocked: boolean | null }, p: GenericProduct) =>
    purpose === "Purchase" ? (v.purchaseBlocked ? "Stopped for buying" : null)
      : v.salesBlocked ? "Stopped for sale" : p.canSell === false ? "Not for sale" : null

  const chosen = variants.filter(({ p }) => (qty[p.genericProductId] ?? 0) > 0)
  const total = chosen.reduce((s, { p }) => s + (qty[p.genericProductId] ?? 0) * (purpose === "Sale" ? p.sellingPrice : p.costPrice), 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-4 w-4" />Add several variants</DialogTitle>
          <DialogDescription>Each variant you give a quantity becomes its own line. Batch or serial details are entered on each line afterwards.</DialogDescription>
        </DialogHeader>
        {families.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No products with variants yet. Set them up on the Products page.</p>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <Select value={familyId ? String(familyId) : ""} onValueChange={(v) => { setFamilyId(Number(v)); setQty({}) }}>
                <SelectTrigger className="h-9"><SelectValue placeholder="Choose the product family" /></SelectTrigger>
                <SelectContent>{families.map(([id, n]) => <SelectItem key={id} value={String(id)}>{n}</SelectItem>)}</SelectContent>
              </Select>
              <Input className="h-9" placeholder="Filter variants (e.g. Large, Black)" value={filter} onChange={(e) => setFilter(e.target.value)} disabled={!familyId} />
              <div className="flex items-center gap-1">
                <NumberInput className="h-9 w-20 text-right" min="0" step="1" value={all} onChange={(e) => setAll(Number(e.target.value) || 0)} disabled={!familyId} />
                <Button type="button" variant="outline" size="sm" className="h-9" disabled={!familyId || all <= 0}
                  onClick={() => setQty((q) => ({ ...q, ...Object.fromEntries(variants.filter(({ p, v }) => !stopped(v, p)).map(({ p }) => [p.genericProductId, all])) }))}>
                  Fill all
                </Button>
              </div>
            </div>
            {familyId ? (
              <div className="max-h-[50vh] overflow-y-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Variant</TableHead>
                      <TableHead className="text-right">{purpose === "Sale" ? "Price" : "Cost"}</TableHead>
                      <TableHead className="text-right">In stock</TableHead>
                      <TableHead className="w-[110px] text-right">Quantity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {variants.map(({ p, v }) => {
                      const why = stopped(v, p)
                      const over = purpose === "Sale" && p.trackInventory !== false && (qty[p.genericProductId] ?? 0) > (p.currentStock ?? 0)
                      return (
                        <TableRow key={p.genericProductId} className={why ? "opacity-60" : ""}>
                          <TableCell className="py-1.5">
                            <div className="text-sm font-medium">{v.label}</div>
                            <div className="text-[11px] text-slate-500">{p.sku ?? ""}{why ? <span className="ml-1 text-amber-700">{why}</span> : null}
                              {p.trackingMethod && p.trackingMethod !== "Quantity" ? <span className="ml-1">· {p.trackingMethod === "Serial" ? "serial numbers" : "batches"}</span> : null}</div>
                          </TableCell>
                          <TableCell className="py-1.5 text-right text-sm">{fmt(purpose === "Sale" ? p.sellingPrice : p.costPrice)}</TableCell>
                          <TableCell className={`py-1.5 text-right text-sm ${(p.currentStock ?? 0) <= 0 ? "text-red-600" : ""}`}>
                            {Number(p.currentStock ?? 0).toLocaleString()} {p.unitOfMeasure ?? ""}
                          </TableCell>
                          <TableCell className="py-1.5">
                            <NumberInput className={`h-8 text-right ${over ? "border-amber-400" : ""}`} min="0" step="0.001" disabled={!!why}
                              value={qty[p.genericProductId] ?? 0}
                              onChange={(e) => setQty((q) => ({ ...q, [p.genericProductId]: Number(e.target.value) || 0 }))} />
                            {over ? <div className="text-right text-[10px] text-amber-700">More than in stock</div> : null}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                    {variants.length === 0 ? <TableRow><TableCell colSpan={4} className="py-4 text-center text-sm text-slate-500">No variant matches.</TableCell></TableRow> : null}
                  </TableBody>
                </Table>
              </div>
            ) : null}
          </div>
        )}
        <DialogFooter className="items-center gap-2 sm:justify-between">
          <span className="text-sm text-slate-600">{chosen.length} {chosen.length === 1 ? "line" : "lines"} · {fmt(total)}</span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button disabled={chosen.length === 0} onClick={() => { onAdd(chosen.map(({ p }) => ({ productId: p.genericProductId, quantity: qty[p.genericProductId] }))); onOpenChange(false) }}>
              Add {chosen.length || ""} {chosen.length === 1 ? "line" : "lines"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
