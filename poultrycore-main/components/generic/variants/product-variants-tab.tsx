"use client"

// 721: Products page → "With variants". One row per product family (variant
// count, stock, price range, low / out of stock), expandable to its variants.
// Stock is only added up when every variant uses the same unit. From here:
// new family, group existing products, attributes, Manage Variants, CSV export
// and CSV import of variants.
import * as React from "react"
import { ChevronDown, ChevronRight, Download, Layers, Loader2, Plus, Search, Settings2, Tags, Upload, Combine } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import type { GenericProduct, GenericProductCategory, GenericUnitOfMeasure } from "@/lib/api/generic"
import { genericVariantsApi, sameUnit, type FamilySummary } from "@/lib/api/generic-variants"
import { downloadCsv } from "@/lib/utils/download-csv"
import { loadVariantMap, useVariantMap } from "@/components/generic/variant-product-picker"
import { AttributesDialog } from "./attributes-dialog"
import { FamilyWizard } from "./family-wizard"
import { GroupProductsDialog } from "./group-products-dialog"
import { ManageVariantsDialog } from "./manage-variants-dialog"
import { VariantImportDialog } from "./variant-import-dialog"
import { errText, money } from "./variant-shared"

export function ProductVariantsTab({ products, categories, units, canCreate, canEdit, canDelete, onProductsChanged, onEditProduct, convertRequest, onConvertHandled, newRequest, onNewHandled }: {
  products: GenericProduct[]
  categories: GenericProductCategory[]
  units: GenericUnitOfMeasure[]
  canCreate: boolean
  canEdit: boolean
  canDelete: boolean
  onProductsChanged: () => void
  onEditProduct?: (productId: number) => void
  /** a simple product to give variants (from the product list) */
  convertRequest?: number | null
  onConvertHandled?: () => void
  /** open the new-family wizard */
  newRequest?: number
  onNewHandled?: () => void
}) {
  const { toast } = useToast()
  const [families, setFamilies] = React.useState<FamilySummary[]>([])
  const [loading, setLoading] = React.useState(true)
  const [q, setQ] = React.useState("")
  const [showArchived, setShowArchived] = React.useState(false)
  const [expanded, setExpanded] = React.useState<number[]>([])
  const [manage, setManage] = React.useState<number | null>(null)
  const [wizard, setWizard] = React.useState(false)
  const [group, setGroup] = React.useState<{ open: boolean; start: number | null }>({ open: false, start: null })
  const [attrs, setAttrs] = React.useState(false)
  const [importOpen, setImportOpen] = React.useState(false)
  const baseMap = useVariantMap()
  const [map, setMap] = React.useState(baseMap)
  React.useEffect(() => setMap(baseMap), [baseMap])

  const load = React.useCallback(async () => {
    setLoading(true)
    try {
      const [f, m] = await Promise.all([genericVariantsApi.families(), loadVariantMap(true)])
      setFamilies(f); setMap(m)
    } catch (e) { toast({ title: "Could not load product families", description: errText(e), variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  React.useEffect(() => { load() }, [load])

  React.useEffect(() => { if (convertRequest) { setGroup({ open: true, start: convertRequest }); onConvertHandled?.() } }, [convertRequest, onConvertHandled])
  React.useEffect(() => { if (newRequest) { setWizard(true); onNewHandled?.() } }, [newRequest, onNewHandled])

  const changed = async () => { await load(); onProductsChanged() }

  const variantsOf = (fid: number) => products
    .filter((p) => map.get(p.genericProductId)?.familyId === fid)
    .map((p) => ({ p, v: map.get(p.genericProductId)! }))
    .sort((a, b) => a.v.label.localeCompare(b.v.label, undefined, { numeric: true }))

  const term = q.trim().toLowerCase()
  const shown = families.filter((f) => (showArchived || f.status === "Active") && (!term
    || f.name.toLowerCase().includes(term) || (f.brand ?? "").toLowerCase().includes(term)
    || variantsOf(f.familyId).some(({ p, v }) => `${v.label} ${p.sku ?? ""} ${p.barcode ?? ""}`.toLowerCase().includes(term))))

  const exportCsv = () => {
    const attrNames = Array.from(new Set(families.flatMap((f) => f.attributes.map((a) => a.name))))
    const rows: (string | number | null | undefined)[][] = []
    for (const f of families) for (const { p, v } of variantsOf(f.familyId)) {
      rows.push([f.name, f.brand, f.categoryName, ...attrNames.map((n) => v.values.find((x) => x.attribute === n)?.label ?? ""),
        p.productName, p.sku, p.barcode, p.unitOfMeasure, p.costPrice, p.sellingPrice, p.minimumStockAlert, p.currentStock,
        p.trackingMethod ?? "Quantity", p.isActive === false ? "Archived" : "Active"])
    }
    downloadCsv("product-variants", ["Family", "Brand", "Category", ...attrNames, "Product name", "SKU", "Barcode", "Unit", "Cost price", "Selling price", "Reorder level", "Stock", "Tracking", "Status"], rows)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-2 shadow-sm">
        <div className="relative min-w-[14rem] flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="h-9 pl-8" placeholder="Search families, sizes, colours, SKUs…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Archived
        </label>
        {canCreate ? <Button size="sm" onClick={() => setWizard(true)}><Plus className="mr-1 h-4 w-4" />New product with variants</Button> : null}
        {canEdit ? <Button size="sm" variant="outline" onClick={() => setGroup({ open: true, start: null })}><Combine className="mr-1 h-4 w-4" />Group existing products</Button> : null}
        <Button size="sm" variant="outline" onClick={() => setAttrs(true)}><Tags className="mr-1 h-4 w-4" />Attributes</Button>
        {canCreate ? <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="mr-1 h-4 w-4" />Import</Button> : null}
        <Button size="sm" variant="outline" onClick={exportCsv} disabled={!families.length}><Download className="mr-1 h-4 w-4" />Export</Button>
      </div>

      <div className="rounded-lg border bg-white shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8"></TableHead>
              <TableHead>Product</TableHead>
              <TableHead>Varies by</TableHead>
              <TableHead className="text-right">Variants</TableHead>
              <TableHead className="text-right">Stock</TableHead>
              <TableHead className="text-right">Price</TableHead>
              <TableHead>Alerts</TableHead>
              <TableHead className="w-10"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && families.length === 0 ? (
              <TableRow><TableCell colSpan={8} className="py-8 text-center text-sm text-slate-500"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading…</TableCell></TableRow>
            ) : null}
            {!loading && shown.length === 0 ? (
              <TableRow><TableCell colSpan={8} className="py-10 text-center text-sm text-slate-500">
                {families.length === 0 ? "No products with variants yet. Use “New product with variants” for a product sold in several sizes, colours or volumes." : "Nothing matches."}
              </TableCell></TableRow>
            ) : null}
            {shown.map((f) => {
              const open = expanded.includes(f.familyId)
              const vs = variantsOf(f.familyId)
              const unit = sameUnit(f.units)
              return (
                <React.Fragment key={f.familyId}>
                  <TableRow className={cn("cursor-pointer hover:bg-slate-50", f.status === "Archived" && "opacity-60")}
                    onClick={() => setExpanded((x) => (open ? x.filter((y) => y !== f.familyId) : [...x, f.familyId]))}>
                    <TableCell className="py-2">{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</TableCell>
                    <TableCell className="py-2">
                      <div className="flex items-center gap-1.5 font-medium"><Layers className="h-3.5 w-3.5 text-blue-600" />{f.name}
                        {f.status === "Archived" ? <Badge variant="secondary" className="text-[10px]">Archived</Badge> : null}</div>
                      <div className="text-[11px] text-slate-500">{[f.brand, f.categoryName].filter(Boolean).join(" · ")}</div>
                    </TableCell>
                    <TableCell className="py-2 text-xs">{f.attributes.filter((a) => a.isVariant).map((a) => a.name).join(" × ")}</TableCell>
                    <TableCell className="py-2 text-right text-sm">{f.activeCount}{f.variantCount > f.activeCount ? <span className="text-[11px] text-slate-500"> (+{f.variantCount - f.activeCount} archived)</span> : null}</TableCell>
                    <TableCell className="py-2 text-right text-sm">
                      {unit === false ? <span className="text-xs text-slate-500" title={f.units.join(", ")}>mixed units</span> : `${Number(f.stock ?? 0).toLocaleString()} ${unit ?? ""}`}
                    </TableCell>
                    <TableCell className="py-2 text-right text-sm">{f.minPrice == null ? "—" : f.minPrice === f.maxPrice ? money(f.minPrice) : `${money(f.minPrice)} – ${money(f.maxPrice)}`}</TableCell>
                    <TableCell className="py-2">
                      <div className="flex flex-wrap gap-1">
                        {f.outOfStockCount ? <Badge variant="outline" className="border-red-300 text-[10px] text-red-700">{f.outOfStockCount} out of stock</Badge> : null}
                        {f.lowStockCount ? <Badge variant="outline" className="border-amber-300 text-[10px] text-amber-800">{f.lowStockCount} low</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="py-2" onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="outline" className="h-7" onClick={() => setManage(f.familyId)}><Settings2 className="mr-1 h-3.5 w-3.5" />Manage</Button>
                    </TableCell>
                  </TableRow>
                  {open ? vs.map(({ p, v }) => {
                    const low = (p.currentStock ?? 0) <= (p.minimumStockAlert ?? 0) && (p.minimumStockAlert ?? 0) > 0
                    return (
                      <TableRow key={p.genericProductId} className={cn("bg-slate-50/60", p.isActive === false && "opacity-60")}>
                        <TableCell />
                        <TableCell className="py-1.5 pl-6 text-sm" colSpan={2}>
                          <span className="font-medium">{v.label}</span>
                          <span className="ml-2 text-[11px] text-slate-500">{p.sku ?? ""}</span>
                          {p.isActive === false ? <Badge variant="secondary" className="ml-2 text-[10px]">Archived</Badge> : null}
                          {v.salesBlocked ? <Badge variant="outline" className="ml-1 text-[10px] text-amber-800">Not sold</Badge> : null}
                          {v.purchaseBlocked && p.isActive !== false ? <Badge variant="outline" className="ml-1 text-[10px] text-amber-800">Not bought</Badge> : null}
                        </TableCell>
                        <TableCell className="py-1.5 text-right text-[11px] text-slate-500">{p.trackingMethod && p.trackingMethod !== "Quantity" ? (p.trackingMethod === "Serial" ? "serial no." : "batches") : ""}</TableCell>
                        <TableCell className={cn("py-1.5 text-right text-sm", (p.currentStock ?? 0) <= 0 ? "text-red-600" : low ? "text-amber-700" : "")}>
                          {Number(p.currentStock ?? 0).toLocaleString()} {p.unitOfMeasure ?? ""}
                        </TableCell>
                        <TableCell className="py-1.5 text-right text-sm">{money(p.sellingPrice)}</TableCell>
                        <TableCell className="py-1.5 text-[11px] text-slate-500">{low ? <span className="text-amber-700">at or below reorder {p.minimumStockAlert}</span> : null}</TableCell>
                        <TableCell />
                      </TableRow>
                    )
                  }) : null}
                </React.Fragment>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <FamilyWizard open={wizard} onOpenChange={setWizard} categories={categories} units={units}
        onCreated={async (id) => { await changed(); setManage(id) }} />
      <GroupProductsDialog open={group.open} onOpenChange={(o) => setGroup((g) => ({ ...g, open: o }))} startWith={group.start}
        products={products} families={families} categories={categories} variantMap={map}
        onDone={async (id) => { await changed(); setManage(id) }} />
      <AttributesDialog open={attrs} onOpenChange={setAttrs} canEdit={canEdit || canCreate} onChanged={load} />
      <ManageVariantsDialog familyId={manage} onOpenChange={(o) => !o && setManage(null)} families={families}
        categories={categories} units={units} canEdit={canEdit} canDelete={canDelete} onChanged={changed} onEditProduct={onEditProduct} />
      <VariantImportDialog open={importOpen} onOpenChange={setImportOpen} families={families} onDone={changed} />
    </div>
  )
}
