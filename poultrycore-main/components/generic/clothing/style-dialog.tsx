"use client"

// Clothing -> Styles & sizes: the New / Edit style dialog (migration 528).
// One style ("Men's slim jeans") becomes one sellable item per size x colour. The owner picks
// the department, who it is for and the size scale, ticks the sizes, types the colours, and
// fills one price grid (with "fill all" helpers). Saving creates the missing variants as
// products (with their opening stock) and updates the prices of the ones that exist.

import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Loader2, Shirt, Wand2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import type { GenericProductCategory } from "@/lib/api/generic"
import {
  createClothingStyle, updateClothingStyle,
  type ClothingAcquisition, type ClothingDemographic, type ClothingDepartment, type ClothingGrade,
  type ClothingStockMode, type ClothingStyle, type StyleVariant,
} from "@/lib/api/generic-clothing"
import {
  ACQUISITION_MODES, DEMOGRAPHICS, DEPARTMENTS, GRADES, SIZE_SCALES, buildGrid, defaultSizeScale, parseColours,
  sizesFor, subtypesFor, unitFor, variantName,
} from "@/lib/generic/clothing"

type Cell = {
  key: string; genericProductId: number | null; size: string; colour: string | null
  sellingPrice: string; costPrice: string; minimumPrice: string; openingStock: string; barcode: string
  currentStock: number
}

const cellKey = (size: string, colour: string | null) => `${size.toLowerCase()}|${(colour ?? "").toLowerCase()}`

