"use client"

// 721: Manage Variants for one product family: the variant list, adding more,
// each variant's own-vs-family settings, family defaults with an impact preview
// (nothing changes until it is applied), archive / stop, move and ungroup, and
// the history.
import * as React from "react"
import {
  Archive, ArrowRightLeft, Ban, CheckCircle2, History, Layers, Link2, Link2Off, Loader2, MoreHorizontal, Pencil, Plus, RotateCcw, Save, Settings2, Trash2, Unlink,
} from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import type { GenericProductCategory, GenericUnitOfMeasure } from "@/lib/api/generic"
import { unitNameOptions } from "@/lib/generic/unit-options"
import {
  FIELD_LABELS, INHERITABLE_FIELDS, genericVariantsApi,
  type Attribute, type DefaultsResult, type Family, type FamilyDefaults, type FamilySummary, type GenerateRow, type InheritField, type StatusResult, type Variant,
} from "@/lib/api/generic-variants"
import {
  ConfigureTable, TaxEditor, TRACKING_OPTIONS, ValueChooser, buildCombos, emptyPicks, errText, mergeRows, money, newKey, previewByKey,
  singleValues, taxText, toCombo, type ConfigRow, type PickState,
} from "./variant-shared"

const COSTING = [{ value: "DEFAULT", label: "Company method" }, { value: "FIFO", label: "FIFO" }, { value: "LIFO", label: "LIFO" }, { value: "HIFO", label: "HIFO" }]
const RECOGNITION = [{ value: "DEFAULT", label: "Company setting" }, { value: "EXPENSE_AT_PURCHASE", label: "Expensed when bought" }, { value: "DEFERRED", label: "Expensed when sold or used" }]
const RECOVER = [
  { value: "CompanyDefault", label: "Company default" }, { value: "FullyRecoverable", label: "Fully recoverable" },
  { value: "NonRecoverable", label: "Not recoverable" }, { value: "PartiallyRecoverable", label: "Partly recoverable" },
]

/** Plain words for a field's value. */
function show(field: InheritField, v: unknown, cats: GenericProductCategory[]): string {
  if (v == null || v === "") return "—"
  switch (field) {
    case "costPrice": case "sellingPrice": return money(Number(v))
    case "reorderLevel": return String(Number(v))
    case "category": return cats.find((c) => c.genericProductCategoryId === Number(v))?.name ?? `#${v}`
    case "tracking": return TRACKING_OPTIONS.find((t) => t.value === v)?.label ?? String(v)
    case "costing": return COSTING.find((t) => t.value === v)?.label ?? String(v)
    case "recognition": return RECOGNITION.find((t) => t.value === v)?.label ?? String(v)
    case "salesTax": case "purchaseTax": return taxText(v as never)
    case "recoverability": {
      const r = v as { mode: string; percent?: number }
      return `${RECOVER.find((x) => x.value === r.mode)?.label ?? r.mode}${r.mode === "PartiallyRecoverable" ? ` ${r.percent ?? 0}%` : ""}`
    }
    case "image": return "picture set"
    default: return String(v)
  }
}

function variantValue(v: Variant, f: InheritField): unknown {
  switch (f) {
    case "name": return v.name
    case "category": return v.categoryId
    case "description": return v.description
    case "image": return v.imageUrl
    case "costPrice": return v.costPrice
    case "sellingPrice": return v.sellingPrice
    case "reorderLevel": return v.reorderLevel
    case "unit": return v.unit
    case "tracking": return v.tracking
    case "costing": return v.costing
    case "recognition": return v.recognition
    case "salesTax": return v.salesTax
    case "purchaseTax": return v.purchaseTax
    case "recoverability": return v.recoverability
  }
}

