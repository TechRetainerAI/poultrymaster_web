"use client"

// 721: New product with variants. Five short steps: the product, its
// attributes, the values to combine, the settings every variant starts from,
// then the variant grid (tick which to create, SKU / price per row). A dry run
// shows clashes (same combination, SKU or barcode already used) before anything
// is saved; the save is all-or-nothing and safe to repeat.
import * as React from "react"
import { ArrowLeft, ArrowRight, CheckCircle2, Layers, Loader2, Plus } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import type { GenericProductCategory, GenericUnitOfMeasure } from "@/lib/api/generic"
import { unitNameOptions } from "@/lib/generic/unit-options"
import { genericVariantsApi, type Attribute, type FamilyDefaults, type GenerateRow } from "@/lib/api/generic-variants"
import {
  ConfigureTable, TaxEditor, TRACKING_OPTIONS, ValueChooser, buildCombos, emptyPicks, errText, mergeRows, newKey, previewByKey, toCombo,
  type ConfigRow, type PickState,
} from "./variant-shared"

const STEPS = ["Product", "Attributes", "Values", "Settings", "Variants"] as const

export function FamilyWizard({ open, onOpenChange, categories, units, onCreated }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  categories: GenericProductCategory[]
  units: GenericUnitOfMeasure[]
  onCreated: (familyId: number) => void
}) {
  const { toast } = useToast()
  const [step, setStep] = React.useState(0)
  const [attrs, setAttrs] = React.useState<Attribute[]>([])
  const [info, setInfo] = React.useState({ name: "", brand: "", categoryId: "" as string, description: "" })
  const [chosen, setChosen] = React.useState<number[]>([])
  const [quick, setQuick] = React.useState({ name: "", isVariant: true })
  const [picks, setPicks] = React.useState<PickState>(emptyPicks())
  const [defaults, setDefaults] = React.useState<FamilyDefaults>({ tracking: "Quantity", salesTax: { mode: "CompanyDefault" }, purchaseTax: { mode: "CompanyDefault" } })
  const [rows, setRows] = React.useState<ConfigRow[]>([])
  const [preview, setPreview] = React.useState<Record<string, GenerateRow> | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [familyId, setFamilyId] = React.useState<number | null>(null)
  const [requestKey, setRequestKey] = React.useState(newKey())

  React.useEffect(() => {
    if (!open) return
    setStep(0); setInfo({ name: "", brand: "", categoryId: "", description: "" }); setChosen([]); setPicks(emptyPicks())
    setDefaults({ tracking: "Quantity", salesTax: { mode: "CompanyDefault" }, purchaseTax: { mode: "CompanyDefault" } })
    setRows([]); setPreview(null); setFamilyId(null); setRequestKey(newKey())
    genericVariantsApi.attributes().then((a) => setAttrs(a.filter((x) => x.status === "Active"))).catch(() => setAttrs([]))
  }, [open])

  const chosenAttrs = React.useMemo(() => chosen.map((id) => attrs.find((a) => a.attributeId === id)).filter(Boolean) as Attribute[], [chosen, attrs])
  const combos = React.useMemo(() => buildCombos(chosenAttrs, picks), [chosenAttrs, picks])
  React.useEffect(() => { setRows((prev) => mergeRows(prev, combos)); setPreview(null) }, [combos])

  const addQuick = async () => {
    if (!quick.name.trim()) return
    try {
      const r = await genericVariantsApi.saveAttribute({ name: quick.name.trim(), isVariant: quick.isVariant, kind: "Text", values: [] })
      const all = (await genericVariantsApi.attributes()).filter((x) => x.status === "Active")
      setAttrs(all)
      setChosen((c) => [...c, r.attributeId])
      setQuick({ name: "", isVariant: true })
    } catch (e) { toast({ title: "Attribute not added", description: errText(e), variant: "destructive" }) }
  }

  const canNext = [
    info.name.trim().length > 0,
    chosenAttrs.some((a) => a.isVariant),
    combos.length > 0 && combos.length <= 500,
    true,
    rows.some((r) => r.include),
  ][step]

  const ticked = rows.filter((r) => r.include)

  const check = async (): Promise<boolean> => {
    // the family does not exist yet: check against a dry run once it does, else just the grid
    if (!familyId) return true
    const r = await genericVariantsApi.generate(familyId, { combos: ticked.map(toCombo) }, true)
    setPreview(previewByKey(ticked, r.rows))
    return (r.errors ?? 0) === 0
  }

  const create = async () => {
    setBusy(true)
    try {
      let id = familyId
      if (!id) {
        const f = await genericVariantsApi.createFamily({
          name: info.name.trim(), brand: info.brand.trim() || null, description: info.description.trim() || null,
          categoryId: info.categoryId ? Number(info.categoryId) : null, attributes: chosen, defaults,
        })
        id = f.familyId
        setFamilyId(id)
      }
      const dry = await genericVariantsApi.generate(id, { combos: ticked.map(toCombo) }, true)
      if ((dry.errors ?? 0) > 0) {
        setPreview(previewByKey(ticked, dry.rows))
        toast({ title: "Some variants cannot be created", description: "They are marked in red. Untick them or change the SKU / barcode.", variant: "destructive" })
        return
      }
      const r = await genericVariantsApi.generate(id, { requestKey, combos: ticked.map(toCombo) }, false)
      toast({ title: `${info.name.trim()}: ${r.count} ${r.count === 1 ? "variant" : "variants"} created` })
      onOpenChange(false)
      onCreated(id)
    } catch (e) {
      toast({ title: "Not created", description: errText(e), variant: "destructive" })
    } finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-4 w-4" />New product with variants</DialogTitle>
          <DialogDescription>One product in several sizes, colours or volumes. Each variant gets its own stock, SKU, cost and price.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {STEPS.map((s, i) => (
            <span key={s} className={cn("rounded-full px-2.5 py-0.5 text-xs", i === step ? "bg-blue-600 text-white" : i < step ? "bg-blue-100 text-blue-800" : "bg-slate-100 text-slate-500")}>
              {i + 1}. {s}
            </span>
          ))}
        </div>

        <div className="min-h-[18rem]">
          {step === 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2"><Label>Product name</Label><Input value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} placeholder="e.g. Polo Shirt" autoFocus /></div>
              <div><Label>Brand (optional)</Label><Input value={info.brand} onChange={(e) => setInfo({ ...info, brand: e.target.value })} /></div>
              <div><Label>Category</Label>
                <Select value={info.categoryId || "none"} onValueChange={(v) => setInfo({ ...info, categoryId: v === "none" ? "" : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No category</SelectItem>
                    {categories.filter((c) => c.isActive !== false).map((c) => <SelectItem key={c.genericProductCategoryId} value={String(c.genericProductCategoryId)}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2"><Label>Description (optional)</Label><Textarea rows={3} value={info.description} onChange={(e) => setInfo({ ...info, description: e.target.value })} /></div>
              <p className="text-xs text-slate-500 sm:col-span-2">Each variant is named “{info.name.trim() || "Product"} Medium / Black” unless you give it its own name later.</p>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-600">Tick the attributes this product varies by, in the order they should appear in names. At least one must make variants.</p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {attrs.map((a) => {
                  const on = chosen.includes(a.attributeId)
                  return (
                    <label key={a.attributeId} className={cn("flex cursor-pointer items-start gap-2 rounded-md border p-2", on ? "border-blue-500 bg-blue-50" : "border-slate-200")}>
                      <Checkbox checked={on} onCheckedChange={(c) => setChosen((x) => (c ? [...x, a.attributeId] : x.filter((y) => y !== a.attributeId)))} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-medium">
                          {on ? <span className="text-xs text-blue-700">{chosen.indexOf(a.attributeId) + 1}.</span> : null}{a.name}
                          <Badge variant="outline" className="text-[10px] font-normal">{a.isVariant ? "makes variants" : "description only"}</Badge>
                        </div>
                        <div className="truncate text-[11px] text-slate-500">{a.values.filter((v) => v.status !== "Archived").map((v) => v.label).join(", ") || "no values yet"}</div>
                      </div>
                    </label>
                  )
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-slate-50 p-2">
                <Input className="h-8 w-48" placeholder="New attribute, e.g. Size" value={quick.name} onChange={(e) => setQuick({ ...quick, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addQuick() } }} />
                <label className="flex items-center gap-1.5 text-sm"><Switch checked={quick.isVariant} onCheckedChange={(c) => setQuick({ ...quick, isVariant: c })} />Makes variants</label>
                <Button size="sm" variant="outline" onClick={addQuick} disabled={!quick.name.trim()}><Plus className="mr-1 h-3.5 w-3.5" />Add attribute</Button>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">Pick the values to combine. New values typed here are added to the attribute.</p>
              <ValueChooser attributes={chosenAttrs} picks={picks} onChange={setPicks} />
              <p className={cn("text-sm", combos.length > 500 ? "text-red-700" : "text-slate-700")}>
                {combos.length} {combos.length === 1 ? "combination" : "combinations"}{combos.length > 500 ? " — at most 500 at a time" : ""}. You choose which to create on the last step.
              </p>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-600">Every variant starts from these. A variant follows the family when they change, unless it is given its own value.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div><Label className="text-xs">Unit</Label>
                  <Select value={defaults.unit ?? "none"} onValueChange={(v) => setDefaults({ ...defaults, unit: v === "none" ? null : v })}>
                    <SelectTrigger className="h-9"><SelectValue placeholder="Choose" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Not set</SelectItem>
                      {unitNameOptions(units, defaults.unit).map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {(["costPrice", "sellingPrice", "reorderLevel"] as const).map((f) => (
                  <div key={f}><Label className="text-xs">{f === "costPrice" ? "Cost price" : f === "sellingPrice" ? "Selling price" : "Reorder level"}</Label>
                    <NumberInput className="h-9 text-right" min="0" step="0.01" value={defaults[f] ?? ""}
                      onChange={(e) => setDefaults({ ...defaults, [f]: e.target.value === "" ? null : Number(e.target.value) })} />
                  </div>
                ))}
                <div><Label className="text-xs">Stock is tracked by</Label>
                  <Select value={defaults.tracking ?? "Quantity"} onValueChange={(v) => setDefaults({ ...defaults, tracking: v })}>
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>{TRACKING_OPTIONS.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label className="text-xs">Sales tax</Label><TaxEditor value={defaults.salesTax} onChange={(t) => setDefaults({ ...defaults, salesTax: t })} /></div>
                <div><Label className="text-xs">Purchase tax</Label><TaxEditor value={defaults.purchaseTax} onChange={(t) => setDefaults({ ...defaults, purchaseTax: t })} /></div>
              </div>
            </div>
          ) : null}

          {step === 4 ? <ConfigureTable rows={rows} onChange={(r) => { setRows(r); setPreview(null) }} preview={preview} showUnit /> : null}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" onClick={() => (step === 0 ? onOpenChange(false) : setStep(step - 1))} disabled={busy}>
            <ArrowLeft className="mr-1 h-4 w-4" />{step === 0 ? "Cancel" : "Back"}
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={() => setStep(step + 1)} disabled={!canNext}>Next<ArrowRight className="ml-1 h-4 w-4" /></Button>
          ) : (
            <div className="flex gap-2">
              {familyId ? <Button variant="outline" disabled={busy} onClick={() => { setBusy(true); check().catch((e) => toast({ title: "Check failed", description: errText(e), variant: "destructive" })).finally(() => setBusy(false)) }}>Check again</Button> : null}
              <Button onClick={create} disabled={busy || ticked.length === 0}>
                {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}
                Create {ticked.length} {ticked.length === 1 ? "variant" : "variants"}
              </Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