export function StyleDialog({ open, onOpenChange, style, stockMode, categories, onSaved }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** The style being edited, or null for a new one. */
  style: ClothingStyle | null
  stockMode: ClothingStockMode
  categories: GenericProductCategory[]
  onSaved: () => void
}) {
  const { toast } = useToast()
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState("")
  const [brand, setBrand] = useState("")
  const [department, setDepartment] = useState<ClothingDepartment>("Clothing")
  const [subtype, setSubtype] = useState("")
  const [demographic, setDemographic] = useState<ClothingDemographic | "">("")
  const [grade, setGrade] = useState<ClothingGrade>("New")
  const [acq, setAcq] = useState<ClothingAcquisition>("New")
  const [scale, setScale] = useState<string>("AdultLetter")
  const [categoryId, setCategoryId] = useState("")
  const [sizes, setSizes] = useState<string[]>([])
  const [extraSize, setExtraSize] = useState("")
  const [coloursText, setColoursText] = useState("")
  const [cells, setCells] = useState<Record<string, Cell>>({})
  const [fill, setFill] = useState({ sellingPrice: "", costPrice: "", minimumPrice: "", openingStock: "" })

  // Load the style (or a blank one) each time the dialog opens.
  useEffect(() => {
    if (!open) return
    const s = style
    setName(s?.styleName ?? ""); setBrand(s?.brand ?? "")
    setDepartment(s?.department ?? "Clothing"); setSubtype(s?.subtype ?? ""); setDemographic(s?.demographic ?? "")
    setGrade(s?.grade ?? (stockMode === "SecondHand" ? "A" : "New"))
    setAcq(s?.acquisitionMode ?? (stockMode === "SecondHand" ? "Loose" : "New"))
    setScale(s?.sizeScale ?? "AdultLetter")
    setCategoryId(s?.genericProductCategoryId ? String(s.genericProductCategoryId) : "")
    const vs = s?.variants ?? []
    const vSizes: string[] = []
    const vCols: string[] = []
    const cs: Record<string, Cell> = {}
    for (const v of vs) {
      const size = v.size ?? ""
      if (!vSizes.includes(size)) vSizes.push(size)
      if (v.colour && !vCols.some((c) => c.toLowerCase() === v.colour!.toLowerCase())) vCols.push(v.colour)
      cs[cellKey(size, v.colour ?? null)] = {
        key: cellKey(size, v.colour ?? null), genericProductId: v.genericProductId ?? null, size, colour: v.colour ?? null,
        sellingPrice: String(v.sellingPrice ?? 0), costPrice: String(v.costPrice ?? 0),
        minimumPrice: v.minimumPrice != null ? String(v.minimumPrice) : "", openingStock: "", barcode: v.barcode ?? "",
        currentStock: v.currentStock ?? 0,
      }
    }
    setSizes(vSizes); setColoursText(vCols.join(", ")); setCells(cs)
    setFill({ sellingPrice: "", costPrice: "", minimumPrice: "", openingStock: "" })
    setExtraSize("")
  }, [open, style, stockMode])

  const colours = useMemo(() => parseColours(coloursText), [coloursText])
  const grid = useMemo(() => buildGrid(sizes, colours), [sizes, colours])
  const scaleSizes = sizesFor(scale)
  const subtypes = subtypesFor(department)
  const unit = unitFor(department)

  const cellOf = (size: string, colour: string | null): Cell => cells[cellKey(size, colour)] ?? {
    key: cellKey(size, colour), genericProductId: null, size, colour,
    sellingPrice: "", costPrice: "", minimumPrice: "", openingStock: "", barcode: "", currentStock: 0,
  }
  const setCell = (size: string, colour: string | null, patch: Partial<Cell>) =>
    setCells((cs) => ({ ...cs, [cellKey(size, colour)]: { ...cellOf(size, colour), ...patch } }))

  const sizeHasItems = (s: string) => Object.values(cells).some((c) => c.size === s && !!c.genericProductId)
  const toggleSize = (s: string) => setSizes((ss) => (ss.includes(s) ? ss.filter((x) => x !== s) : [...ss, s]))
  const addExtraSize = () => {
    const s = extraSize.trim()
    if (s && !sizes.some((x) => x.toLowerCase() === s.toLowerCase())) setSizes((ss) => [...ss, s])
    setExtraSize("")
  }
  const changeDepartment = (d: ClothingDepartment) => {
    setDepartment(d); setSubtype("")
    const sc = defaultSizeScale(d, demographic || null)
    // A new scale: keep only the sizes that already have items.
    if (sc !== scale) { setScale(sc); setSizes((ss) => ss.filter(sizeHasItems)) }
  }
  const changeDemographic = (v: string) => {
    const demo = (v === "__none" ? "" : v) as ClothingDemographic | ""
    setDemographic(demo)
    setScale(defaultSizeScale(department, demo || null, subtype))
  }

  /** Fill every cell (or every NEW cell for opening stock) with the helper values that are typed. */
  const fillAll = () => {
    setCells((cs) => {
      const next = { ...cs }
      for (const g of grid) {
        const c = next[cellKey(g.size, g.colour)] ?? cellOf(g.size, g.colour)
        next[c.key] = {
          ...c,
          ...(fill.sellingPrice !== "" ? { sellingPrice: fill.sellingPrice } : {}),
          ...(fill.costPrice !== "" ? { costPrice: fill.costPrice } : {}),
          ...(fill.minimumPrice !== "" ? { minimumPrice: fill.minimumPrice } : {}),
          ...(fill.openingStock !== "" && !c.genericProductId ? { openingStock: fill.openingStock } : {}),
        }
      }
      return next
    })
  }

  const save = async () => {
    if (!name.trim()) return toast({ title: "Enter the style name", variant: "destructive" })
    if (grid.length === 0) return toast({ title: "Tick at least one size", description: "Pick “One size” for items that have no size.", variant: "destructive" })
    const bad = grid.find((g) => {
      const c = cellOf(g.size, g.colour)
      return [c.sellingPrice, c.costPrice, c.minimumPrice, c.openingStock].some((v) => v !== "" && (Number.isNaN(Number(v)) || Number(v) < 0))
    })
    if (bad) return toast({ title: "Check the grid", description: `${variantName(name, bad.size, bad.colour)}: numbers must be 0 or more.`, variant: "destructive" })
    const noPrice = grid.filter((g) => !(Number(cellOf(g.size, g.colour).sellingPrice) > 0))
    if (noPrice.length) return toast({ title: "Every size needs a selling price", description: `${noPrice.length} cell(s) have no price. Use “Fill all” to set one price for all.`, variant: "destructive" })

    const variants: StyleVariant[] = grid.map((g) => {
      const c = cellOf(g.size, g.colour)
      return {
        genericProductId: c.genericProductId, size: g.size, colour: g.colour,
        sellingPrice: Number(c.sellingPrice) || 0, costPrice: Number(c.costPrice) || 0,
        minimumPrice: c.minimumPrice === "" ? null : Number(c.minimumPrice),
        openingStock: c.genericProductId ? undefined : Number(c.openingStock) || 0,
        barcode: c.barcode.trim() || null,
      }
    })
    const input = {
      styleName: name.trim(), department, subtype: subtype.trim() || null, demographic: demographic || null,
      grade, acquisitionMode: acq, sizeScale: scale || null, brand: brand.trim() || null,
      genericProductCategoryId: categoryId ? Number(categoryId) : null, unit, variants,
    }
    setSaving(true)
    try {
      if (style) await updateClothingStyle(style.genericClothingStyleId, input)
      else await createClothingStyle(input)
      const added = variants.filter((v) => !v.genericProductId).length
      toast({ title: style ? "Style saved" : "Style created", description: `${variants.length} size/colour item(s)${added ? `, ${added} new` : ""}.` })
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast({ title: "Could not save the style", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  const grades = stockMode === "New" ? GRADES.filter((g) => g.value === "New") : GRADES
  const sources = stockMode === "New" ? ACQUISITION_MODES.filter((a) => a.value === "New" || a.value === "Pack")
    : stockMode === "SecondHand" ? ACQUISITION_MODES.filter((a) => a.value !== "New") : ACQUISITION_MODES
  const extraSizes = sizes.filter((s) => !scaleSizes.includes(s))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Shirt className="h-5 w-5 text-indigo-600" /> {style ? `Edit style: ${style.styleName}` : "New style"}</DialogTitle>
          <DialogDescription>
            One style in many sizes and colours. Each size × colour becomes its own item with its own stock,
            price and barcode, so the till, purchases and reports can tell a size 32 from a size 34.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2"><Label className="text-xs">Style name *</Label>
            <Input value={name} maxLength={150} placeholder="e.g. Men's slim jeans, Ladies Ankara gown, Kids school sandals" onChange={(e) => setName(e.target.value)} /></div>
          <div><Label className="text-xs">Brand / label</Label>
            <Input value={brand} maxLength={100} placeholder="e.g. Levi's, Bata, local tailor" onChange={(e) => setBrand(e.target.value)} /></div>
          <div><Label className="text-xs">Department *</Label>
            <Select value={department} onValueChange={(v) => changeDepartment(v as ClothingDepartment)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{DEPARTMENTS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
            </Select></div>
          <div><Label className="text-xs">Type of item</Label>
            <Select value={subtype || "__none"} onValueChange={(v) => { const s = v === "__none" ? "" : v; setSubtype(s); setScale(defaultSizeScale(department, demographic || null, s)) }}>
              <SelectTrigger><SelectValue placeholder="Shirts, jeans, sneakers…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">—</SelectItem>
                {subtypes.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                {subtype && !subtypes.includes(subtype) && <SelectItem value={subtype}>{subtype}</SelectItem>}
              </SelectContent>
            </Select></div>
          <div><Label className="text-xs">Who it is for</Label>
            <Select value={demographic || "__none"} onValueChange={changeDemographic}>
              <SelectTrigger><SelectValue placeholder="Men, women, kids…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">—</SelectItem>
                {DEMOGRAPHICS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
              </SelectContent>
            </Select></div>
          <div><Label className="text-xs">Grade / condition *</Label>
            <Select value={grade} onValueChange={(v) => setGrade(v as ClothingGrade)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{grades.map((g) => <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>)}</SelectContent>
            </Select></div>
          <div><Label className="text-xs">How it was bought *</Label>
            <Select value={acq} onValueChange={(v) => setAcq(v as ClothingAcquisition)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{sources.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}</SelectContent>
            </Select></div>
          <div><Label className="text-xs">Category</Label>
            <Select value={categoryId || "__none"} onValueChange={(v) => setCategoryId(v === "__none" ? "" : v)}>
              <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">—</SelectItem>
                {categories.filter((c) => c.isActive !== false).map((c) => <SelectItem key={c.genericProductCategoryId} value={String(c.genericProductCategoryId)}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select></div>
        </div>

        <div className="rounded-md border p-3 space-y-2">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-56"><Label className="text-xs">Size scale</Label>
              <Select value={scale} onValueChange={setScale}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{SIZE_SCALES.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="flex gap-1">
              <Button type="button" variant="outline" size="sm" onClick={() => setSizes((ss) => [...ss, ...scaleSizes.filter((s) => !ss.includes(s))])}>Tick all</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setSizes((ss) => ss.filter(sizeHasItems))}>Clear</Button>
            </div>
            <div className="flex items-end gap-1">
              <div><Label className="text-xs">Another size</Label>
                <Input className="h-9 w-32" value={extraSize} maxLength={30} placeholder="e.g. 42/44" onChange={(e) => setExtraSize(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addExtraSize() } }} /></div>
              <Button type="button" variant="outline" size="sm" onClick={addExtraSize}>Add</Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[...scaleSizes, ...extraSizes].map((s) => {
              const on = sizes.includes(s)
              const locked = sizeHasItems(s)
              return (
                <button key={s} type="button" disabled={locked && on} onClick={() => toggleSize(s)}
                  title={locked ? "This size already has items; remove them in Products & Services" : undefined}
                  className={`rounded-full border px-3 py-1 text-sm transition ${on ? "border-indigo-600 bg-indigo-600 text-white" : "bg-white text-slate-700 hover:border-indigo-400"} disabled:opacity-80`}>
                  {s}
                </button>
              )
            })}
          </div>
          <div><Label className="text-xs">Colours (separate with commas; leave empty for one colour)</Label>
            <Input value={coloursText} maxLength={400} placeholder="e.g. Blue, Black, Light blue" onChange={(e) => setColoursText(e.target.value)} /></div>
        </div>

        {grid.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-2">
              <span className="text-xs font-medium text-slate-600 mr-1 self-center">Fill all {grid.length} cells:</span>
              <div><Label className="text-[11px]">Selling price</Label><NumberInput className="h-8 w-24" min="0" step="0.01" value={fill.sellingPrice} onChange={(e) => setFill((f) => ({ ...f, sellingPrice: e.target.value }))} /></div>
              <div><Label className="text-[11px]">Cost price</Label><NumberInput className="h-8 w-24" min="0" step="0.01" value={fill.costPrice} onChange={(e) => setFill((f) => ({ ...f, costPrice: e.target.value }))} /></div>
              <div><Label className="text-[11px]">Lowest price</Label><NumberInput className="h-8 w-24" min="0" step="0.01" value={fill.minimumPrice} onChange={(e) => setFill((f) => ({ ...f, minimumPrice: e.target.value }))} /></div>
              <div><Label className="text-[11px]">Opening stock ({unit}s)</Label><NumberInput className="h-8 w-24" min="0" step="1" value={fill.openingStock} onChange={(e) => setFill((f) => ({ ...f, openingStock: e.target.value }))} /></div>
              <Button type="button" size="sm" variant="outline" onClick={fillAll}><Wand2 className="h-3.5 w-3.5 mr-1" /> Fill</Button>
            </div>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-2 py-1.5 text-left">Size</th>
                    <th className="px-2 py-1.5 text-left">Colour</th>
                    <th className="px-2 py-1.5 text-right">Selling price *</th>
                    <th className="px-2 py-1.5 text-right">Cost price</th>
                    <th className="px-2 py-1.5 text-right">Lowest price</th>
                    <th className="px-2 py-1.5 text-right">Opening stock</th>
                    <th className="px-2 py-1.5 text-left">Barcode</th>
                  </tr>
                </thead>
                <tbody>
                  {grid.map((g) => {
                    const c = cellOf(g.size, g.colour)
                    return (
                      <tr key={c.key} className="border-t">
                        <td className="px-2 py-1 font-medium whitespace-nowrap">{g.size}</td>
                        <td className="px-2 py-1 whitespace-nowrap">{g.colour ?? "—"}</td>
                        <td className="px-2 py-1"><NumberInput className="h-8 w-24 ml-auto text-right" min="0" step="0.01" value={c.sellingPrice} onChange={(e) => setCell(g.size, g.colour, { sellingPrice: e.target.value })} /></td>
                        <td className="px-2 py-1"><NumberInput className="h-8 w-24 ml-auto text-right" min="0" step="0.01" value={c.costPrice} onChange={(e) => setCell(g.size, g.colour, { costPrice: e.target.value })} /></td>
                        <td className="px-2 py-1"><NumberInput className="h-8 w-24 ml-auto text-right" min="0" step="0.01" value={c.minimumPrice} onChange={(e) => setCell(g.size, g.colour, { minimumPrice: e.target.value })} /></td>
                        <td className="px-2 py-1 text-right">
                          {c.genericProductId
                            ? <span className="text-xs text-slate-500" title="Stock now moves through purchases, sales and bale opening">in stock {c.currentStock}</span>
                            : <NumberInput className="h-8 w-20 ml-auto text-right" min="0" step="1" value={c.openingStock} onChange={(e) => setCell(g.size, g.colour, { openingStock: e.target.value })} />}
                        </td>
                        <td className="px-2 py-1"><Input className="h-8 w-36" value={c.barcode} maxLength={60} placeholder="Scan" onChange={(e) => setCell(g.size, g.colour, { barcode: e.target.value })} /></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              Stock is counted in {unit}s. Opening stock is for stock already on your shelf; new stock you buy goes
              on a purchase (Inventory &amp; Purchases) and second-hand pieces come in when you open a bale.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving} className="bg-indigo-600 hover:bg-indigo-700">
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} {style ? "Save style" : `Create ${grid.length || ""} item${grid.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
