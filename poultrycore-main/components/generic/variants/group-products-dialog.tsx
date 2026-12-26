"use client"

// 721: Group existing products as variants of one family (or turn one simple
// product into the first variant of a new family). Product ids, stock, cost
// layers, prices, tax and history stay exactly as they are; only the grouping is
// added. Every product gets its values (e.g. Size = 500 g); a dry run shows any
// clash before saving.
import * as React from "react"
import { CheckCircle2, Layers, Loader2, Search } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import type { GenericProduct, GenericProductCategory } from "@/lib/api/generic"
import { genericVariantsApi, type Attribute, type FamilySummary, type GroupRow, type VariantMapRow } from "@/lib/api/generic-variants"
import { ValueChooser, emptyPicks, errText, money, newKey, singleValues, type BuilderAttribute, type PickState } from "./variant-shared"

export function GroupProductsDialog({ open, onOpenChange, products, families, categories, variantMap, startWith, onDone }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  products: GenericProduct[]
  families: FamilySummary[]
  categories: GenericProductCategory[]
  variantMap: Map<number, VariantMapRow>
  /** convert this simple product: it is pre-ticked and the family is named after it */
  startWith?: number | null
  onDone: (familyId: number) => void
}) {
  const { toast } = useToast()
  const [mode, setMode] = React.useState<"existing" | "new">("new")
  const [familyId, setFamilyId] = React.useState<number | null>(null)
  const [newFam, setNewFam] = React.useState({ name: "", brand: "", categoryId: "" })
  const [newAttrs, setNewAttrs] = React.useState<number[]>([])
  const [all, setAll] = React.useState<Attribute[]>([])
  const [famAttrs, setFamAttrs] = React.useState<BuilderAttribute[]>([])
  const [chosen, setChosen] = React.useState<number[]>([])
  const [picks, setPicks] = React.useState<Record<number, PickState>>({})
  const [q, setQ] = React.useState("")
  const [preview, setPreview] = React.useState<GroupRow[] | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [requestKey, setRequestKey] = React.useState(newKey())

  React.useEffect(() => {
    if (!open) return
    const start = startWith ? products.find((p) => p.genericProductId === startWith) : undefined
    setMode(families.length && !start ? "existing" : "new"); setFamilyId(null)
    setNewFam({ name: start?.productName ?? "", brand: "", categoryId: start?.genericProductCategoryId ? String(start.genericProductCategoryId) : "" })
    setNewAttrs([]); setChosen(start ? [start.genericProductId] : []); setPicks({}); setQ(""); setPreview(null); setRequestKey(newKey())
    genericVariantsApi.attributes().then((a) => setAll(a.filter((x) => x.status === "Active"))).catch(() => setAll([]))
  }, [open, startWith, products, families.length])

  React.useEffect(() => {
    if (mode === "existing") {
      if (!familyId) { setFamAttrs([]); return }
      genericVariantsApi.family(familyId).then((f) => setFamAttrs(f.attributes as unknown as BuilderAttribute[])).catch(() => setFamAttrs([]))
    } else {
      setFamAttrs(newAttrs.map((id) => all.find((a) => a.attributeId === id)).filter(Boolean) as BuilderAttribute[])
    }
    setPreview(null)
  }, [mode, familyId, newAttrs, all])

  const free = products.filter((p) => p.isActive !== false && !variantMap.has(p.genericProductId) && p.itemType !== "SupplyItem" || chosen.includes(p.genericProductId))
  const shown = free.filter((p) => !q.trim() || `${p.productName} ${p.sku ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 200)
  const rowsOut = chosen.map((id) => ({ productId: id, values: singleValues(famAttrs, picks[id] ?? emptyPicks()) }))

  const payload = () => ({
    requestKey,
    ...(mode === "existing" ? { familyId } : {
      family: { name: newFam.name.trim(), brand: newFam.brand.trim() || null, categoryId: newFam.categoryId ? Number(newFam.categoryId) : null, attributes: newAttrs },
    }),
    products: rowsOut,
  })

  const ready = chosen.length > 0 && famAttrs.some((a) => a.isVariant) && (mode === "existing" ? !!familyId : !!newFam.name.trim())
    && rowsOut.every((r) => r.values.length > 0)

  const run = async (apply: boolean) => {
    setBusy(true)
    try {
      const r = await genericVariantsApi.group(payload(), !apply)
      if (!apply) { setPreview(r.rows ?? []); if ((r.errors ?? 0) === 0) toast({ title: "No clashes", description: "Press Group to save." }); return }
      toast({ title: `${r.grouped ?? chosen.length} products grouped`, description: "Stock, costs, prices and history are unchanged." })
      onOpenChange(false)
      if (r.familyId) onDone(r.familyId)
    } catch (e) { toast({ title: apply ? "Not grouped" : "Check failed", description: errText(e), variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-4 w-4" />{startWith ? "Give this product variants" : "Group existing products"}</DialogTitle>
          <DialogDescription>The products keep their ids, stock, costs, prices, tax and history. Nothing is bought, sold or moved.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
          <div className="space-y-3">
            <RadioGroup value={mode} onValueChange={(v) => setMode(v as "existing" | "new")} className="flex gap-4">
              <label className="flex items-center gap-1.5 text-sm"><RadioGroupItem value="new" />New family</label>
              <label className={cn("flex items-center gap-1.5 text-sm", !families.length && "opacity-50")}><RadioGroupItem value="existing" disabled={!families.length} />Existing family</label>
            </RadioGroup>
            {mode === "existing" ? (
              <Select value={familyId ? String(familyId) : ""} onValueChange={(v) => setFamilyId(Number(v))}>
                <SelectTrigger><SelectValue placeholder="Choose the family" /></SelectTrigger>
                <SelectContent>{families.filter((f) => f.status === "Active").map((f) => <SelectItem key={f.familyId} value={String(f.familyId)}>{f.name}</SelectItem>)}</SelectContent>
              </Select>
            ) : (
              <div className="space-y-2">
                <div><Label className="text-xs">Family name</Label><Input className="h-8" value={newFam.name} onChange={(e) => setNewFam({ ...newFam, name: e.target.value })} placeholder="e.g. Golden Rice" /></div>
                <div className="grid grid-cols-2 gap-2">
                  <div><Label className="text-xs">Brand</Label><Input className="h-8" value={newFam.brand} onChange={(e) => setNewFam({ ...newFam, brand: e.target.value })} /></div>
                  <div><Label className="text-xs">Category</Label>
                    <Select value={newFam.categoryId || "none"} onValueChange={(v) => setNewFam({ ...newFam, categoryId: v === "none" ? "" : v })}>
                      <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="none">No category</SelectItem>{categories.map((c) => <SelectItem key={c.genericProductCategoryId} value={String(c.genericProductCategoryId)}>{c.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                <div>
                  <Label className="text-xs">Attributes</Label>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {all.map((a) => {
                      const on = newAttrs.includes(a.attributeId)
                      return <button key={a.attributeId} type="button" onClick={() => setNewAttrs((x) => (on ? x.filter((y) => y !== a.attributeId) : [...x, a.attributeId]))}
                        className={cn("rounded-full border px-2.5 py-0.5 text-xs", on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 text-slate-700")}>{a.name}</button>
                    })}
                    {all.length === 0 ? <span className="text-xs text-slate-500">Add attributes first (Attributes button).</span> : null}
                  </div>
                </div>
              </div>
            )}
            <div>
              <Label className="text-xs">Products to group</Label>
              <div className="relative mt-1"><Search className="absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" /><Input className="h-8 pl-7" placeholder="Search name or SKU" value={q} onChange={(e) => setQ(e.target.value)} /></div>
              <div className="mt-1 max-h-[35vh] space-y-0.5 overflow-y-auto rounded-md border p-1">
                {shown.map((p) => (
                  <label key={p.genericProductId} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-slate-50">
                    <Checkbox checked={chosen.includes(p.genericProductId)} onCheckedChange={(c) => { setChosen((x) => (c ? [...x, p.genericProductId] : x.filter((y) => y !== p.genericProductId))); setPreview(null) }} />
                    <span className="min-w-0 flex-1 truncate text-sm">{p.productName}</span>
                    <span className="shrink-0 text-[11px] text-slate-500">{Number(p.currentStock ?? 0).toLocaleString()} {p.unitOfMeasure ?? ""}</span>
                  </label>
                ))}
                {shown.length === 0 ? <p className="p-2 text-xs text-slate-500">No single products match. Products already in a family are not listed.</p> : null}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-medium">Values for each product</div>
            {chosen.length === 0 || famAttrs.length === 0 ? (
              <p className="rounded-md border border-dashed p-6 text-center text-sm text-slate-500">Choose the family (or its attributes) and tick the products.</p>
            ) : (
              <div className="max-h-[55vh] space-y-2 overflow-y-auto">
                {chosen.map((id) => {
                  const p = products.find((x) => x.genericProductId === id)
                  const pr = preview?.find((x) => x.productId === id)
                  return (
                    <div key={id} className={cn("rounded-md border p-2", pr && pr.status !== "Ok" && "border-red-300 bg-red-50")}>
                      <div className="mb-1 flex items-center gap-2 text-sm font-medium">
                        {p?.productName}
                        <span className="text-[11px] font-normal text-slate-500">{p?.sku ?? ""} · {money(p?.sellingPrice)}</span>
                        {pr ? <Badge variant="outline" className={cn("ml-auto text-[10px]", pr.status === "Ok" ? "text-emerald-700" : "text-red-700")}>{pr.status === "Ok" ? `→ ${pr.label}` : pr.status}</Badge> : null}
                      </div>
                      {pr && pr.status !== "Ok" ? <p className="mb-1 text-[11px] text-red-700">{pr.message}</p> : null}
                      <ValueChooser single attributes={famAttrs} picks={picks[id] ?? emptyPicks()} onChange={(v) => { setPicks((x) => ({ ...x, [id]: v })); setPreview(null) }} />
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="outline" disabled={!ready || busy} onClick={() => run(false)}>Check</Button>
          <Button disabled={!ready || busy} onClick={() => run(true)}>
            {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}Group {chosen.length} {chosen.length === 1 ? "product" : "products"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
