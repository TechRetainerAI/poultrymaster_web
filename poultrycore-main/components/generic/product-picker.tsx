"use client"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import type { GenericProduct } from "@/lib/api/generic"

/**
 * Reusable product picker dropdown for industry pages.
 * When a product is selected, name, price and cost auto-fill.
 * Selecting "__none__" clears the link for manual entry.
 */
export function ProductPicker({
  products,
  value,
  onChange,
  label = "Product (from inventory)",
  showStock = true,
}: {
  products: GenericProduct[]
  value: string
  onChange: (productId: string, product: GenericProduct | null) => void
  label?: string
  showStock?: boolean
}) {
  return (
    <div>
      <Label>{label}</Label>
      <Select
        value={value}
        onValueChange={(v) => {
          if (v === "__none__") { onChange("", null); return }
          const p = products.find((p) => String(p.genericProductId) === v) ?? null
          onChange(v, p)
        }}
      >
        <SelectTrigger><SelectValue placeholder="Pick a product..." /></SelectTrigger>
        <SelectContent>
          <SelectItem value="__none__">— None (manual entry) —</SelectItem>
          {products.filter((p) => p.isActive).map((p) => (
            <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>
              {p.productName}{p.sku ? ` (${p.sku})` : ""}{showStock ? ` — Stock: ${p.currentStock}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
