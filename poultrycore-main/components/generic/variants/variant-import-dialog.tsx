"use client"

// 721: Import variants from a spreadsheet (CSV or .xlsx). One row per variant:
//   Family, <one column per attribute, e.g. Size, Colour>, SKU, Barcode, Cost price, Selling price, Reorder level, Unit
// Families and attributes that do not exist yet are created (new attributes
// make variants); new values are added. Each family's variants are checked
// first and then created in one step, so a family is never half imported. The
// export file from this page has the same columns.
import * as React from "react"
import { CheckCircle2, Download, Loader2, Upload } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { TABLE_ACCEPT, readTable } from "@/lib/generic/read-table"
import { downloadCsv } from "@/lib/utils/download-csv"
import { genericVariantsApi, type Attribute, type ComboInput, type FamilySummary } from "@/lib/api/generic-variants"
import { errText, newKey } from "./variant-shared"

const FIXED = ["family", "brand", "category", "product name", "sku", "barcode", "unit", "cost price", "selling price", "reorder level", "stock", "tracking", "status"]

interface Parsed {
  family: string
  values: { attribute: string; label: string }[]
  sku: string | null
  barcode: string | null
  unit: string | null
  costPrice: number | null
  sellingPrice: number | null
  reorderLevel: number | null
  line: number
  problem: string | null
}

