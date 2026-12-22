"use client"

// 721: the product picker for purchases and sales. It opens on click (or Enter /
// arrow keys on the focused button), searches as you type and groups variants
// under their family ("Polo Shirt  ·  Medium / Black"). It searches the loaded
// product list by name, SKU, barcode, family and attribute value; from 3
// characters it also asks the server, which finds serial numbers and batch / lot
// numbers too. Products that are stopped for this kind of document are shown
// but cannot be picked, with the reason.
import * as React from "react"
import { Check, ChevronsUpDown, Layers, Loader2 } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
/** The product fields the picker uses (GenericProduct and the lighter lists other pages load). */
export interface PickerProduct {
  genericProductId: number
  productName: string
  sku?: string | null
  barcode?: string | null
  unitOfMeasure?: string | null
  sellingPrice?: number | null
  costPrice?: number | null
  currentStock?: number | null
  minimumStockAlert?: number | null
  trackInventory?: boolean | null
  trackingMethod?: string | null
  isActive?: boolean | null
  canSell?: boolean | null
}
import { genericVariantsApi, type SearchHit, type VariantMapRow } from "@/lib/api/generic-variants"

// ---- the family map, loaded once per company and shared by every picker ---------------
let mapCache: { farm: string; at: number; p: Promise<Map<number, VariantMapRow>> } | null = null

function currentFarm(): string {
  try { return localStorage.getItem("farmId") ?? "" } catch { return "" }
}

export function loadVariantMap(force = false): Promise<Map<number, VariantMapRow>> {
  const farm = currentFarm()
  if (!force && mapCache && mapCache.farm === farm && Date.now() - mapCache.at < 60_000) return mapCache.p
  const p = genericVariantsApi.variantMap()
    .then((rows) => new Map(rows.map((r) => [r.productId, r])))
    .catch(() => new Map<number, VariantMapRow>())
  mapCache = { farm, at: Date.now(), p }
  return p
}

/** productId -> family info (empty until loaded; products without a family are absent). */
export function useVariantMap(): Map<number, VariantMapRow> {
  const [map, setMap] = React.useState<Map<number, VariantMapRow>>(new Map())
  React.useEffect(() => {
    let live = true
    loadVariantMap().then((m) => { if (live) setMap(m) })
    return () => { live = false }
  }, [])
  return map
}

/** "Polo Shirt — Medium / Black" for a product in a family, else its own name. */
export function variantDisplayName(p: { genericProductId: number; productName: string }, map: Map<number, VariantMapRow>): string {
  const v = map.get(p.genericProductId)
  return v ? `${v.familyName} — ${v.label}` : p.productName
}

// ---- picker ------------------------------------------------------------------------------
export interface VariantProductPickerProps {
  products: PickerProduct[]
  value?: number | null
  onChange: (productId: number) => void
  /** Sale refuses products stopped for sale, Purchase those stopped for buying; Stock (internal use,
   *  production, stock movements) refuses nothing — an archived or stopped variant can still be used up. */
  purpose: "Sale" | "Purchase" | "Stock"
  placeholder?: string
  className?: string
  disabled?: boolean
  /** Show stock in the list (sales). */
  showStock?: boolean
  money?: (n: number) => string
}

