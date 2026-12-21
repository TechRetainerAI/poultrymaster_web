"use client"

// 721: pieces shared by the family wizard, Manage Variants and Group Existing:
// choosing attribute values, building the combination grid, tax mode editors.
import * as React from "react"
import { Plus, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import {
  combinations, type Attribute, type AttributeValue, type ComboInput, type GenerateRow, type TaxSetting, type ValuePick,
} from "@/lib/api/generic-variants"

export const money = (n: number | null | undefined) =>
  n == null ? "—" : Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export const newKey = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

/** Attribute shape the builder needs (a family's attribute or a company attribute). */
export interface BuilderAttribute {
  attributeId: number
  name: string
  isVariant: boolean
  values: AttributeValue[]
}

export interface PickState {
  /** attributeId -> chosen existing value ids */
  ids: Record<number, number[]>
  /** attributeId -> new labels typed here (created when the variants are saved) */
  labels: Record<number, string[]>
}
export const emptyPicks = (): PickState => ({ ids: {}, labels: {} })

/** One chip list per attribute: tick existing values, type new ones. Variant attributes take many, descriptive ones one. */
export function ValueChooser({ attributes, picks, onChange, single }: {
  attributes: BuilderAttribute[]
  picks: PickState
  onChange: (p: PickState) => void
  /** true = one value per attribute (one variant), e.g. manual add or mapping a product */
  single?: boolean
}) {
  const [typed, setTyped] = React.useState<Record<number, string>>({})
  const toggle = (a: BuilderAttribute, id: number) => {
    const cur = picks.ids[a.attributeId] ?? []
    const one = single || !a.isVariant
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : one ? [id] : [...cur, id]
    onChange({ ids: { ...picks.ids, [a.attributeId]: next }, labels: one ? { ...picks.labels, [a.attributeId]: [] } : picks.labels })
  }
  const addLabel = (a: BuilderAttribute) => {
    const t = (typed[a.attributeId] ?? "").trim()
    if (!t) return
    const hit = a.values.find((v) => v.label.toLowerCase() === t.toLowerCase())
    setTyped((x) => ({ ...x, [a.attributeId]: "" }))
    if (hit) { if (!(picks.ids[a.attributeId] ?? []).includes(hit.valueId)) toggle(a, hit.valueId); return }
    const one = single || !a.isVariant
    const cur = picks.labels[a.attributeId] ?? []
    if (cur.some((x) => x.toLowerCase() === t.toLowerCase())) return
    onChange({ ids: one ? { ...picks.ids, [a.attributeId]: [] } : picks.ids, labels: { ...picks.labels, [a.attributeId]: one ? [t] : [...cur, t] } })
  }
  const removeLabel = (a: BuilderAttribute, t: string) =>
    onChange({ ...picks, labels: { ...picks.labels, [a.attributeId]: (picks.labels[a.attributeId] ?? []).filter((x) => x !== t) } })

  return (
    <div className="space-y-3">
      {attributes.map((a) => {
        const active = a.values.filter((v) => v.status !== "Archived")
        return (
          <div key={a.attributeId} className="rounded-md border border-slate-200 p-2.5">
            <div className="mb-1.5 flex items-center gap-2 text-sm font-medium">
              {a.name}
              <Badge variant="outline" className="text-[10px] font-normal">
                {a.isVariant ? (single ? "pick one" : "makes variants — pick any") : "description only — one for all"}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {active.map((v) => {
                const on = (picks.ids[a.attributeId] ?? []).includes(v.valueId)
                return (
                  <button key={v.valueId} type="button" onClick={() => toggle(a, v.valueId)}
                    className={cn("flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition",
                      on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50")}>
                    {v.colorHex ? <span className="h-2.5 w-2.5 rounded-full border border-white/60" style={{ background: v.colorHex }} /> : null}
                    {v.label}
                  </button>
                )
              })}
              {(picks.labels[a.attributeId] ?? []).map((t) => (
                <span key={t} className="flex items-center gap-1 rounded-full border border-emerald-600 bg-emerald-50 px-2.5 py-0.5 text-xs text-emerald-800">
                  {t} <span className="text-[10px]">(new)</span>
                  <button type="button" onClick={() => removeLabel(a, t)} aria-label={`Remove ${t}`}><X className="h-3 w-3" /></button>
                </span>
              ))}
              <span className="flex items-center gap-1">
                <Input className="h-6 w-28 text-xs" placeholder="New value" value={typed[a.attributeId] ?? ""}
                  onChange={(e) => setTyped((x) => ({ ...x, [a.attributeId]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLabel(a) } }} />
                <Button type="button" size="icon" variant="ghost" className="h-6 w-6" onClick={() => addLabel(a)} aria-label="Add value"><Plus className="h-3.5 w-3.5" /></Button>
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** The value picks for one attribute, as the API wants them. */
function picksFor(a: BuilderAttribute, picks: PickState): ValuePick[] {
  return [
    ...(picks.ids[a.attributeId] ?? []).map((id) => ({ attributeId: a.attributeId, valueId: id })),
    ...(picks.labels[a.attributeId] ?? []).map((l) => ({ attributeId: a.attributeId, label: l })),
  ]
}

export function labelOf(a: BuilderAttribute, v: ValuePick): string {
  if (v.label) return v.label
  return a.values.find((x) => x.valueId === v.valueId)?.label ?? "?"
}

/** Every combination of the variant attributes, each with the descriptive values added. */
export function buildCombos(attributes: BuilderAttribute[], picks: PickState): { values: ValuePick[]; label: string }[] {
  const varAttrs = attributes.filter((a) => a.isVariant)
  const desc = attributes.filter((a) => !a.isVariant).flatMap((a) => picksFor(a, picks).slice(0, 1))
  const lists = varAttrs.map((a) => picksFor(a, picks))
  return combinations(lists).map((c) => ({
    values: [...c, ...desc],
    label: c.map((v) => labelOf(varAttrs.find((a) => a.attributeId === v.attributeId)!, v)).join(" / "),
  }))
}

/** A single variant from single-choice picks (manual add, mapping). */
export function singleValues(attributes: BuilderAttribute[], picks: PickState): ValuePick[] {
  return attributes.flatMap((a) => picksFor(a, picks).slice(0, 1))
}

export interface ConfigRow extends ComboInput {
  key: string
  label: string
  include: boolean
}

const abbr = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase()

/** The combination grid: tick what to create, then set SKU / barcode / cost / price / reorder per row. */
export function ConfigureTable({ rows, onChange, preview, showUnit }: {
  rows: ConfigRow[]
  onChange: (rows: ConfigRow[]) => void
  /** results of a dry run, by row key (the caller lines them up with the ticked rows) */
  preview?: Record<string, GenerateRow> | null
  showUnit?: boolean
}) {
  const [prefix, setPrefix] = React.useState("")
  const [bulk, setBulk] = React.useState<{ costPrice?: number; sellingPrice?: number; reorderLevel?: number }>({})
  const set = (k: string, patch: Partial<ConfigRow>) => onChange(rows.map((r) => (r.key === k ? { ...r, ...patch } : r)))
  const pv = (r: ConfigRow) => preview?.[r.key]
  const included = rows.filter((r) => r.include).length
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-2 text-xs">
        <div>
          <div className="mb-0.5 text-slate-500">SKU start</div>
          <div className="flex gap-1">
            <Input className="h-7 w-28 text-xs" placeholder="e.g. POLO" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={!prefix.trim()}
              onClick={() => onChange(rows.map((r) => (r.include ? { ...r, sku: [prefix.trim().toUpperCase(), ...r.label.split(" / ").map(abbr)].join("-") } : r)))}>
              Fill SKUs
            </Button>
          </div>
        </div>
        {(["costPrice", "sellingPrice", "reorderLevel"] as const).map((f) => (
          <div key={f}>
            <div className="mb-0.5 text-slate-500">{f === "costPrice" ? "Cost for all" : f === "sellingPrice" ? "Price for all" : "Reorder for all"}</div>
            <div className="flex gap-1">
              <NumberInput className="h-7 w-24 text-right text-xs" min="0" step="0.01" value={bulk[f] ?? ""}
                onChange={(e) => setBulk((b) => ({ ...b, [f]: e.target.value === "" ? undefined : Number(e.target.value) }))} />
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={bulk[f] == null}
                onClick={() => onChange(rows.map((r) => (r.include ? { ...r, [f]: bulk[f] } : r)))}>Apply</Button>
            </div>
          </div>
        ))}
        <span className="ml-auto text-slate-600">{included} of {rows.length} ticked</span>
      </div>
      <div className="max-h-[45vh] overflow-y-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <Checkbox checked={included === rows.length && rows.length > 0} onCheckedChange={(c) => onChange(rows.map((r) => ({ ...r, include: !!c })))} aria-label="Tick all" />
              </TableHead>
              <TableHead>Variant</TableHead>
              <TableHead className="w-[130px]">SKU</TableHead>
              <TableHead className="w-[120px]">Barcode</TableHead>
              <TableHead className="w-[95px] text-right">Cost</TableHead>
              <TableHead className="w-[95px] text-right">Price</TableHead>
              <TableHead className="w-[80px] text-right">Reorder</TableHead>
              {showUnit ? <TableHead className="w-[90px]">Unit</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const p = pv(r)
              const bad = p && p.status !== "Ok"
              return (
                <TableRow key={r.key} className={cn(!r.include && "opacity-50", bad && r.include && "bg-red-50")}>
                  <TableCell className="py-1"><Checkbox checked={r.include} onCheckedChange={(c) => set(r.key, { include: !!c })} aria-label={`Include ${r.label}`} /></TableCell>
                  <TableCell className="py-1">
                    <div className="text-sm font-medium">{r.label}</div>
                    {bad && r.include ? <div className="text-[11px] text-red-700">{p!.message}</div> : null}
                  </TableCell>
                  <TableCell className="py-1"><Input className="h-7 text-xs" value={r.sku ?? ""} disabled={!r.include} onChange={(e) => set(r.key, { sku: e.target.value })} /></TableCell>
                  <TableCell className="py-1"><Input className="h-7 text-xs" value={r.barcode ?? ""} disabled={!r.include} onChange={(e) => set(r.key, { barcode: e.target.value })} /></TableCell>
                  {(["costPrice", "sellingPrice", "reorderLevel"] as const).map((f) => (
                    <TableCell key={f} className="py-1">
                      <NumberInput className="h-7 text-right text-xs" min="0" step="0.01" disabled={!r.include} placeholder="family"
                        value={r[f] ?? ""} onChange={(e) => set(r.key, { [f]: e.target.value === "" ? null : Number(e.target.value) })} />
                    </TableCell>
                  ))}
                  {showUnit ? <TableCell className="py-1"><Input className="h-7 text-xs" placeholder="family" value={r.unit ?? ""} disabled={!r.include} onChange={(e) => set(r.key, { unit: e.target.value || null })} /></TableCell> : null}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-[11px] text-slate-500">A blank cost, price, reorder level or unit takes the family&apos;s value and follows it when the family changes. A value typed here belongs to that variant.</p>
    </div>
  )
}

/** Keep typed values when the picks change: rows are matched by label. */
export function mergeRows(prev: ConfigRow[], combos: { values: ValuePick[]; label: string }[]): ConfigRow[] {
  return combos.map((c) => {
    const old = prev.find((r) => r.label === c.label)
    return old ? { ...old, values: c.values } : { key: c.label, label: c.label, values: c.values, include: true }
  })
}

/** Dry-run rows come back in the order the ticked rows were sent. */
export function previewByKey(sent: ConfigRow[], rows: GenerateRow[] | undefined): Record<string, GenerateRow> {
  const out: Record<string, GenerateRow> = {}
  sent.forEach((r, i) => { if (rows?.[i]) out[r.key] = rows[i] })
  return out
}

export function toCombo(r: ConfigRow): ComboInput {
  return {
    values: r.values, sku: r.sku?.trim() || null, barcode: r.barcode?.trim() || null,
    costPrice: r.costPrice ?? null, sellingPrice: r.sellingPrice ?? null, reorderLevel: r.reorderLevel ?? null, unit: r.unit?.trim() || null,
  }
}

// ---- tax ----------------------------------------------------------------------------------
export const TAX_MODES: { value: string; label: string }[] = [
  { value: "CompanyDefault", label: "Company default" },
  { value: "CustomRate", label: "Own rate" },
  { value: "ZeroRated", label: "Zero-rated" },
  { value: "Exempt", label: "Exempt" },
  { value: "OutsideScope", label: "Outside the tax scope" },
]

export function taxText(t: TaxSetting | null | undefined): string {
  if (!t) return "Company default"
  const m = TAX_MODES.find((x) => x.value === t.mode)?.label ?? t.mode
  if (t.mode === "CustomRate") return `${Number(t.rate ?? 0)}%`
  if (t.mode === "Profile") return `Tax profile #${t.profileId}`
  return m
}

export function TaxEditor({ value, onChange, className }: { value: TaxSetting | null | undefined; onChange: (t: TaxSetting) => void; className?: string }) {
  const v = value ?? { mode: "CompanyDefault" }
  return (
    <div className={cn("flex gap-1", className)}>
      <Select value={v.mode === "Profile" ? "Profile" : v.mode} onValueChange={(m) => onChange(m === "CustomRate" ? { mode: m, rate: v.rate ?? 0 } : { mode: m })}>
        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
        <SelectContent>
          {TAX_MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
          {v.mode === "Profile" ? <SelectItem value="Profile">Tax profile #{v.profileId}</SelectItem> : null}
        </SelectContent>
      </Select>
      {v.mode === "CustomRate" ? (
        <NumberInput className="h-8 w-20 text-right text-xs" min="0" max="100" step="0.01" value={v.rate ?? 0}
          onChange={(e) => onChange({ mode: "CustomRate", rate: Number(e.target.value) || 0 })} />
      ) : null}
    </div>
  )
}

export const TRACKING_OPTIONS = [
  { value: "Quantity", label: "Quantity only" },
  { value: "Batch", label: "Batches / lots" },
  { value: "Serial", label: "Serial numbers" },
]

export type { Attribute }
