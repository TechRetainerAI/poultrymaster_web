"use client"

// The lines of a fashion order (migration 693): fabric cut from a roll (by the yard or one of
// its units), trims and accessories from stock, the sewing style, and extra work typed by hand.
// Used by New order and by "Add extras" on an order. Shows the yards left on the roll.

import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/generic/fashion/fashion-shell"
import type { FashionCatalog, FashionLineInput, FashionLineType } from "@/lib/api/generic-fashion"
import { defaultPrice, LINE_LABEL, qty, yardsOf } from "@/lib/generic/fashion"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

export type LineRow = FashionLineInput & { key: number }

let seq = 1
export const newLine = (lineType: FashionLineType): LineRow => ({ key: seq++, lineType, quantity: 1 })

export function OrderLines({ lines, setLines, catalog, allowed }: {
  lines: LineRow[]
  setLines: (l: LineRow[]) => void
  catalog: FashionCatalog | null
  /** Which kinds of line may be added here. */
  allowed: FashionLineType[]
}) {
  const set = (key: number, patch: Partial<LineRow>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  // Yards each fabric would have left after these lines.
  const left = (productId: number | null | undefined) => {
    const f = catalog?.fabrics.find((x) => x.productId === productId)
    if (!f) return null
    const used = lines.filter((l) => l.lineType === "Fabric" && l.productId === productId).reduce((s, l) => s + yardsOf(l, catalog), 0)
    return f.yardsInStock - used
  }

  return (
    <div className="space-y-2">
      {lines.length === 0 && <p className="text-sm text-slate-400">Nothing on the order yet.</p>}
      {lines.map((l) => {
        const price = l.unitPrice ?? defaultPrice(l, catalog)
        const fabric = l.lineType === "Fabric" ? catalog?.fabrics.find((x) => x.productId === l.productId) : undefined
        const rest = l.lineType === "Fabric" ? left(l.productId) : null
        return (
          <div key={l.key} className="rounded-md border p-2 space-y-1">
            <div className="grid gap-2 sm:grid-cols-[130px_1fr_150px_90px_110px_auto] items-center">
              <span className="text-xs font-medium text-slate-500">{LINE_LABEL[l.lineType]}</span>

              {l.lineType === "Fabric" && (
                <NativeSelect value={l.productId ? String(l.productId) : ""} onChange={(v) => set(l.key, { productId: v ? Number(v) : null, unit: "Yard", unitPrice: null })}>
                  <option value="">Choose the fabric…</option>
                  {catalog?.fabrics.filter((f) => f.isActive).map((f) => <option key={f.productId} value={f.productId}>{f.name} ({qty(f.yardsInStock)} yd)</option>)}
                </NativeSelect>
              )}
              {l.lineType === "Trim" && (
                <NativeSelect value={l.productId ? String(l.productId) : ""} onChange={(v) => set(l.key, { productId: v ? Number(v) : null, unitPrice: null })}>
                  <option value="">Choose the item…</option>
                  {catalog?.trims.map((t) => <option key={t.productId} value={t.productId}>{t.name}{t.trackInventory ? ` (${qty(t.inStock)} left)` : ""}</option>)}
                </NativeSelect>
              )}
              {l.lineType === "Sewing" && (
                <NativeSelect value={l.serviceId ? String(l.serviceId) : ""} onChange={(v) => set(l.key, { serviceId: v ? Number(v) : null, unitPrice: null })}>
                  <option value="">Choose the style…</option>
                  {catalog?.styles.map((s) => <option key={s.serviceId} value={s.serviceId}>{s.name}</option>)}
                </NativeSelect>
              )}
              {l.lineType === "Extra" && (
                <Input value={l.description ?? ""} placeholder="e.g. Beading on the neck, express fee" onChange={(e) => set(l.key, { description: e.target.value })} />
              )}

              {l.lineType === "Fabric" ? (
                <NativeSelect value={l.unit ?? "Yard"} onChange={(v) => set(l.key, { unit: v, unitPrice: null })} disabled={!fabric}>
                  <option value="Yard">Yard</option>
                  {fabric?.units.map((u) => <option key={u.unit} value={u.unit}>{u.unit} ({qty(u.yards)} yd)</option>)}
                </NativeSelect>
              ) : <span />}

              <Input type="number" min="0" step={l.lineType === "Fabric" ? "0.5" : "1"} value={String(l.quantity)} title="Quantity"
                onChange={(e) => set(l.key, { quantity: Number(e.target.value) || 0 })} />
              <Input type="number" min="0" step="0.01" value={l.unitPrice == null ? "" : String(l.unitPrice)} placeholder={String(price)} title="Price each"
                onChange={(e) => set(l.key, { unitPrice: e.target.value === "" ? null : Number(e.target.value) })} />
              <div className="flex items-center justify-end gap-2">
                <span className="text-sm tabular-nums font-medium">{fmtMoney((l.quantity || 0) * price)}</span>
                <Button size="icon" variant="ghost" title="Remove" onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4 text-rose-600" /></Button>
              </div>
            </div>
            {l.lineType === "Fabric" && fabric && rest != null && (
              <p className={cn("text-xs", rest < 0 ? "text-rose-600 font-medium" : "text-slate-500")}>
                Cuts {qty(yardsOf(l, catalog))} yards. {rest < 0 ? `Only ${qty(fabric.yardsInStock)} yards on the roll.` : `${qty(rest)} yards left after this order.`}
              </p>
            )}
          </div>
        )
      })}
      <div className="flex flex-wrap gap-2">
        {allowed.map((t) => (
          <Button key={t} size="sm" variant="outline" onClick={() => setLines([...lines, newLine(t)])}>
            <Plus className="h-4 w-4" /> {LINE_LABEL[t]}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** The rows the server expects. */
export const toInput = (lines: LineRow[]): FashionLineInput[] =>
  lines.map(({ key: _k, ...l }) => ({ ...l, description: l.description?.trim() || null }))