const num = (s: string | undefined) => {
  const t = (s ?? "").replace(/,/g, "").trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

export function VariantImportDialog({ open, onOpenChange, families, onDone }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  families: FamilySummary[]
  onDone: () => void
}) {
  const { toast } = useToast()
  const [rows, setRows] = React.useState<Parsed[]>([])
  const [attrCols, setAttrCols] = React.useState<string[]>([])
  const [attrs, setAttrs] = React.useState<Attribute[]>([])
  const [fileName, setFileName] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [results, setResults] = React.useState<Record<string, { ok: boolean; text: string }>>({})
  const input = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (!open) return
    setRows([]); setAttrCols([]); setFileName(""); setResults({})
    genericVariantsApi.attributes().then(setAttrs).catch(() => setAttrs([]))
  }, [open])

  const pick = async (f: File) => {
    try {
      const t = await readTable(f)
      if (t.length < 2) { toast({ title: "The file has no rows", variant: "destructive" }); return }
      const head = t[0].map((h) => h.trim())
      const idx = (n: string) => head.findIndex((h) => h.toLowerCase() === n)
      if (idx("family") < 0) { toast({ title: "A Family column is needed", description: "Download the template to see the columns.", variant: "destructive" }); return }
      const ac = head.filter((h) => h && !FIXED.includes(h.toLowerCase()))
      setAttrCols(ac)
      const out: Parsed[] = t.slice(1).map((r, i) => {
        const g = (n: string) => { const k = idx(n); return k < 0 ? "" : (r[k] ?? "").trim() }
        const values = ac.map((a) => ({ attribute: a, label: (r[head.indexOf(a)] ?? "").trim() })).filter((v) => v.label)
        const p: Parsed = {
          family: g("family"), values, sku: g("sku") || null, barcode: g("barcode") || null, unit: g("unit") || null,
          costPrice: num(g("cost price")), sellingPrice: num(g("selling price")), reorderLevel: num(g("reorder level")), line: i + 2, problem: null,
        }
        if (!p.family) p.problem = "No family name"
        else if (values.length === 0) p.problem = "No attribute value (e.g. a size)"
        else if ([p.costPrice, p.sellingPrice, p.reorderLevel].some((x) => Number.isNaN(x))) p.problem = "A price or reorder level is not a number"
        return p
      })
      // the same combination twice in the file
      const seen = new Map<string, number>()
      for (const p of out) {
        if (p.problem) continue
        const k = `${p.family.toLowerCase()}|${p.values.map((v) => `${v.attribute.toLowerCase()}=${v.label.toLowerCase()}`).sort().join("|")}`
        if (seen.has(k)) p.problem = `Same as line ${seen.get(k)}`
        else seen.set(k, p.line)
      }
      setRows(out); setFileName(f.name); setResults({})
    } catch (e) { toast({ title: "Could not read the file", description: errText(e), variant: "destructive" }) }
  }

  const byFamily = React.useMemo(() => {
    const m = new Map<string, Parsed[]>()
    for (const r of rows) if (!r.problem) m.set(r.family, [...(m.get(r.family) ?? []), r])
    return Array.from(m.entries())
  }, [rows])
  const famExists = (n: string) => families.find((f) => f.name.toLowerCase() === n.toLowerCase())
  const newAttrNames = attrCols.filter((a) => !attrs.some((x) => x.name.toLowerCase() === a.toLowerCase()))
  const bad = rows.filter((r) => r.problem)

  const run = async () => {
    setBusy(true)
    const res: Record<string, { ok: boolean; text: string }> = {}
    try {
      // 1. attributes
      let all = attrs
      for (const n of newAttrNames) await genericVariantsApi.saveAttribute({ name: n, isVariant: true, kind: "Text", values: [] })
      if (newAttrNames.length) { all = await genericVariantsApi.attributes(); setAttrs(all) }
      const attrId = (n: string) => all.find((a) => a.name.toLowerCase() === n.toLowerCase())?.attributeId
      // 2. each family: create if needed, add missing attributes, check, then create its variants
      for (const [name, list] of byFamily) {
        try {
          const used = Array.from(new Set(list.flatMap((r) => r.values.map((v) => v.attribute.toLowerCase()))))
          const usedIds = used.map((u) => attrId(u)).filter((x): x is number => !!x)
          let fid = famExists(name)?.familyId
          if (!fid) fid = (await genericVariantsApi.createFamily({ name, attributes: usedIds })).familyId
          else {
            const f = await genericVariantsApi.family(fid)
            const have = f.attributes.map((a) => a.attributeId)
            const missing = usedIds.filter((x) => !have.includes(x))
            if (missing.length) await genericVariantsApi.updateFamily(fid, { name: f.name, brand: f.brand, description: f.description, categoryId: f.categoryId, imageUrl: f.imageUrl, attributes: [...have, ...missing] })
          }
          const combos: ComboInput[] = list.map((r) => ({
            values: r.values.map((v) => ({ attributeId: attrId(v.attribute)!, label: v.label })),
            sku: r.sku, barcode: r.barcode, unit: r.unit, costPrice: r.costPrice, sellingPrice: r.sellingPrice, reorderLevel: r.reorderLevel,
          }))
          const dry = await genericVariantsApi.generate(fid, { combos }, true)
          if ((dry.errors ?? 0) > 0) {
            res[name] = { ok: false, text: (dry.rows ?? []).filter((x) => x.status !== "Ok").map((x) => `${x.label}: ${x.message}`).join("; ") }
            continue
          }
          const r = await genericVariantsApi.generate(fid, { requestKey: newKey(), combos }, false)
          res[name] = { ok: true, text: `${r.count} ${r.count === 1 ? "variant" : "variants"} created` }
        } catch (e) { res[name] = { ok: false, text: errText(e) } }
      }
      setResults(res)
      const okCount = Object.values(res).filter((x) => x.ok).length
      toast({ title: `${okCount} of ${byFamily.length} families imported`, variant: okCount === byFamily.length ? "default" : "destructive" })
      onDone()
    } catch (e) { toast({ title: "Import stopped", description: errText(e), variant: "destructive" }) }
    finally { setBusy(false) }
  }

  const template = () => downloadCsv("variant-import-template",
    ["Family", "Size", "Colour", "SKU", "Barcode", "Cost price", "Selling price", "Reorder level", "Unit"],
    [["Polo Shirt", "Medium", "Black", "POLO-M-BLK", "", "40", "65", "5", "piece"], ["Polo Shirt", "Large", "White", "POLO-L-WHT", "", "42", "70", "5", "piece"]])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Upload className="h-4 w-4" />Import variants</DialogTitle>
          <DialogDescription>
            One row per variant: Family, one column per attribute (Size, Colour…), then SKU, Barcode, Cost price, Selling price, Reorder level, Unit.
            Blank prices take the family&apos;s. Stock is not imported here: buy it or use Opening stock.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={input} type="file" accept={TABLE_ACCEPT} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = "" }} />
          <Button variant="outline" onClick={() => input.current?.click()}><Upload className="mr-1 h-4 w-4" />Choose file</Button>
          <Button variant="ghost" onClick={template}><Download className="mr-1 h-4 w-4" />Template</Button>
          {fileName ? <span className="text-sm text-slate-600">{fileName}: {rows.length} rows · {byFamily.length} families · {bad.length} with problems</span> : null}
        </div>
        {rows.length ? (
          <div className="space-y-2">
            {newAttrNames.length ? <p className="text-xs text-slate-600">New attributes to add: {newAttrNames.join(", ")} (they will make variants).</p> : null}
            <div className="max-h-[45vh] overflow-y-auto rounded-md border">
              <Table>
                <TableHeader><TableRow><TableHead>Line</TableHead><TableHead>Family</TableHead><TableHead>Values</TableHead><TableHead>SKU</TableHead><TableHead className="text-right">Cost</TableHead><TableHead className="text-right">Price</TableHead><TableHead>Check</TableHead></TableRow></TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const res = results[r.family]
                    return (
                      <TableRow key={r.line} className={cn(r.problem && "bg-red-50", res && !res.ok && "bg-red-50")}>
                        <TableCell className="py-1 text-xs">{r.line}</TableCell>
                        <TableCell className="py-1 text-xs">{r.family}{r.family && !famExists(r.family) ? <Badge variant="outline" className="ml-1 text-[10px]">new</Badge> : null}</TableCell>
                        <TableCell className="py-1 text-xs">{r.values.map((v) => v.label).join(" / ")}</TableCell>
                        <TableCell className="py-1 text-xs">{r.sku ?? ""}</TableCell>
                        <TableCell className="py-1 text-right text-xs">{r.costPrice ?? ""}</TableCell>
                        <TableCell className="py-1 text-right text-xs">{r.sellingPrice ?? ""}</TableCell>
                        <TableCell className="py-1 text-xs">{r.problem ? <span className="text-red-700">{r.problem} (skipped)</span> : res ? <span className={res.ok ? "text-emerald-700" : "text-red-700"}>{res.text}</span> : "ready"}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button disabled={busy || byFamily.length === 0 || Object.keys(results).length > 0} onClick={run}>
            {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}Import {byFamily.reduce((s, [, l]) => s + l.length, 0)} variants
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
