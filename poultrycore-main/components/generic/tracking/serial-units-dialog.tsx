"use client"

// 704: the individual items on a stock-in line (purchase, opening stock).
// Enter them one by one (type and press Enter),
// paste a list, or import a CSV / Excel file. Duplicates are caught in the list and
// against what is already recorded; the database checks again on approval.

import { readTable, TABLE_ACCEPT } from "@/lib/generic/read-table"
import { useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, CheckCircle2, ClipboardPaste, FileUp, Loader2, Plus, Hash, Search, Trash2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { fmtMoney } from "@/lib/currency"
import {
  duplicateIdentifiers, mapImport, normId, parseAmount, parseCsv, type ImportColumn, type UnitEntry,
} from "@/lib/generic/tracking"
import { checkIdentifiers, type IdentifierHit, type TrackingSettings } from "@/lib/api/generic-inventory-tracking"

const PAGE = 25

export function SerialUnitsDialog({
  open, onOpenChange, productId, productName, required, unitCost, value, onSave, settings, showCost = true,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  productId: number
  productName: string
  /** how many items the line brings in */
  required: number
  /** the line's cost per item (the default for every item) */
  unitCost: number
  value: UnitEntry[]
  onSave: (rows: UnitEntry[]) => void
  settings?: Partial<TrackingSettings> | null
  /** false where the person cannot see costs */
  showCost?: boolean
}) {
  const label = settings?.identifierLabel || "Serial number"
  const extras = settings?.extraIdentifiers ?? []
  const [rows, setRows] = useState<UnitEntry[]>([])
  const [ownCost, setOwnCost] = useState(false)
  const [page, setPage] = useState(0)
  const [scan, setScan] = useState("")
  const [paste, setPaste] = useState("")
  const [showPaste, setShowPaste] = useState(false)
  const [importNote, setImportNote] = useState<string | null>(null)
  const [hits, setHits] = useState<Map<string, IdentifierHit>>(new Map())
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState<string | null>(null)
  const scanRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setRows(value.map((r) => ({ ...r })))
    setOwnCost(value.some((r) => r.cost != null && r.cost !== unitCost))
    setPage(0); setScan(""); setPaste(""); setShowPaste(false); setImportNote(null); setHits(new Map()); setCheckError(null)
    setTimeout(() => scanRef.current?.focus(), 50)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const filled = rows.filter((r) => r.identifier.trim() !== "")
  const dups = useMemo(() => duplicateIdentifiers(rows.map((r) => r.identifier)), [rows])
  const blocking = filled.filter((r) => hits.get(normId(r.identifier))?.blocking)
  const pages = Math.max(1, Math.ceil(rows.length / PAGE))
  const costTotal = ownCost ? rows.reduce((s, r) => s + (Number(r.cost) || 0), 0) : unitCost * filled.length

  const patch = (i: number, p: Partial<UnitEntry>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const addMany = (list: UnitEntry[]) => {
    setRows((rs) => {
      // fill blank rows first, then append
      const out = [...rs]
      for (const u of list) {
        const blank = out.findIndex((r) => r.identifier.trim() === "")
        if (blank >= 0) out[blank] = { ...out[blank], ...u }
        else out.push(u)
      }
      setPage(Math.max(0, Math.ceil(out.length / PAGE) - 1))
      return out
    })
  }

  // typing a code and pressing Enter adds it and stays in the box
  const onScanKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return
    e.preventDefault()
    const v = scan.trim()
    if (!v) return
    addMany([{ identifier: v }])
    setScan("")
  }

  const importTable = (table: string[][], source: string) => {
    if (table.length === 0) { setImportNote(`${source}: nothing to read.`); return }
    const cols: ImportColumn<string>[] = [
      { key: "identifier", label, aliases: ["identifier", "serial", "serialnumber", "vin", "imei", "chassis", settings?.identifierKey ?? "serial"], required: true },
      { key: "cost", label: "Cost", aliases: ["unitcost", "price", "purchasecost", "amount"] },
      { key: "condition", label: "Condition", aliases: [] },
      { key: "notes", label: "Notes", aliases: ["note", "remarks"] },
      { key: "internalRef", label: "Stock reference", aliases: ["internalref", "stockno", "reference", "ref"] },
      ...extras.map((x) => ({ key: `x:${x.key}`, label: x.label, aliases: [x.key] })),
    ]
    // a header row is present when its first cell names a known column; otherwise column 1 is the identifier, column 2 the cost
    const hasHeader = mapImport(table, cols).found.includes("identifier")
    const mapped = hasHeader ? mapImport(table, cols) : mapImport([["identifier", "cost"], ...table], cols)
    const good: UnitEntry[] = []
    const bad: string[] = []
    let anyCost = false
    for (const r of mapped.rows) {
      if (r.errors.length) { bad.push(`line ${r.line - (hasHeader ? 0 : 1)}: ${r.errors.join(", ")}`); continue }
      const cost = r.values.cost != null ? parseAmount(r.values.cost) : null
      if (r.values.cost != null && cost == null) { bad.push(`line ${r.line}: cost "${r.values.cost}" is not a number`); continue }
      if (cost != null) anyCost = true
      const identifiers: Record<string, string> = {}
      extras.forEach((x) => { const v = r.values[`x:${x.key}`]; if (v) identifiers[x.key] = v })
      good.push({
        identifier: r.values.identifier!.trim(), cost, condition: r.values.condition ?? null, notes: r.values.notes ?? null,
        internalRef: r.values.internalRef ?? null, ...(Object.keys(identifiers).length ? { identifiers } : {}),
      })
    }
    if (anyCost) setOwnCost(true)
    addMany(good)
    setImportNote(`${source}: ${good.length} item${good.length === 1 ? "" : "s"} added${bad.length ? `, ${bad.length} skipped (${bad.slice(0, 5).join("; ")}${bad.length > 5 ? "…" : ""})` : ""}.`)
  }

  const onFile = async (f: File | undefined) => {
    if (!f) return
    try { importTable(await readTable(f), f.name) } catch (e) { setImportNote(e instanceof Error ? e.message : String(e)) }
  }

  const runCheck = async () => {
    setChecking(true); setCheckError(null)
    try {
      const res = await checkIdentifiers(productId, filled.map((r) => r.identifier))
      setHits(new Map(res.map((h) => [normId(h.value), h])))
    } catch (e: any) { setCheckError(e?.message ?? String(e)) } finally { setChecking(false) }
  }

  const save = async () => {
    // check against what is already recorded before handing the list back
    let found = hits
    try {
      const res = await checkIdentifiers(productId, filled.map((r) => r.identifier))
      found = new Map(res.map((h) => [normId(h.value), h]))
      setHits(found)
    } catch { /* approval checks again */ }
    if (filled.some((r) => found.get(normId(r.identifier))?.blocking)) return
    const out = rows.filter((r) => r.identifier.trim() !== "").map((r) => ({
      ...r, identifier: r.identifier.trim(), cost: ownCost ? (r.cost ?? null) : null,
    }))
    onSave(out)
    onOpenChange(false)
  }

  const shown = rows.slice(page * PAGE, page * PAGE + PAGE)
  const ready = filled.length === required && dups.size === 0 && blocking.length === 0
  const over = filled.length > required
  const pct = required > 0 ? Math.min(100, (filled.length / required) * 100) : 0
  const costCol = showCost && ownCost
  // one grid for the heading row and every item row, so the columns line up without a table
  const cols = ["2.25rem", "minmax(0,1.6fr)", ...extras.map(() => "minmax(0,1fr)"), ...(costCol ? ["8rem"] : []), "minmax(0,0.9fr)", "2rem"].join(" ")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Hash className="h-5 w-5 text-orange-600" />
            {productName}: the {required} item{required === 1 ? "" : "s"} received
          </DialogTitle>
          <DialogDescription>Each item gets its own {label.toLowerCase()}. Type them one by one, paste a list or import a CSV / Excel file.</DialogDescription>
        </DialogHeader>

        {/* how many are entered */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className={cn("flex items-center gap-1.5 font-medium", ready ? "text-emerald-700" : "text-amber-700")}>
              {ready ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              {filled.length} of {required} entered
            </span>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {filled.length < required && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">{required - filled.length} still to enter</span>}
              {over && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">{filled.length - required} too many</span>}
              {dups.size > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">{dups.size} duplicate{dups.size === 1 ? "" : "s"}</span>}
              {blocking.length > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">{blocking.length} already recorded</span>}
              {showCost && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">Total {fmtMoney(costTotal)}</span>}
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div className={cn("h-full rounded-full transition-all", over || dups.size || blocking.length ? "bg-rose-500" : ready ? "bg-emerald-500" : "bg-amber-500")}
              style={{ width: `${pct}%` }} />
          </div>
        </div>

        {/* ways to add items */}
        <div className="space-y-3 rounded-lg border border-orange-100 bg-orange-50/40 p-3">
          <div className="space-y-1">
            <Label htmlFor="scan" className="text-xs text-slate-600">Type a {label.toLowerCase()} and press Enter to add it</Label>
            <div className="relative">
              <Hash className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-orange-500" />
              <Input id="scan" ref={scanRef} className="h-10 bg-white pl-9 text-base" value={scan} placeholder={`${label}…`}
                onChange={(e) => setScan(e.target.value)} onKeyDown={onScanKey} autoComplete="off" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="bg-white" onClick={() => setShowPaste((v) => !v)}><ClipboardPaste className="mr-1 h-4 w-4" /> Paste a list</Button>
            <Button type="button" variant="outline" size="sm" className="bg-white" onClick={() => fileRef.current?.click()}><FileUp className="mr-1 h-4 w-4" /> Import CSV / Excel</Button>
            <input ref={fileRef} type="file" accept={TABLE_ACCEPT} className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = "" }} />
            <Button type="button" variant="outline" size="sm" className="bg-white" disabled={rows.length >= required}
              onClick={() => addMany(Array.from({ length: Math.max(1, required - rows.length) }, () => ({ identifier: "" })))}>
              <Plus className="mr-1 h-4 w-4" /> Add {Math.max(1, required - rows.length)} empty row{Math.max(1, required - rows.length) === 1 ? "" : "s"}
            </Button>
            {showCost && (
              <label className="ml-auto flex items-center gap-2 text-sm">
                <Switch checked={ownCost} onCheckedChange={setOwnCost} />
                Items have different costs {ownCost ? "" : <span className="text-slate-500">(each {fmtMoney(unitCost)})</span>}
              </label>
            )}
          </div>
          {showPaste && (
            <div className="space-y-2">
              <Textarea rows={4} className="bg-white" value={paste} onChange={(e) => setPaste(e.target.value)}
                placeholder={`One item per line. Optionally the cost after a comma or tab:\n${label} 001, 110000`} />
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setShowPaste(false)}>Close</Button>
                <Button type="button" size="sm" onClick={() => { importTable(parseCsv(paste), "Pasted list"); setPaste(""); setShowPaste(false) }}>Add these</Button>
              </div>
            </div>
          )}
          {importNote && <p className="rounded-md bg-white px-2 py-1.5 text-xs text-slate-600">{importNote}</p>}
        </div>

        {/* the items */}
        <div className="overflow-hidden rounded-lg border">
          <div className="grid items-center gap-2 border-b bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600" style={{ gridTemplateColumns: cols }}>
            <span>#</span>
            <span>{label}</span>
            {extras.map((x) => <span key={x.key}>{x.label}</span>)}
            {costCol && <span className="text-right">Cost</span>}
            <span>Condition</span>
            <span />
          </div>
          <div className="max-h-[38vh] divide-y overflow-y-auto">
            {shown.length === 0 && (
              <div className="flex flex-col items-center gap-1 py-8 text-sm text-slate-500">
                <Hash className="h-6 w-6 text-slate-300" />
                No items yet. Type the first one above.
              </div>
            )}
            {shown.map((r, k) => {
              const i = page * PAGE + k
              const n = normId(r.identifier)
              const hit = n ? hits.get(n) : undefined
              const dup = n ? dups.has(n) : false
              const bad = dup || !!hit?.blocking
              return (
                <div key={i} className={cn("px-3 py-1.5", bad ? "bg-rose-50" : i % 2 ? "bg-slate-50/40" : "bg-white")}>
                  <div className="grid items-center gap-2" style={{ gridTemplateColumns: cols }}>
                    <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-medium",
                      bad ? "bg-rose-100 text-rose-700" : n ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                      {i + 1}
                    </span>
                    <Input className="h-8 font-mono text-sm" value={r.identifier} placeholder={label}
                      onChange={(e) => patch(i, { identifier: e.target.value })} />
                    {extras.map((x) => (
                      <Input key={x.key} className="h-8 text-sm" value={r.identifiers?.[x.key] ?? ""} placeholder={x.label}
                        onChange={(e) => patch(i, { identifiers: { ...(r.identifiers ?? {}), [x.key]: e.target.value } })} />
                    ))}
                    {costCol && (
                      <NumberInput className="h-8 text-right text-sm" min="0" step="0.01" value={r.cost ?? ""} placeholder={String(unitCost)}
                        onChange={(e) => patch(i, { cost: e.target.value === "" ? null : Number(e.target.value) })} />
                    )}
                    <Input className="h-8 text-sm" value={r.condition ?? ""} placeholder="e.g. New" maxLength={60}
                      onChange={(e) => patch(i, { condition: e.target.value })} />
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Remove item"
                      onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                      <Trash2 className="h-4 w-4 text-rose-600" />
                    </Button>
                  </div>
                  {(dup || hit) && (
                    <p className={cn("mt-1 pl-10 text-[11px]", bad ? "text-rose-700" : "text-sky-700")}>
                      {dup ? "Entered more than once in this list."
                        : hit?.blocking ? `Already ${hit.ownership === "Owned" ? "in stock" : "recorded"} as ${hit.productName}.`
                        : `Known item (${hit?.disposition ?? "not in stock"}): this records it being bought back.`}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
          {(pages > 1 || filled.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-slate-50 px-3 py-2">
              <div className="flex items-center gap-2">
                {pages > 1 && (
                  <>
                    <Button type="button" size="sm" variant="outline" className="h-7" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                    <span className="text-xs text-slate-600">Page {page + 1} of {pages}</span>
                    <Button type="button" size="sm" variant="outline" className="h-7" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</Button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                {checkError && <span className="text-xs text-amber-700">{checkError}</span>}
                <Button type="button" size="sm" variant="ghost" className="h-7" onClick={runCheck} disabled={checking || filled.length === 0}>
                  {checking ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Search className="mr-1 h-4 w-4" />} Check against items on record
                </Button>
              </div>
            </div>
          )}
        </div>

        {costCol && filled.length > 0 && Math.abs(costTotal - unitCost * required) > 0.005 && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            The items add up to {fmtMoney(costTotal)}; the line says {fmtMoney(unitCost * required)}. On saving, the line&apos;s cost per item becomes their average.
          </p>
        )}

        <DialogFooter className="items-center">
          <p className="mr-auto text-xs text-slate-500">A draft may be saved unfinished. Approval needs every item entered.</p>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={dups.size > 0 || blocking.length > 0}>Keep these items</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
