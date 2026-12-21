"use client"

// 721: Inventory Items → "Group by product family". Variants sit under their
// family with family totals. Quantities are only added up when every variant uses
// the same unit (never "12 bags + 30 kg"); stock value always adds up (money).
// Low and out-of-stock variants are highlighted. Products without a family are
// listed as they are.
import * as React from "react"
import { ChevronDown, ChevronRight, Layers } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import type { GenericProduct } from "@/lib/api/generic"
import { sameUnit, type VariantMapRow } from "@/lib/api/generic-variants"

type Item = GenericProduct & { stockValue?: number | null }

export function InventoryFamilyView<T extends Item>({ items, map, money, onDetails, actions }: {
  items: T[]
  map: Map<number, VariantMapRow>
  money: (n: number | null | undefined) => string
  onDetails?: (productId: number) => void
  actions?: (p: T) => React.ReactNode
}) {
  const [open, setOpen] = React.useState<number[]>([])
  const groups = React.useMemo(() => {
    const fams = new Map<number, { name: string; items: T[] }>()
    const singles: T[] = []
    for (const p of items) {
      const v = map.get(p.genericProductId)
      if (v) {
        const g = fams.get(v.familyId) ?? { name: v.familyName, items: [] }
        g.items.push(p); fams.set(v.familyId, g)
      } else singles.push(p)
    }
    return {
      fams: Array.from(fams.entries()).sort((a, b) => a[1].name.localeCompare(b[1].name)),
      singles,
    }
  }, [items, map])

  const level = (p: T) => !p.trackInventory ? "na" : (p.currentStock ?? 0) <= 0 ? "out" : (p.currentStock ?? 0) <= (p.minimumStockAlert ?? 0) ? "low" : "ok"
  const qty = (p: T) => p.trackInventory ? `${Number(p.currentStock ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 })} ${p.unitOfMeasure ?? ""}` : "n/a"

  const itemRow = (p: T, child: boolean) => {
    const l = level(p)
    const v = map.get(p.genericProductId)
    return (
      <TableRow key={p.genericProductId} className={cn(child && "bg-slate-50/60", !p.isActive && "text-slate-500")}>
        <TableCell />
        <TableCell className={cn("py-1.5", child && "pl-6")}>
          <div className="text-sm font-medium">{child && v ? v.label : p.productName}</div>
          <div className="text-[11px] text-slate-500">{p.sku ?? ""}{!p.isActive ? " · archived" : ""}</div>
        </TableCell>
        <TableCell className="py-1.5">
          {onDetails && p.trackInventory ? (
            <button type="button" className={cn("text-sm hover:underline", l === "out" && "text-red-600", l === "low" && "text-amber-700")} onClick={() => onDetails(p.genericProductId)}>{qty(p)}</button>
          ) : <span className={cn("text-sm", l === "out" && "text-red-600", l === "low" && "text-amber-700")}>{qty(p)}</span>}
        </TableCell>
        <TableCell className="py-1.5 text-sm">{p.trackInventory ? (p.minimumStockAlert ?? 0).toLocaleString() : "—"}</TableCell>
        <TableCell className="py-1.5">
          {l === "out" ? <Badge variant="outline" className="border-red-300 text-[10px] text-red-700">Out of stock</Badge>
            : l === "low" ? <Badge variant="outline" className="border-amber-300 text-[10px] text-amber-800">Low</Badge> : null}
        </TableCell>
        <TableCell className="py-1.5 text-right text-sm">{p.trackInventory ? money(p.stockValue ?? 0) : "—"}</TableCell>
        <TableCell className="py-1.5 text-right">{actions?.(p)}</TableCell>
      </TableRow>
    )
  }

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8"></TableHead>
            <TableHead>Product</TableHead>
            <TableHead>In stock</TableHead>
            <TableHead>Reorder at</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Stock value</TableHead>
            <TableHead className="w-[1%] text-right"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.fams.map(([fid, g]) => {
            const isOpen = open.includes(fid)
            const tracked = g.items.filter((p) => p.trackInventory)
            const unit = sameUnit(tracked.map((p) => p.unitOfMeasure))
            const total = tracked.reduce((s, p) => s + Number(p.currentStock ?? 0), 0)
            const value = tracked.reduce((s, p) => s + Number(p.stockValue ?? 0), 0)
            const low = g.items.filter((p) => level(p) === "low").length
            const out = g.items.filter((p) => level(p) === "out").length
            return (
              <React.Fragment key={fid}>
                <TableRow className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen((x) => (isOpen ? x.filter((y) => y !== fid) : [...x, fid]))}>
                  <TableCell className="py-2">{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</TableCell>
                  <TableCell className="py-2">
                    <div className="flex items-center gap-1.5 font-medium"><Layers className="h-3.5 w-3.5 text-blue-600" />{g.name}</div>
                    <div className="text-[11px] text-slate-500">{g.items.length} {g.items.length === 1 ? "variant" : "variants"}</div>
                  </TableCell>
                  <TableCell className="py-2 text-sm">
                    {tracked.length === 0 ? "n/a" : unit === false
                      ? <span className="text-xs text-slate-500" title="The variants use different units, so their quantities are not added up">mixed units — open to see each</span>
                      : `${total.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${unit ?? ""}`}
                  </TableCell>
                  <TableCell />
                  <TableCell className="py-2">
                    <div className="flex flex-wrap gap-1">
                      {out ? <Badge variant="outline" className="border-red-300 text-[10px] text-red-700">{out} out</Badge> : null}
                      {low ? <Badge variant="outline" className="border-amber-300 text-[10px] text-amber-800">{low} low</Badge> : null}
                    </div>
                  </TableCell>
                  <TableCell className="py-2 text-right text-sm font-medium">{money(value)}</TableCell>
                  <TableCell />
                </TableRow>
                {isOpen ? g.items.slice().sort((a, b) => (map.get(a.genericProductId)?.label ?? "").localeCompare(map.get(b.genericProductId)?.label ?? "", undefined, { numeric: true })).map((p) => itemRow(p, true)) : null}
              </React.Fragment>
            )
          })}
          {groups.singles.map((p) => itemRow(p, false))}
          {items.length === 0 ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-sm text-slate-500">No products match these filters.</TableCell></TableRow> : null}
        </TableBody>
      </Table>
    </div>
  )
}