/** One field's editor (own value). */
function FieldEditor({ field, value, onChange, cats, units }: {
  field: InheritField; value: unknown; onChange: (v: unknown) => void; cats: GenericProductCategory[]; units: GenericUnitOfMeasure[]
}) {
  const sel = (opts: { value: string; label: string }[]) => (
    <Select value={String(value ?? opts[0].value)} onValueChange={onChange}>
      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
      <SelectContent>{opts.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  )
  switch (field) {
    case "costPrice": case "sellingPrice": case "reorderLevel":
      return <NumberInput className="h-8 text-right text-xs" min="0" step="0.01" value={value == null ? "" : Number(value)} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />
    case "category":
      return sel([{ value: "", label: "No category" }, ...cats.map((c) => ({ value: String(c.genericProductCategoryId), label: c.name }))].map((o) => ({ ...o, value: o.value || "none" })))
    case "unit":
      return sel([{ value: "", label: "Not set" }, ...unitNameOptions(units, value === "none" ? null : (value as string | null)).map((u) => ({ value: u, label: u }))].map((o) => ({ ...o, value: o.value || "none" })))
    case "tracking": return sel(TRACKING_OPTIONS)
    case "costing": return sel(COSTING)
    case "recognition": return sel(RECOGNITION)
    case "salesTax": case "purchaseTax": return <TaxEditor value={value as never} onChange={onChange} />
    case "recoverability": {
      const r = (value as { mode: string; percent?: number } | null) ?? { mode: "CompanyDefault" }
      return (
        <div className="flex gap-1">
          <Select value={r.mode} onValueChange={(m) => onChange(m === "PartiallyRecoverable" ? { mode: m, percent: r.percent ?? 50 } : { mode: m })}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{RECOVER.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
          </Select>
          {r.mode === "PartiallyRecoverable" ? <NumberInput className="h-8 w-16 text-right text-xs" min="0" max="100" value={r.percent ?? 0} onChange={(e) => onChange({ mode: r.mode, percent: Number(e.target.value) || 0 })} /> : null}
        </div>
      )
    }
    case "description": return <Textarea rows={2} className="text-xs" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />
    default: return <Input className="h-8 text-xs" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />
  }
}

/** Fix the select sentinels ("none") before sending. */
const clean = (f: InheritField, v: unknown) =>
  f === "category" ? (v === "none" || v === "" || v == null ? null : Number(v)) : f === "unit" ? (v === "none" ? null : v) : v

// ---- variant settings (own vs family, per field) ----------------------------------------------
function VariantSettings({ variant, cats, units, canEdit, onSaved }: {
  variant: Variant; cats: GenericProductCategory[]; units: GenericUnitOfMeasure[]; canEdit: boolean; onSaved: (v: Variant) => void
}) {
  const { toast } = useToast()
  const [vals, setVals] = React.useState<Record<string, unknown>>({})
  const [busy, setBusy] = React.useState<string | null>(null)
  React.useEffect(() => { setVals({}) }, [variant.productId])
  const apply = async (f: InheritField, mode: "Inherit" | "Own") => {
    setBusy(f)
    try {
      const v = await genericVariantsApi.setField(variant.productId, f, mode, mode === "Own" ? clean(f, vals[f] ?? variantValue(variant, f)) : undefined)
      onSaved(v)
      setVals((x) => { const y = { ...x }; delete y[f]; return y })
      toast({ title: mode === "Inherit" ? `${FIELD_LABELS[f]} now follows the family` : `${FIELD_LABELS[f]} saved for this variant` })
    } catch (e) {
      toast({ title: "Not changed", description: errText(e), variant: "destructive" })
    } finally { setBusy(null) }
  }
  return (
    <div className="max-h-[50vh] overflow-y-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow><TableHead>Setting</TableHead><TableHead>Now</TableHead><TableHead>Comes from</TableHead><TableHead className="w-[260px]">Change</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          {INHERITABLE_FIELDS.map((f) => {
            const inherits = variant.inherits.includes(f)
            const edited = f in vals
            return (
              <TableRow key={f}>
                <TableCell className="py-1.5 text-sm">{FIELD_LABELS[f]}</TableCell>
                <TableCell className="py-1.5 text-sm">{show(f, variantValue(variant, f), cats)}</TableCell>
                <TableCell className="py-1.5">
                  {inherits ? <Badge variant="outline" className="border-blue-300 text-[10px] text-blue-700"><Link2 className="mr-0.5 h-3 w-3" />Family</Badge>
                    : <Badge variant="outline" className="border-amber-300 text-[10px] text-amber-800"><Link2Off className="mr-0.5 h-3 w-3" />Its own</Badge>}
                </TableCell>
                <TableCell className="py-1.5">
                  {canEdit ? (
                    <div className="flex items-center gap-1">
                      {f !== "image" ? (
                        <div className="min-w-0 flex-1">
                          <FieldEditor field={f} cats={cats} units={units}
                            value={edited ? vals[f] : f === "category" ? (variant.categoryId == null ? "none" : String(variant.categoryId)) : f === "unit" ? (variant.unit ?? "none") : variantValue(variant, f)}
                            onChange={(v) => setVals((x) => ({ ...x, [f]: v }))} />
                        </div>
                      ) : <span className="flex-1 text-[11px] text-slate-500">Change the picture in the product editor</span>}
                      {edited ? (
                        <Button size="sm" className="h-8 px-2 text-xs" disabled={busy === f} onClick={() => apply(f, "Own")}>
                          {busy === f ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                        </Button>
                      ) : null}
                      {!inherits ? (
                        <Button size="sm" variant="outline" className="h-8 px-2 text-xs" disabled={busy === f} title="Follow the family again" onClick={() => apply(f, "Inherit")}>
                          <Link2 className="h-3 w-3" />
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      <p className="p-2 text-[11px] text-slate-500">
        “Family” settings follow the family when it changes. Saving a value here makes it this variant&apos;s own; the link button makes it follow the family again.
        A tracking method or unit cannot change while the variant holds stock or has been bought or sold.
      </p>
    </div>
  )
}

function askTitle(d?: { isActive?: boolean; purchaseBlocked?: boolean; salesBlocked?: boolean }): string {
  if (!d) return ""
  if (d.isActive === false) return "Archive this variant?"
  if (d.isActive === true) return "Bring this variant back?"
  if (d.salesBlocked !== undefined) return d.salesBlocked ? "Stop selling this variant?" : "Allow selling it again?"
  return d.purchaseBlocked ? "Stop buying this variant?" : "Allow buying it again?"
}

// ---- the dialog --------------------------------------------------------------------------------------
export function ManageVariantsDialog({ familyId, onOpenChange, families, categories, units, canEdit, canDelete, onChanged, onEditProduct }: {
  familyId: number | null
  onOpenChange: (o: boolean) => void
  families: FamilySummary[]
  categories: GenericProductCategory[]
  units: GenericUnitOfMeasure[]
  canEdit: boolean
  canDelete: boolean
  onChanged: () => void
  /** open the normal product editor (SKU, barcode, picture, notes) */
  onEditProduct?: (productId: number) => void
}) {
  const { toast } = useToast()
  const open = familyId != null
  const [fam, setFam] = React.useState<Family | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [tab, setTab] = React.useState("variants")
  const [settingsFor, setSettingsFor] = React.useState<number | null>(null)
  const [showArchived, setShowArchived] = React.useState(false)

  const load = React.useCallback(async () => {
    if (familyId == null) return
    setLoading(true)
    try { setFam(await genericVariantsApi.family(familyId)) }
    catch (e) { toast({ title: "Could not load the family", description: errText(e), variant: "destructive" }) }
    finally { setLoading(false) }
  }, [familyId, toast])
  React.useEffect(() => { if (open) { setTab("variants"); setSettingsFor(null); load() } else setFam(null) }, [open, load])

  const changed = async () => { await load(); onChanged() }

  // ---- status (archive / stop) with a preview note ----
  const [statusAsk, setStatusAsk] = React.useState<{ v: Variant; data: { isActive?: boolean; purchaseBlocked?: boolean; salesBlocked?: boolean }; r: StatusResult; title: string } | null>(null)
  const askStatus = async (v: Variant, data: { isActive?: boolean; purchaseBlocked?: boolean; salesBlocked?: boolean }, title: string) => {
    try { setStatusAsk({ v, data, r: await genericVariantsApi.setStatus(v.productId, data, true), title }) }
    catch (e) { toast({ title: "Not changed", description: errText(e), variant: "destructive" }) }
  }
  const doStatus = async () => {
    if (!statusAsk) return
    try { await genericVariantsApi.setStatus(statusAsk.v.productId, statusAsk.data, false); toast({ title: statusAsk.title }); setStatusAsk(null); await changed() }
    catch (e) { toast({ title: "Not changed", description: errText(e), variant: "destructive" }) }
  }

  // ---- move / change values ----
  const [moveFor, setMoveFor] = React.useState<{ v: Variant; mode: "move" | "values" } | null>(null)
  const [moveTo, setMoveTo] = React.useState<number | null>(null)
  const [moveFam, setMoveFam] = React.useState<Family | null>(null)
  const [movePicks, setMovePicks] = React.useState<PickState>(emptyPicks())
  React.useEffect(() => {
    if (!moveFor) return
    const target = moveFor.mode === "values" ? familyId : moveTo
    if (!target) { setMoveFam(null); return }
    if (target === familyId && fam) { setMoveFam(fam); return }
    genericVariantsApi.family(target).then(setMoveFam).catch(() => setMoveFam(null))
  }, [moveFor, moveTo, familyId, fam])
  const openMove = (v: Variant, mode: "move" | "values") => {
    setMoveFor({ v, mode }); setMoveTo(null)
    setMovePicks(mode === "values"
      ? { ids: Object.fromEntries(v.values.map((x) => [x.attributeId, [x.valueId]])), labels: {} }
      : emptyPicks())
  }
  const doMove = async () => {
    if (!moveFor || !moveFam) return
    const values = singleValues(moveFam.attributes as unknown as Attribute[], movePicks)
    try {
      if (moveFor.mode === "values") await genericVariantsApi.setValues(moveFor.v.productId, values)
      else await genericVariantsApi.move(moveFor.v.productId, moveFam.familyId, values)
      toast({ title: moveFor.mode === "values" ? "Values changed" : `Moved to ${moveFam.name}` })
      setMoveFor(null)
      await changed()
    } catch (e) { toast({ title: "Not changed", description: errText(e), variant: "destructive" }) }
  }
  const ungroup = async (v: Variant) => {
    if (!window.confirm(`Take “${v.name}” out of ${fam?.name}? It stays a normal product with its stock, prices and history.`)) return
    try { await genericVariantsApi.ungroup(v.productId); toast({ title: `${v.name} is now a single product` }); await changed() }
    catch (e) { toast({ title: "Not changed", description: errText(e), variant: "destructive" }) }
  }

  const variants = (fam?.variants ?? []).filter((v) => showArchived || v.isActive)
  const archivedCount = (fam?.variants ?? []).filter((v) => !v.isActive).length
  const sv = settingsFor ? fam?.variants.find((v) => v.productId === settingsFor) : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-4 w-4" />{fam?.name ?? "Product family"}
            {fam?.status === "Archived" ? <Badge variant="secondary">Archived</Badge> : null}</DialogTitle>
          <DialogDescription>{fam ? `${fam.variants.length} variants · ${fam.attributes.map((a) => a.name).join(", ")}${fam.brand ? ` · ${fam.brand}` : ""}` : "Loading…"}</DialogDescription>
        </DialogHeader>
        {loading && !fam ? <div className="flex items-center gap-2 py-10 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div> : null}
        {fam ? (
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="variants">Variants</TabsTrigger>
              {canEdit ? <TabsTrigger value="add">Add variants</TabsTrigger> : null}
              <TabsTrigger value="family">Family settings</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>

            <TabsContent value="variants" className="space-y-2">
              {sv ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => setSettingsFor(null)}>← All variants</Button>
                    <span className="text-sm font-medium">{sv.name}</span>
                    {onEditProduct ? <Button size="sm" variant="ghost" onClick={() => onEditProduct(sv.productId)}><Pencil className="mr-1 h-3.5 w-3.5" />SKU, barcode, picture…</Button> : null}
                  </div>
                  <VariantSettings variant={sv} cats={categories} units={units} canEdit={canEdit}
                    onSaved={(v) => { setFam((f) => (f ? { ...f, variants: f.variants.map((x) => (x.productId === v.productId ? v : x)) } : f)); onChanged() }} />
                </div>
              ) : (
                <>
                  {archivedCount > 0 ? (
                    <label className="flex items-center gap-2 text-xs text-slate-600"><Checkbox checked={showArchived} onCheckedChange={(c) => setShowArchived(!!c)} />Show {archivedCount} archived</label>
                  ) : null}
                  <div className="max-h-[55vh] overflow-y-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Variant</TableHead><TableHead>SKU</TableHead>
                          <TableHead className="text-right">Cost</TableHead><TableHead className="text-right">Price</TableHead>
                          <TableHead className="text-right">Stock</TableHead><TableHead className="text-right">Reorder</TableHead>
                          <TableHead>Tracking</TableHead><TableHead className="w-10"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {variants.map((v) => {
                          const own = (f: InheritField) => !v.inherits.includes(f)
                          const low = (v.stock ?? 0) <= (v.reorderLevel ?? 0) && (v.reorderLevel ?? 0) > 0
                          return (
                            <TableRow key={v.productId} className={cn(!v.isActive && "opacity-60")}>
                              <TableCell className="py-1.5">
                                <div className="text-sm font-medium">{v.label || v.name}</div>
                                <div className="flex flex-wrap gap-1">
                                  {!v.isActive ? <Badge variant="secondary" className="text-[10px]">Archived</Badge> : null}
                                  {v.purchaseBlocked && v.isActive ? <Badge variant="outline" className="text-[10px] text-amber-800">Not bought</Badge> : null}
                                  {v.salesBlocked ? <Badge variant="outline" className="text-[10px] text-amber-800">Not sold</Badge> : null}
                                </div>
                              </TableCell>
                              <TableCell className="py-1.5 text-xs">{v.sku ?? "—"}</TableCell>
                              <TableCell className="py-1.5 text-right text-sm">{money(v.costPrice)}{own("costPrice") ? <span className="ml-0.5 text-[10px] text-amber-700" title="Its own value">●</span> : null}</TableCell>
                              <TableCell className="py-1.5 text-right text-sm">{money(v.sellingPrice)}{own("sellingPrice") ? <span className="ml-0.5 text-[10px] text-amber-700" title="Its own value">●</span> : null}</TableCell>
                              <TableCell className={cn("py-1.5 text-right text-sm", (v.stock ?? 0) <= 0 ? "text-red-600" : low ? "text-amber-700" : "")}>{Number(v.stock ?? 0).toLocaleString()} {v.unit ?? ""}</TableCell>
                              <TableCell className="py-1.5 text-right text-sm">{v.reorderLevel ?? 0}</TableCell>
                              <TableCell className="py-1.5 text-xs">{TRACKING_OPTIONS.find((t) => t.value === v.tracking)?.label}</TableCell>
                              <TableCell className="py-1.5">
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    <DropdownMenuItem onClick={() => setSettingsFor(v.productId)}><Settings2 className="mr-2 h-4 w-4" />Settings (own or family)</DropdownMenuItem>
                                    {onEditProduct ? <DropdownMenuItem onClick={() => onEditProduct(v.productId)}><Pencil className="mr-2 h-4 w-4" />SKU, barcode, picture…</DropdownMenuItem> : null}
                                    {canEdit ? (
                                      <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem onClick={() => openMove(v, "values")}><Pencil className="mr-2 h-4 w-4" />Change size / colour…</DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => openMove(v, "move")}><ArrowRightLeft className="mr-2 h-4 w-4" />Move to another family…</DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => ungroup(v)}><Unlink className="mr-2 h-4 w-4" />Make it a single product</DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        {v.isActive ? (
                                          <>
                                            <DropdownMenuItem onClick={() => askStatus(v, { salesBlocked: !v.salesBlocked }, v.salesBlocked ? "Can be sold again" : "Stopped for sale")}>
                                              <Ban className="mr-2 h-4 w-4" />{v.salesBlocked ? "Allow selling" : "Stop selling"}
                                            </DropdownMenuItem>
                                            <DropdownMenuItem onClick={() => askStatus(v, { purchaseBlocked: !v.purchaseBlocked }, v.purchaseBlocked ? "Can be bought again" : "Stopped for buying")}>
                                              <Ban className="mr-2 h-4 w-4" />{v.purchaseBlocked ? "Allow buying" : "Stop buying"}
                                            </DropdownMenuItem>
                                            <DropdownMenuItem onClick={() => askStatus(v, { isActive: false }, `${v.label} archived`)}><Archive className="mr-2 h-4 w-4" />Archive</DropdownMenuItem>
                                          </>
                                        ) : (
                                          <DropdownMenuItem onClick={() => askStatus(v, { isActive: true, purchaseBlocked: false, salesBlocked: false }, `${v.label} is back`)}><RotateCcw className="mr-2 h-4 w-4" />Bring back</DropdownMenuItem>
                                        )}
                                      </>
                                    ) : null}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                        {variants.length === 0 ? <TableRow><TableCell colSpan={8} className="py-6 text-center text-sm text-slate-500">No variants yet.</TableCell></TableRow> : null}
                      </TableBody>
                    </Table>
                  </div>
                  <p className="text-[11px] text-slate-500"><span className="text-amber-700">●</span> the variant has its own price (it does not follow the family).</p>
                </>
              )}
            </TabsContent>

            {canEdit ? (
              <TabsContent value="add">
                <AddVariants fam={fam} onDone={async () => { setTab("variants"); await changed() }} />
              </TabsContent>
            ) : null}

            <TabsContent value="family">
              <FamilySettings fam={fam} categories={categories} units={units} canEdit={canEdit} canDelete={canDelete}
                onSaved={changed} onDeleted={() => { onOpenChange(false); onChanged() }} />
            </TabsContent>

            <TabsContent value="history">
              <div className="max-h-[55vh] overflow-y-auto rounded-md border">
                <Table>
                  <TableHeader><TableRow><TableHead>When</TableHead><TableHead>What</TableHead><TableHead>Product</TableHead><TableHead>Note</TableHead><TableHead>By</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {fam.history.map((h, i) => (
                      <TableRow key={i}>
                        <TableCell className="py-1.5 text-xs">{new Date(h.at).toLocaleString()}</TableCell>
                        <TableCell className="py-1.5 text-xs"><History className="mr-1 inline h-3 w-3" />{h.action}</TableCell>
                        <TableCell className="py-1.5 text-xs">{h.product ?? h.name ?? "—"}</TableCell>
                        <TableCell className="py-1.5 text-xs">{h.note ?? ""}</TableCell>
                        <TableCell className="py-1.5 text-xs">{h.by ?? ""}</TableCell>
                      </TableRow>
                    ))}
                    {fam.history.length === 0 ? <TableRow><TableCell colSpan={5} className="py-6 text-center text-sm text-slate-500">Nothing yet.</TableCell></TableRow> : null}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>
          </Tabs>
        ) : null}

        {/* status confirmation */}
        <Dialog open={!!statusAsk} onOpenChange={(o) => !o && setStatusAsk(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader><DialogTitle>{askTitle(statusAsk?.data)}</DialogTitle></DialogHeader>
            <div className="space-y-1 text-sm text-slate-700">
              <p><b>{statusAsk?.v.name}</b> — {Number(statusAsk?.r.stock ?? 0).toLocaleString()} {statusAsk?.r.unit ?? ""} in stock
                {statusAsk?.r.reserved ? `, ${statusAsk.r.reserved} reserved` : ""}.</p>
              {statusAsk?.r.openOrders ? <p>{statusAsk.r.openOrders} open customer orders include it.</p> : null}
              {statusAsk?.r.drafts ? <p>{statusAsk.r.drafts} draft sales or purchases include it.</p> : null}
              {statusAsk?.r.note ? <p className="text-amber-800">{statusAsk.r.note}</p> : null}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setStatusAsk(null)}>Cancel</Button>
              <Button onClick={doStatus}><CheckCircle2 className="mr-1 h-4 w-4" />Confirm</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* move / change values */}
        <Dialog open={!!moveFor} onOpenChange={(o) => !o && setMoveFor(null)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{moveFor?.mode === "values" ? "Change values" : "Move to another family"}</DialogTitle>
              <DialogDescription>{moveFor?.v.name}: stock, cost, history and past sales stay with it. Only its grouping changes.</DialogDescription>
            </DialogHeader>
            {moveFor?.mode === "move" ? (
              <Select value={moveTo ? String(moveTo) : ""} onValueChange={(v) => { setMoveTo(Number(v)); setMovePicks(emptyPicks()) }}>
                <SelectTrigger><SelectValue placeholder="Choose the family" /></SelectTrigger>
                <SelectContent>{families.filter((f) => f.familyId !== familyId && f.status === "Active").map((f) => <SelectItem key={f.familyId} value={String(f.familyId)}>{f.name}</SelectItem>)}</SelectContent>
              </Select>
            ) : null}
            {moveFam ? <ValueChooser single attributes={moveFam.attributes as unknown as Attribute[]} picks={movePicks} onChange={setMovePicks} /> : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setMoveFor(null)}>Cancel</Button>
              <Button disabled={!moveFam} onClick={doMove}>Save</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  )
}

// ---- add variants ----------------------------------------------------------------------------------
function AddVariants({ fam, onDone }: { fam: Family; onDone: () => void }) {
  const { toast } = useToast()
  const attrs = fam.attributes as unknown as Attribute[]
  const [picks, setPicks] = React.useState<PickState>(emptyPicks())
  const [rows, setRows] = React.useState<ConfigRow[]>([])
  const [preview, setPreview] = React.useState<Record<string, GenerateRow> | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [requestKey] = React.useState(newKey())
  const combos = React.useMemo(() => buildCombos(attrs, picks), [attrs, picks])
  // combinations that already exist are left unticked
  React.useEffect(() => { setRows((prev) => mergeRows(prev, combos)); setPreview(null) }, [combos])
  const ticked = rows.filter((r) => r.include)

  const check = async () => {
    setBusy(true)
    try {
      const r = await genericVariantsApi.generate(fam.familyId, { combos: ticked.map(toCombo) }, true)
      const pv = previewByKey(ticked, r.rows)
      setPreview(pv)
      // untick the ones that already exist, keep the rest
      setRows((rs) => rs.map((x) => (pv[x.key] && (pv[x.key].status === "Duplicate" || pv[x.key].status === "ArchivedMatch") ? { ...x, include: false } : x)))
      return (r.errors ?? 0) === 0
    } catch (e) { toast({ title: "Check failed", description: errText(e), variant: "destructive" }); return false }
    finally { setBusy(false) }
  }
  const create = async () => {
    setBusy(true)
    try {
      const dry = await genericVariantsApi.generate(fam.familyId, { combos: ticked.map(toCombo) }, true)
      if ((dry.errors ?? 0) > 0) { setPreview(previewByKey(ticked, dry.rows)); toast({ title: "Some rows cannot be created", description: "They are marked in red.", variant: "destructive" }); return }
      const r = await genericVariantsApi.generate(fam.familyId, { requestKey, combos: ticked.map(toCombo) }, false)
      toast({ title: `${r.count} ${r.count === 1 ? "variant" : "variants"} added` })
      onDone()
    } catch (e) { toast({ title: "Not added", description: errText(e), variant: "destructive" }) }
    finally { setBusy(false) }
  }
  return (
    <div className="space-y-3">
      <ValueChooser attributes={attrs} picks={picks} onChange={setPicks} />
      {rows.length > 0 ? <ConfigureTable rows={rows} onChange={(r) => { setRows(r); setPreview(null) }} preview={preview} showUnit /> : null}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy || ticked.length === 0} onClick={check}>Check</Button>
        <Button disabled={busy || ticked.length === 0} onClick={create}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />}Add {ticked.length} {ticked.length === 1 ? "variant" : "variants"}
        </Button>
      </div>
    </div>
  )
}

// ---- family settings + defaults with impact preview ---------------------------------------------------
const DEFAULT_FIELDS: InheritField[] = ["costPrice", "sellingPrice", "reorderLevel", "unit", "tracking", "costing", "recognition", "salesTax", "purchaseTax", "recoverability"]

function FamilySettings({ fam, categories, units, canEdit, canDelete, onSaved, onDeleted }: {
  fam: Family; categories: GenericProductCategory[]; units: GenericUnitOfMeasure[]; canEdit: boolean; canDelete: boolean
  onSaved: () => void; onDeleted: () => void
}) {
  const { toast } = useToast()
  const [info, setInfo] = React.useState({ name: fam.name, brand: fam.brand ?? "", categoryId: fam.categoryId ? String(fam.categoryId) : "", description: fam.description ?? "" })
  const [attrIds, setAttrIds] = React.useState<number[]>(fam.attributes.map((a) => a.attributeId))
  const [all, setAll] = React.useState<Attribute[]>([])
  const [defs, setDefs] = React.useState<FamilyDefaults>(fam.defaults ?? {})
  const [impact, setImpact] = React.useState<DefaultsResult | null>(null)
  const [busy, setBusy] = React.useState(false)
  React.useEffect(() => {
    setInfo({ name: fam.name, brand: fam.brand ?? "", categoryId: fam.categoryId ? String(fam.categoryId) : "", description: fam.description ?? "" })
    setAttrIds(fam.attributes.map((a) => a.attributeId)); setDefs(fam.defaults ?? {}); setImpact(null)
  }, [fam])
  React.useEffect(() => { genericVariantsApi.attributes().then((a) => setAll(a.filter((x) => x.status === "Active"))).catch(() => {}) }, [])

  const saveInfo = async () => {
    setBusy(true)
    try {
      await genericVariantsApi.updateFamily(fam.familyId, {
        name: info.name.trim(), brand: info.brand.trim() || null, description: info.description.trim() || null,
        categoryId: info.categoryId ? Number(info.categoryId) : null, imageUrl: fam.imageUrl, attributes: attrIds,
      })
      toast({ title: "Family saved", description: "Variants that take their name, category or description from the family were updated." })
      onSaved()
    } catch (e) { toast({ title: "Not saved", description: errText(e), variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const previewDefaults = async () => {
    setBusy(true)
    try { setImpact(await genericVariantsApi.setDefaults(fam.familyId, defs, true)) }
    catch (e) { toast({ title: "Check failed", description: errText(e), variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const applyDefaults = async () => {
    setBusy(true)
    try {
      const r = await genericVariantsApi.setDefaults(fam.familyId, defs, false)
      toast({ title: "Family settings applied", description: `${r.updates} changes made · ${r.keptOwn} kept their own value · ${r.blocked} could not change` })
      setImpact(null); onSaved()
    } catch (e) { toast({ title: "Not applied", description: errText(e), variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const archive = async () => {
    const archiveVariants = fam.status === "Active" && window.confirm("Archive the variants too? (OK = archive them, Cancel = keep them active)")
    try {
      await genericVariantsApi.setFamilyStatus(fam.familyId, fam.status === "Active" ? "Archived" : "Active", archiveVariants ? "Archive" : "Keep")
      toast({ title: fam.status === "Active" ? "Family archived" : "Family is active again" }); onSaved()
    } catch (e) { toast({ title: "Not changed", description: errText(e), variant: "destructive" }) }
  }
  const remove = async () => {
    if (!window.confirm(`Delete the family “${fam.name}”?`)) return
    try { await genericVariantsApi.deleteFamily(fam.familyId); toast({ title: "Family deleted" }); onDeleted() }
    catch (e) { toast({ title: "Not deleted", description: errText(e), variant: "destructive" }) }
  }

  const ACT: Record<string, string> = { Update: "Will change", KeepOwn: "Keeps its own", KeepValue: "Already the same", Blocked: "Cannot change" }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2 rounded-md border p-3">
        <div className="text-sm font-medium">Product</div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="sm:col-span-2"><Label className="text-xs">Name</Label><Input className="h-8" disabled={!canEdit} value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} /></div>
          <div><Label className="text-xs">Brand</Label><Input className="h-8" disabled={!canEdit} value={info.brand} onChange={(e) => setInfo({ ...info, brand: e.target.value })} /></div>
          <div><Label className="text-xs">Category</Label>
            <Select value={info.categoryId || "none"} disabled={!canEdit} onValueChange={(v) => setInfo({ ...info, categoryId: v === "none" ? "" : v })}>
              <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">No category</SelectItem>{categories.map((c) => <SelectItem key={c.genericProductCategoryId} value={String(c.genericProductCategoryId)}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="sm:col-span-2"><Label className="text-xs">Description</Label><Textarea rows={2} disabled={!canEdit} value={info.description} onChange={(e) => setInfo({ ...info, description: e.target.value })} /></div>
          <div className="sm:col-span-2">
            <Label className="text-xs">Attributes</Label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {all.map((a) => {
                const on = attrIds.includes(a.attributeId)
                return (
                  <button key={a.attributeId} type="button" disabled={!canEdit} onClick={() => setAttrIds((x) => (on ? x.filter((y) => y !== a.attributeId) : [...x, a.attributeId]))}
                    className={cn("rounded-full border px-2.5 py-0.5 text-xs", on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 text-slate-700")}>{a.name}</button>
                )
              })}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">An attribute the variants already use cannot be taken off.</p>
          </div>
        </div>
        {canEdit ? <div className="flex justify-end"><Button size="sm" disabled={busy || !info.name.trim()} onClick={saveInfo}><Save className="mr-1 h-3.5 w-3.5" />Save</Button></div> : null}
        <div className="flex flex-wrap gap-2 border-t pt-2">
          {canEdit ? <Button size="sm" variant="outline" onClick={archive}>{fam.status === "Active" ? <><Archive className="mr-1 h-3.5 w-3.5" />Archive family</> : <><RotateCcw className="mr-1 h-3.5 w-3.5" />Make active</>}</Button> : null}
          {canDelete && fam.variants.length === 0 ? <Button size="sm" variant="outline" className="text-red-700" onClick={remove}><Trash2 className="mr-1 h-3.5 w-3.5" />Delete family</Button> : null}
        </div>
      </div>

      <div className="space-y-2 rounded-md border p-3">
        <div className="text-sm font-medium">Settings every variant follows</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {DEFAULT_FIELDS.map((f) => (
            <div key={f}>
              <Label className="text-xs">{FIELD_LABELS[f]}</Label>
              <FieldEditor field={f} cats={categories} units={units}
                value={f === "unit" ? (defs.unit ?? "none") : (defs as Record<string, unknown>)[f] ?? (f === "costing" || f === "recognition" ? "DEFAULT" : f === "tracking" ? "Quantity" : null)}
                onChange={(v) => { setDefs({ ...defs, [f]: clean(f, v) }); setImpact(null) }} />
            </div>
          ))}
        </div>
        {canEdit ? (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={previewDefaults}>See what changes</Button>
            <Button size="sm" disabled={busy || !impact} onClick={applyDefaults}><CheckCircle2 className="mr-1 h-3.5 w-3.5" />Apply</Button>
          </div>
        ) : null}
        {impact ? (
          <div className="space-y-1">
            <p className="text-xs text-slate-600">{impact.updates} changes · {impact.keptOwn} variants keep their own value · {impact.blocked} cannot change. Nothing is changed until you press Apply.</p>
            <div className="max-h-[30vh] overflow-y-auto rounded-md border">
              <Table>
                <TableHeader><TableRow><TableHead>Variant</TableHead><TableHead>Setting</TableHead><TableHead>Now</TableHead><TableHead>New</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
                <TableBody>
                  {impact.changes.filter((c) => c.action !== "KeepValue").map((c, i) => (
                    <TableRow key={i} className={cn(c.action === "Blocked" && "bg-red-50", c.action === "KeepOwn" && "bg-amber-50")}>
                      <TableCell className="py-1 text-xs">{c.name}</TableCell>
                      <TableCell className="py-1 text-xs">{FIELD_LABELS[c.field] ?? c.field}</TableCell>
                      <TableCell className="py-1 text-xs">{show(c.field, c.current, categories)}</TableCell>
                      <TableCell className="py-1 text-xs">{show(c.field, c.to, categories)}</TableCell>
                      <TableCell className="py-1 text-xs">{ACT[c.action] ?? c.action}{c.reason ? <div className="text-[10px] text-slate-500">{c.reason}</div> : null}</TableCell>
                    </TableRow>
                  ))}
                  {impact.changes.filter((c) => c.action !== "KeepValue").length === 0 ? <TableRow><TableCell colSpan={5} className="py-3 text-center text-xs text-slate-500">No variant changes. The new settings are saved for variants added later.</TableCell></TableRow> : null}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