interface Option {
  p: PickerProduct
  family: VariantMapRow | undefined
  blocked: string | null
  hint: string | null
  rank: number
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().trim()

function blockedReason(p: PickerProduct, fam: VariantMapRow | undefined, purpose: "Sale" | "Purchase" | "Stock"): string | null {
  if (purpose === "Purchase" && fam?.purchaseBlocked) return "Stopped for buying"
  if (purpose === "Sale" && fam?.salesBlocked) return "Stopped for sale"
  if (purpose === "Sale" && p.canSell === false) return "Not for sale"
  return null
}

export function VariantProductPicker({
  products, value, onChange, purpose, placeholder = "Search products…", className, disabled, showStock, money,
}: VariantProductPickerProps) {
  const map = useVariantMap()
  const [open, setOpen] = React.useState(false)
  const [q, setQ] = React.useState("")
  const [remote, setRemote] = React.useState<SearchHit[]>([])
  const [loading, setLoading] = React.useState(false)
  const fmt = money ?? ((n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))

  // server search for serial / batch numbers (and anything the local list cannot see)
  React.useEffect(() => {
    if (!open || q.trim().length < 3) { setRemote([]); return }
    let live = true
    setLoading(true)
    const t = setTimeout(() => {
      genericVariantsApi.search(q.trim(), { for: purpose === "Stock" ? "Any" : purpose, limit: 40, includeInactive: purpose === "Stock" })
        .then((r) => { if (live) setRemote(r) })
        .catch(() => { if (live) setRemote([]) })
        .finally(() => { if (live) setLoading(false) })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, open, purpose])

  const byId = React.useMemo(() => new Map(products.map((p) => [p.genericProductId, p])), [products])

  const options = React.useMemo<Option[]>(() => {
    const term = norm(q)
    const words = term.split(/\s+/).filter(Boolean)
    const out = new Map<number, Option>()
    for (const p of products) {
      if (p.isActive === false && p.genericProductId !== value) continue
      const fam = map.get(p.genericProductId)
      let rank = 9
      let hint: string | null = null
      if (!term) rank = 2
      else if (norm(p.sku) === term || norm(p.barcode) === term) { rank = 0; hint = norm(p.sku) === term ? `SKU ${p.sku}` : `Barcode ${p.barcode}` }
      else {
        const hay = [p.productName, p.sku, p.barcode, fam?.familyName, fam?.label, ...(fam?.values ?? []).map((v) => v.label)].map(norm).join(" ")
        if (words.every((w) => hay.includes(w))) {
          rank = norm(p.productName).includes(term) ? 2 : fam && norm(fam.familyName).includes(term) ? 3
            : norm(p.sku).startsWith(term) || norm(p.barcode).startsWith(term) ? 4 : 5
        }
      }
      if (rank < 9) out.set(p.genericProductId, { p, family: fam, blocked: blockedReason(p, fam, purpose), hint, rank })
    }
    for (const h of remote) {
      const p = byId.get(h.productId)
      if (!p) continue
      const prev = out.get(h.productId)
      if (h.match <= 1 || !prev) {
        const fam = map.get(h.productId)
        out.set(h.productId, {
          p, family: fam, blocked: blockedReason(p, fam, purpose),
          hint: h.match === 1 ? "Serial or batch number matches" : prev?.hint ?? null,
          rank: Math.min(h.match, prev?.rank ?? 9),
        })
      }
    }
    return Array.from(out.values()).sort((a, b) => a.rank - b.rank
      || (a.family?.familyName ?? a.p.productName).localeCompare(b.family?.familyName ?? b.p.productName)
      || (a.family?.label ?? "").localeCompare(b.family?.label ?? ""))
      .slice(0, 200)
  }, [products, map, q, remote, byId, purpose, value])

  // group: exact matches first, then each family together, then single products
  const groups = React.useMemo(() => {
    const exact = options.filter((o) => o.rank <= 1)
    const rest = options.filter((o) => o.rank > 1)
    const fams = new Map<string, Option[]>()
    const singles: Option[] = []
    for (const o of rest) {
      if (o.family) {
        const k = o.family.familyName
        fams.set(k, [...(fams.get(k) ?? []), o])
      } else singles.push(o)
    }
    return { exact, fams: Array.from(fams.entries()), singles }
  }, [options])

  const selected = value ? byId.get(value) : undefined
  const selFam = selected ? map.get(selected.genericProductId) : undefined

  const pick = (o: Option) => {
    if (o.blocked) return
    onChange(o.p.genericProductId)
    setOpen(false)
    setQ("")
  }

  const row = (o: Option, inFamily: boolean) => (
    <CommandItem key={o.p.genericProductId} value={String(o.p.genericProductId)} onSelect={() => pick(o)}
      disabled={!!o.blocked} className={cn("flex items-start gap-2 py-1.5", o.blocked && "opacity-60")}>
      <Check className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", value === o.p.genericProductId ? "opacity-100" : "opacity-0")} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">
          {inFamily && o.family ? <span className="font-medium">{o.family.label}</span> : o.p.productName}
          {o.p.sku ? <span className="ml-1.5 text-[11px] text-slate-500">{o.p.sku}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
          {!inFamily && o.family ? <span>{o.family.familyName} · {o.family.label}</span> : null}
          {o.hint ? <span className="text-emerald-700">{o.hint}</span> : null}
          {o.p.trackingMethod && o.p.trackingMethod !== "Quantity" ? <span>{o.p.trackingMethod === "Serial" ? "Serial numbers" : "Batches"}</span> : null}
          {o.blocked ? <span className="text-amber-700">{o.blocked}</span> : null}
        </div>
      </div>
      <div className="shrink-0 text-right text-[11px] leading-tight text-slate-600">
        {purpose === "Sale" ? <div>{fmt(o.p.sellingPrice ?? 0)}</div> : purpose === "Purchase" ? <div>{fmt(o.p.costPrice ?? 0)}</div> : null}
        {(showStock || purpose !== "Sale") && o.p.trackInventory !== false ? (
          <div className={cn((o.p.currentStock ?? 0) <= 0 ? "text-red-600" : (o.p.currentStock ?? 0) <= (o.p.minimumStockAlert ?? 0) ? "text-amber-700" : "")}>
            {Number(o.p.currentStock ?? 0).toLocaleString()} {o.p.unitOfMeasure ?? ""}
          </div>
        ) : null}
      </div>
    </CommandItem>
  )

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ("") }}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} role="combobox" aria-expanded={open}
          onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true) } }}
          className={cn("flex h-8 w-full items-center justify-between gap-1 rounded-md border border-input bg-background px-2 text-left text-sm shadow-xs",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50", className)}>
          <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted-foreground")}>
            {selected ? (selFam ? <><span className="text-slate-500">{selFam.familyName} — </span>{selFam.label}</> : selected.productName) : placeholder}
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(30rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={q} onValueChange={setQ} placeholder="Name, SKU, barcode, size, colour, serial or batch no…" />
          <CommandList className="max-h-[22rem]">
            {loading ? <div className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] text-slate-500"><Loader2 className="h-3 w-3 animate-spin" />Looking up serial and batch numbers…</div> : null}
            <CommandEmpty>No product matches “{q}”.</CommandEmpty>
            {groups.exact.length > 0 ? <CommandGroup heading="Exact match">{groups.exact.map((o) => row(o, false))}</CommandGroup> : null}
            {groups.fams.map(([name, list]) => (
              <CommandGroup key={name} heading={
                <span className="flex items-center gap-1"><Layers className="h-3 w-3" />{name}
                  <Badge variant="outline" className="ml-1 h-4 px-1 text-[10px] font-normal">{list.length} {list.length === 1 ? "variant" : "variants"}</Badge></span>}>
                {list.map((o) => row(o, true))}
              </CommandGroup>
            ))}
            {groups.singles.length > 0 ? <CommandGroup heading={groups.fams.length ? "Other products" : undefined}>{groups.singles.map((o) => row(o, false))}</CommandGroup> : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
