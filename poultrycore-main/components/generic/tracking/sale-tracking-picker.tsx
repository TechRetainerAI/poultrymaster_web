"use client"

// 705: under a sale line of a Batch / Serial item: which batches or which exact
// items leave. Batches left unchosen are suggested on approval by the item's
// pick method (earliest expiry first); items must always be chosen. The
// database checks again (blocked, expired, reserved, already sold).

import { useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, CheckCircle2, Layers, Loader2, Hash, Search, Wand2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberInput } from "@/components/ui/number-input"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { normId } from "@/lib/generic/tracking"
import {
  getProductBatches, searchUnits, trackingBase, trackingCall,
  type InventoryBatch, type InventoryUnit, type TrackingMethod, type TrackingSettings,
} from "@/lib/api/generic-inventory-tracking"

const fmtQty = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(n)

/** What a sale line sends: batches with quantities, or the chosen items (identifier kept for display). */
export type SalePick = { batchId: number; quantity: number; label?: string } | { unitId: number; identifier?: string }

export const pickCount = (method: TrackingMethod, rows: SalePick[] | null | undefined) =>
  method === "Serial" ? (rows ?? []).length : (rows ?? []).reduce((s, r) => s + (Number((r as any).quantity) || 0), 0)

export function SaleTrackingPicker({
  method, productId, productName, unit, required, value, onChange, settings, scope, purpose = "sale",
}: {
  /** "removal": write-offs may take blocked / expired batches and unavailable items, and must always say which */
  purpose?: "sale" | "removal"
  method: TrackingMethod | undefined
  productId: number | undefined
  productName: string
  unit: string
  /** quantity in the stock unit */
  required: number
  value: SalePick[] | null | undefined
  onChange: (rows: SalePick[]) => void
  settings?: Partial<TrackingSettings> | null
  /** the line's project scope, so suggestions and searches stay inside it */
  scope?: { kind: "General" | "Project"; projectId?: number | null } | null
}) {
  const [open, setOpen] = useState(false)
  if (!productId || !method || method === "Quantity") return null
  const serial = method === "Serial"
  const n = pickCount(method, value)
  const done = Math.abs(n - required) < 0.0005
  const manual = settings?.pickMethod === "Manual"
  const auto = !serial && n === 0 && !manual && purpose === "sale"
  const ok = done || auto
  return (
    <div className="mt-1">
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} disabled={required <= 0}
        className={cn("h-7 gap-1.5 px-2 text-xs", ok ? "border-emerald-300 text-emerald-800" : "border-amber-300 text-amber-800")}>
        {serial ? <Hash className="h-3.5 w-3.5" /> : <Layers className="h-3.5 w-3.5" />}
        {serial ? `${settings?.identifierLabel || "Items"}: ${n} of ${fmtQty(required)} chosen`
          : auto ? `Batches: suggested on approval (${settings?.pickMethod === "FIFO" ? "earliest received" : "earliest expiry"} first)`
          : `Batches: ${fmtQty(n)} of ${fmtQty(required)} ${unit}`}
        {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
      </Button>
      {serial && (value ?? []).length > 0 && (
        <p className="mt-0.5 truncate text-[11px] text-slate-600">
          {(value ?? []).map((v) => ("identifier" in v && v.identifier) || `#${(v as any).unitId}`).join(", ")}
        </p>
      )}
      {serial
        ? <UnitPickDialog open={open} onOpenChange={setOpen} productId={productId} productName={productName} required={required}
            value={(value ?? []) as { unitId: number; identifier?: string }[]} onSave={onChange} label={settings?.identifierLabel || "Serial number"} scope={scope} removal={purpose === "removal"} />
        : <BatchPickDialog open={open} onOpenChange={setOpen} productId={productId} productName={productName} unit={unit} required={required}
            value={(value ?? []) as { batchId: number; quantity: number }[]} onSave={onChange} scope={scope} removal={purpose === "removal"} />}
    </div>
  )
}

function BatchPickDialog({ open, onOpenChange, productId, productName, unit, required, value, onSave, scope, removal = false }: {
  removal?: boolean
  open: boolean; onOpenChange: (v: boolean) => void; productId: number; productName: string; unit: string; required: number
  value: { batchId: number; quantity: number }[]; onSave: (rows: SalePick[]) => void
  scope?: { kind: "General" | "Project"; projectId?: number | null } | null
}) {
  const [batches, setBatches] = useState<InventoryBatch[] | null>(null)
  const [qty, setQty] = useState<Record<number, number>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setBatches(null); setErr(null)
    setQty(Object.fromEntries(value.map((v) => [v.batchId, v.quantity])))
    getProductBatches(productId).then(setBatches).catch((e) => { setBatches([]); setErr(e?.message ?? String(e)) })
  }, [open, productId]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = Object.values(qty).reduce((s, q) => s + (Number(q) || 0), 0)
  const suggest = async () => {
    try {
      const qs = new URLSearchParams({ quantity: String(required) })
      if (scope?.kind) qs.append("scopeKind", scope.kind)
      if (scope?.projectId) qs.append("projectId", String(scope.projectId))
      const rows = await trackingCall<{ batchId: number; quantity: number }[]>("GET", `${trackingBase()}/products/${productId}/batch-pick?${qs}`)
      setQty(Object.fromEntries(rows.map((r) => [r.batchId, r.quantity])))
      if (rows.reduce((s, r) => s + r.quantity, 0) < required - 0.0005) setErr("Not enough sellable stock in batches for the whole quantity.")
    } catch (e: any) { setErr(e?.message ?? String(e)) }
  }
  const done = Math.abs(total - required) < 0.0005
  const over = total > required + 0.0005
  const pct = required > 0 ? Math.min(100, (total / required) * 100) : 0
  const left = Math.max(0, required - total)
  const fmtDate = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null)
  const setTake = (id: number, v: number) => setQty((q) => ({ ...q, [id]: v }))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-5 w-5 text-orange-600" />Which batches of {productName}?</DialogTitle>
          <DialogDescription>
            Choose the batches the {fmtQty(required)} {unit} {removal ? "come from" : "are sold from"}{removal ? "." : ", or leave them all empty to have them suggested on approval."}
          </DialogDescription>
        </DialogHeader>

        {/* how much is chosen */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className={cn("flex items-center gap-1.5 font-medium", done ? "text-emerald-700" : over ? "text-rose-700" : "text-amber-700")}>
              {done ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              {fmtQty(total)} of {fmtQty(required)} {unit} chosen
            </span>
            <div className="flex items-center gap-2">
              {left > 0.0005 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700">{fmtQty(left)} still to choose</span>}
              {over && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs text-rose-700">{fmtQty(total - required)} too many</span>}
              <Button type="button" variant="outline" size="sm" className="h-7" onClick={suggest}><Wand2 className="mr-1 h-3.5 w-3.5" /> Suggest</Button>
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div className={cn("h-full rounded-full transition-all", over ? "bg-rose-500" : done ? "bg-emerald-500" : "bg-amber-500")} style={{ width: `${pct}%` }} />
          </div>
        </div>

        {err && <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">{err}</p>}

        <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
          {batches === null && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>}
          {batches?.length === 0 && (
            <div className="flex flex-col items-center gap-1 py-8 text-sm text-slate-500">
              <Layers className="h-6 w-6 text-slate-300" />No batch has stock.
            </div>
          )}
          {batches?.map((b) => {
            const unusable = !removal && (b.status === "Blocked" || b.expired)
            const avail = removal ? b.qtyOnHand : b.available
            const take = Number(qty[b.batchId]) || 0
            const tooMuch = take > avail + 0.0005
            return (
              <div key={b.batchId} className={cn("rounded-lg border p-3 transition-colors",
                unusable ? "border-slate-200 bg-slate-50 opacity-70" : tooMuch ? "border-rose-300 bg-rose-50/40" : take > 0 ? "border-emerald-300 bg-emerald-50/40" : "border-slate-200 bg-white")}>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-900">Batch {b.lotNumber ?? b.internalRef}</span>
                      {b.isPreTracking && <span className="text-xs text-slate-500">(before tracking)</span>}
                      {b.status === "Blocked" && <Badge variant="destructive">Blocked</Badge>}
                      {b.expired && <Badge variant="destructive">Expired</Badge>}
                      {!b.expired && b.expiringSoon && <Badge variant="outline" className="border-amber-400 text-amber-800">Expires soon</Badge>}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      {b.expiryDate ? <>Expires {fmtDate(b.expiryDate)}</> : "No expiry date"}
                      <span className="mx-1.5 text-slate-300">·</span>
                      <strong className="text-slate-800">{fmtQty(avail)}</strong> {unit} available
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!unusable && avail > 0 && (
                      <Button type="button" variant="ghost" size="sm" className="h-8 text-xs"
                        onClick={() => setTake(b.batchId, Math.min(avail, take + left))} disabled={left <= 0.0005}>
                        Take the rest
                      </Button>
                    )}
                    <div className="w-28">
                      <NumberInput className={cn("h-9 text-right font-medium", tooMuch && "border-rose-400")} min="0" step="0.001" disabled={unusable}
                        placeholder="0" value={qty[b.batchId] ?? ""} onChange={(e) => setTake(b.batchId, Number(e.target.value) || 0)} />
                    </div>
                  </div>
                </div>
                {tooMuch && <p className="mt-1.5 flex items-center gap-1 text-xs text-rose-700"><AlertTriangle className="h-3 w-3" />Only {fmtQty(avail)} {unit} available in this batch.</p>}
                {unusable && <p className="mt-1.5 text-xs text-slate-500">{b.status === "Blocked" ? "Blocked batches can't be sold." : "Expired stock can't be sold."}</p>}
              </div>
            )
          })}
        </div>

        <DialogFooter className="items-center">
          {!removal && <Button variant="ghost" className="mr-auto" onClick={() => { onSave([]); onOpenChange(false) }}>Suggest on approval</Button>}
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={total > 0 && !done}
            onClick={() => {
              onSave(Object.entries(qty).filter(([, q]) => q > 0).map(([id, q]) => {
                const b = batches?.find((x) => x.batchId === Number(id))
                return { batchId: Number(id), quantity: q, label: b?.lotNumber ?? b?.internalRef }
              }))
              onOpenChange(false)
            }}>Keep these batches</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function UnitPickDialog({ open, onOpenChange, productId, productName, required, value, onSave, label, scope, removal = false }: {
  removal?: boolean
  open: boolean; onOpenChange: (v: boolean) => void; productId: number; productName: string; required: number
  value: { unitId: number; identifier?: string }[]; onSave: (rows: SalePick[]) => void; label: string
  scope?: { kind: "General" | "Project"; projectId?: number | null } | null
}) {
  const [q, setQ] = useState("")
  const [rows, setRows] = useState<InventoryUnit[] | null>(null)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [picked, setPicked] = useState<Map<number, string>>(new Map())
  const [note, setNote] = useState<string | null>(null)
  const scanRef = useRef<HTMLInputElement>(null)
  const scopeQ = useMemo(() => (scope?.kind ? { scopeKind: scope.kind, projectId: scope.projectId ?? null } : {}), [scope?.kind, scope?.projectId])

  useEffect(() => {
    if (!open) return
    setPicked(new Map(value.map((v) => [v.unitId, v.identifier ?? `#${v.unitId}`]))); setQ(""); setPage(0); setNote(null)
    setTimeout(() => scanRef.current?.focus(), 50)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return
    let gone = false
    setRows(null)
    const t = setTimeout(() => {
      searchUnits({ productId, search: q, ...(removal ? { owned: true } : { available: true }), page, pageSize: 25, ...scopeQ })
        .then((r) => { if (!gone) { setRows(r.rows); setTotal(r.total) } })
        .catch((e) => { if (!gone) { setRows([]); setNote(e?.message ?? String(e)) } })
    }, 250)
    return () => { gone = true; clearTimeout(t) }
  }, [open, q, page, productId, scopeQ, removal])

  const toggle = (u: InventoryUnit) => setPicked((m) => {
    const next = new Map(m)
    if (next.has(u.unitId)) next.delete(u.unitId)
    else next.set(u.unitId, u.identifier)
    return next
  })
  // typing the full identifier and pressing Enter picks the exact match
  const onKey = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !q.trim()) return
    e.preventDefault()
    const r = await searchUnits({ productId, search: q, ...(removal ? { owned: true } : { available: true }), pageSize: 5, ...scopeQ }).catch(() => null)
    const hit = r?.rows.find((u) => normId(u.identifier) === normId(q))
    if (hit) { setPicked((m) => new Map(m).set(hit.unitId, hit.identifier)); setNote(`${hit.identifier} added.`); setQ("") }
    else setNote(`No available ${productName} with ${label.toLowerCase()} ${q.trim()}.`)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Which {productName}?</DialogTitle>
          <DialogDescription>Choose the {required} item{required === 1 ? "" : "s"} sold. Only items in stock and not reserved are listed.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input ref={scanRef} className="pl-8" placeholder={`Search the ${label.toLowerCase()}`} value={q}
            onChange={(e) => { setQ(e.target.value); setPage(0) }} onKeyDown={onKey} />
        </div>
        {note && <p className="text-xs text-slate-600">{note}</p>}
        <div className="max-h-[45vh] overflow-auto rounded border">
          <Table>
            <TableHeader><TableRow>
              <TableHead className="w-[40px]" /><TableHead>{label}</TableHead><TableHead>Other details</TableHead><TableHead>Condition</TableHead><TableHead>Held by</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows === null && <TableRow><TableCell colSpan={5} className="py-6 text-center"><Loader2 className="mx-auto h-4 w-4 animate-spin" /></TableCell></TableRow>}
              {rows?.length === 0 && <TableRow><TableCell colSpan={5} className="py-6 text-center text-sm text-slate-500">No available items match.</TableCell></TableRow>}
              {rows?.map((u) => (
                <TableRow key={u.unitId} className="cursor-pointer" onClick={() => toggle(u)}>
                  <TableCell><Checkbox checked={picked.has(u.unitId)} onCheckedChange={() => toggle(u)} aria-label={`Choose ${u.identifier}`} /></TableCell>
                  <TableCell className="font-mono text-sm">{u.identifier}</TableCell>
                  <TableCell className="text-xs text-slate-600">{Object.values(u.identifiers ?? {}).join(" · ") || u.internalRef || "—"}</TableCell>
                  <TableCell className="text-xs">{u.condition ?? "—"}</TableCell>
                  <TableCell className="text-xs">{u.scope ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center justify-between text-sm">
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <span className="text-xs text-slate-600">{total} available</span>
            <Button type="button" size="sm" variant="outline" disabled={(page + 1) * 25 >= total} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
          <span className={cn(picked.size === required ? "text-emerald-700" : "text-amber-700")}>{picked.size} of {required} chosen</span>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={picked.size > required}
            onClick={() => { onSave([...picked].map(([unitId, identifier]) => ({ unitId, identifier }))); onOpenChange(false) }}>
            Keep {picked.size} item{picked.size === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
