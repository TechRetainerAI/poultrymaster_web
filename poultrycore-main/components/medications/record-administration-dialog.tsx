"use client"

// Record Administration: what was actually given to birds.
//
// One save does everything: each product line is split across the flocks it
// covered and posted as a medication line on each flock's production record
// for the day (a non-production record is made where none exists yet). The
// database draws the stock once (earliest expiry first, or the lot chosen
// here), costs it, attributes it to the flock and its batch, and -- only for
// stock still carried as inventory value -- recognises the expense once.
//
// The software records; it does not prescribe. Dose instructions are what the
// label or vet says, typed in. Withdrawal comes from the product's saved
// figure or what is entered here; with neither it is "Not verified".

import { useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, ChevronDown, ChevronUp, Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ReasonSelect } from "@/components/ui/reason-select"
import { TREATMENT_REASONS } from "@/lib/reversal-reasons"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { getUserContext } from "@/lib/api/config"
import { getHealthRecords, type HealthRecord } from "@/lib/api/health"
import {
  ADMIN_TYPES, InsufficientStockError, ROUTES,
  listFlockOptions, listUsableLots, newRequestKey, postAdministration, splitQuantity,
  type AdministrationPayload, type FlockOption, type MedicineStockRow, type UsableLot,
} from "@/lib/api/medications"

export interface AdministrationPrefill {
  itemId?: number | null
  flockId?: number | null
  type?: AdministrationPayload["type"]
  reason?: string
  healthRecordId?: number | null
  lifecycle?: { flockId: number; milestoneId: number; occurrence: number; title: string } | null
}

type Basis = "ByBirds" | "Equally" | "Percent" | "Manual"
type Scope = "Flock" | "Batch" | "Flocks"

interface LineDraft {
  key: number
  itemId: number | null
  total: string
  lotId: number | null
  lotReason: string
  dose: string
  egg: string
  meat: string
  manual: Record<number, string>
}

const num = (s: string) => { const n = Number(s); return Number.isFinite(n) ? n : 0 }
const fmtQ = (n: number) => (Math.round(n * 10000) / 10000).toLocaleString(undefined, { maximumFractionDigits: 4 })

let lineSeq = 1
const blankLine = (itemId: number | null = null): LineDraft =>
  ({ key: lineSeq++, itemId, total: "", lotId: null, lotReason: "", dose: "", egg: "", meat: "", manual: {} })

export function RecordAdministrationDialog({
  open, onOpenChange, stock, businessDate, prefill, onSaved,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  stock: MedicineStockRow[]
  businessDate: string
  prefill?: AdministrationPrefill | null
  onSaved: (id: number) => void | Promise<void>
}) {
  const { toast } = useToast()
  const fmt = useFmt()
  const products = useMemo(() => stock.filter((s) => s.isactive && s.isadministrable), [stock])

  const [date, setDate] = useState(businessDate)
  const [type, setType] = useState<AdministrationPayload["type"]>("Medication")
  const [route, setRoute] = useState<string>("")
  const [reason, setReason] = useState("")
  const [scope, setScope] = useState<Scope>("Flock")
  const [batchId, setBatchId] = useState<number | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [basis, setBasis] = useState<Basis>("ByBirds")
  const [percent, setPercent] = useState<Record<number, string>>({})
  const [lines, setLines] = useState<LineDraft[]>([blankLine()])
  const [more, setMore] = useState(false)
  const [time, setTime] = useState("")
  const [responsible, setResponsible] = useState("")
  const [vet, setVet] = useState("")
  const [notes, setNotes] = useState("")
  const [healthRecordId, setHealthRecordId] = useState<number | null>(null)
  const [flocks, setFlocks] = useState<FlockOption[]>([])
  const [flocksLoading, setFlocksLoading] = useState(false)
  const [lots, setLots] = useState<Record<number, UsableLot[]>>({})
  const [health, setHealth] = useState<HealthRecord[]>([])
  const [saving, setSaving] = useState(false)
  const requestKey = useRef(newRequestKey())

  // Fresh form each time it opens. The request key lives as long as this
  // opening: a double click or a retry after a timeout sends the same key and
  // the server returns the first administration instead of a second one.
  useEffect(() => {
    if (!open) return
    requestKey.current = newRequestKey()
    setDate(businessDate)
    setType(prefill?.type ?? (prefill?.lifecycle ? "Vaccination" : "Medication"))
    setRoute("")
    setReason(prefill?.reason ?? (prefill?.lifecycle ? "Routine vaccination" : ""))
    const f = prefill?.lifecycle?.flockId ?? prefill?.flockId ?? null
    setScope("Flock")
    setBatchId(null)
    setSelected(f ? [f] : [])
    setBasis("ByBirds")
    setPercent({})
    setLines([blankLine(prefill?.itemId ?? null)])
    setMore(!!prefill?.healthRecordId)
    setTime(""); setResponsible(""); setVet(""); setNotes("")
    setHealthRecordId(prefill?.healthRecordId ?? null)
    setLots({})
  }, [open, businessDate, prefill])

  // Flocks that can be treated on the date.
  useEffect(() => {
    if (!open || !date) return
    let live = true
    setFlocksLoading(true)
    listFlockOptions(date)
      .then((r) => { if (live) setFlocks(r) })
      .catch((e) => { if (live) toast({ title: "Could not load flocks", description: e?.message, variant: "destructive" }) })
      .finally(() => { if (live) setFlocksLoading(false) })
    return () => { live = false }
  }, [open, date, toast])

  // Usable lots per product for the date (expired / quarantined left out by the server).
  const itemIds = lines.map((l) => l.itemId).filter((x): x is number => !!x)
  const itemKey = itemIds.join(",")
  useEffect(() => {
    if (!open || !date || itemIds.length === 0) return
    let live = true
    Promise.all(itemIds.map((id) => listUsableLots(id, date).then((r) => [id, r] as const)))
      .then((pairs) => { if (live) setLots(Object.fromEntries(pairs)) })
      .catch(() => {})
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, date, itemKey])

  // Health records of the chosen flocks (last 90 days) to link to.
  const selectedKey = selected.join(",")
  useEffect(() => {
    if (!open || !more) return
    const { userId, farmId } = getUserContext()
    if (!farmId) return
    let live = true
    getHealthRecords(userId, farmId).then((r) => {
      if (!live || !r.success || !r.data) return
      const since = new Date(date); since.setDate(since.getDate() - 90)
      const keep = r.data.filter((h) =>
        (selected.length === 0 || (h.flockId != null && selected.includes(h.flockId)) || h.id === healthRecordId)
        && new Date(h.recordDate) >= since)
      setHealth(keep.sort((a, b) => (b.recordDate ?? "").localeCompare(a.recordDate ?? "")).slice(0, 50))
    }).catch(() => {})
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, more, selectedKey, date])

  const batches = useMemo(() => {
    const m = new Map<number, string>()
    flocks.forEach((f) => { if (f.batchid) m.set(f.batchid, f.batchname ?? `Batch ${f.batchid}`) })
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [flocks])

  const targets = useMemo(() => flocks.filter((f) => selected.includes(f.flockid)), [flocks, selected])
  const multi = targets.length > 1
  const effBasis: Basis = multi ? basis : "Manual"
  const percentTotal = targets.reduce((a, t) => a + num(percent[t.flockid] ?? ""), 0)

  function chooseScope(s: Scope) {
    setScope(s)
    setBatchId(null)
    setSelected(s === "Flock" ? selected.slice(0, 1) : selected)
  }
  function chooseBatch(id: number) {
    setBatchId(id)
    setSelected(flocks.filter((f) => f.batchid === id && f.recordstatus !== "Duplicate").map((f) => f.flockid))
  }
  function toggleFlock(id: number, on: boolean) {
    if (scope === "Flock") { setSelected(on ? [id] : []); return }
    setSelected((cur) => (on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id)))
  }

  /** Per line, per flock: the quantity that will post. */
  function lineSplit(l: LineDraft): { flockId: number; quantity: number }[] {
    if (targets.length === 0) return []
    if (!multi) return [{ flockId: targets[0].flockid, quantity: num(l.total) }]
    if (effBasis === "Manual") return targets.map((t) => ({ flockId: t.flockid, quantity: num(l.manual[t.flockid] ?? "") }))
    return splitQuantity(num(l.total), targets.map((t) => ({ flockId: t.flockid, birds: t.birds, percent: num(percent[t.flockid] ?? "") })),
      effBasis as "ByBirds" | "Equally" | "Percent")
  }

  function product(id: number | null) { return products.find((p) => p.itemid === id) }

  function setLine(key: number, patch: Partial<LineDraft>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }
  function pickProduct(key: number, itemId: number) {
    const p = product(itemId)
    setLine(key, {
      itemId, lotId: null, lotReason: "",
      // The product's own saved figures, shown for review -- never invented.
      egg: p?.eggwithdrawaldays != null ? String(p.eggwithdrawaldays) : "",
      meat: p?.meatwithdrawaldays != null ? String(p.meatwithdrawaldays) : "",
    })
    if (/vaccin/i.test(p?.category ?? "") && type === "Medication") setType("Vaccination")
  }

  const problems: string[] = []
  if (!date) problems.push("Enter the date.")
  if (targets.length === 0) problems.push("Choose the flock(s) treated.")
  if (scope === "Batch" && !batchId) problems.push("Choose the batch.")
  if (multi && effBasis === "Percent" && Math.abs(percentTotal - 100) > 0.01) problems.push(`Shares add up to ${fmtQ(percentTotal)}%, not 100%.`)
  lines.forEach((l, i) => {
    const p = product(l.itemId)
    if (!p) { problems.push(`Line ${i + 1}: choose the product.`); return }
    const split = lineSplit(l)
    const total = split.reduce((a, s) => a + s.quantity, 0)
    if (!(total > 0)) problems.push(`${p.itemname}: enter the quantity used.`)
    const usable = (lots[p.itemid] ?? []).reduce((a, x) => a + x.availableqty, 0)
    if (lots[p.itemid] && total > usable + 0.0005) problems.push(`${p.itemname}: only ${fmtQ(usable)} ${p.unitofmeasure ?? ""} usable on ${date}.`)
    if (l.lotId) {
      const lot = (lots[p.itemid] ?? []).find((x) => x.lotid === l.lotId)
      if (lot && total > lot.availableqty + 0.0005) problems.push(`${p.itemname}: the chosen lot has only ${fmtQ(lot.availableqty)} left.`)
      if (lot && !lot.issuggested && !l.lotReason.trim()) problems.push(`${p.itemname}: say why this lot is used instead of the one expiring first.`)
    }
  })
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) problems.push("The same product is on two lines.")

  async function save() {
    if (problems.length || saving) return
    const payload: AdministrationPayload = {
      date, time: time || null, type, route: route || null, reason: reason || null,
      healthRecordId, scope: multi ? (scope === "Batch" ? "Batch" : "Flocks") : "Flock",
      batchId: scope === "Batch" ? batchId : null,
      splitBasis: multi ? effBasis : null,
      responsible: responsible || null, veterinarian: vet || null, notes: notes || null,
      requestKey: requestKey.current,
      lifecycle: prefill?.lifecycle ? { flockId: prefill.lifecycle.flockId, milestoneId: prefill.lifecycle.milestoneId, occurrence: prefill.lifecycle.occurrence } : null,
      lines: lines.map((l) => ({
        itemId: l.itemId!,
        lotId: l.lotId, lotReason: l.lotReason || null,
        doseInstructions: l.dose || null,
        eggWithdrawalDays: l.egg === "" ? null : num(l.egg),
        meatWithdrawalDays: l.meat === "" ? null : num(l.meat),
        targets: lineSplit(l).filter((s) => s.quantity > 0).map((s) => ({
          flockId: s.flockId, quantity: s.quantity, birds: targets.find((t) => t.flockid === s.flockId)?.birds ?? null,
        })),
      })),
    }
    setSaving(true)
    try {
      const r = await postAdministration(payload)
      toast({ title: "Administration recorded", description: "Stock, flock records and costs were updated." })
      onOpenChange(false)
      await onSaved(r.administrationId)
    } catch (e: any) {
      toast({
        title: e instanceof InsufficientStockError ? "Not enough usable stock" : "Could not record",
        description: e?.message, variant: "destructive",
      })
    } finally {
      setSaving(false)
    }
  }

  const noRecordCount = targets.filter((t) => t.recordstatus === "None").length

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{prefill?.lifecycle ? `Record vaccination: ${prefill.lifecycle.title}` : "Record administration"}</DialogTitle>
          <DialogDescription>
            What was actually given. Saving takes the stock, adds it to each flock&apos;s day and costs it — once.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* When and what kind */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="adm-date">Date given</Label>
              <Input id="adm-date" type="date" value={date} max={businessDate} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Type</Label>
              <Select value={type} onValueChange={(v) => setType(v as AdministrationPayload["type"])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{ADMIN_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>How it was given</Label>
              <Select value={route || "none"} onValueChange={(v) => setRoute(v === "none" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not recorded</SelectItem>
                  {ROUTES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Reason</Label>
              <ReasonSelect options={TREATMENT_REASONS} value={reason} onChange={setReason} placeholder="Choose" />
            </div>
          </div>

          {/* Birds */}
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-slate-800">Birds treated</span>
              {(["Flock", "Batch", "Flocks"] as Scope[]).map((s) => (
                <button key={s} type="button" onClick={() => chooseScope(s)} disabled={!!prefill?.lifecycle && s !== "Flock"}
                  className={cn("rounded-full border px-3 py-1 text-xs", scope === s ? "border-violet-600 bg-violet-50 text-violet-800" : "border-slate-200 text-slate-600 hover:bg-slate-50", !!prefill?.lifecycle && s !== "Flock" && "opacity-40")}>
                  {s === "Flock" ? "One flock" : s === "Batch" ? "Whole batch" : "Several flocks"}
                </button>
              ))}
              {flocksLoading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
            </div>

            {scope === "Batch" && (
              <Select value={batchId ? String(batchId) : ""} onValueChange={(v) => chooseBatch(Number(v))}>
                <SelectTrigger className="mb-2 max-w-xs"><SelectValue placeholder="Choose the batch" /></SelectTrigger>
                <SelectContent>{batches.map(([id, name]) => <SelectItem key={id} value={String(id)}>{name}</SelectItem>)}</SelectContent>
              </Select>
            )}

            {scope === "Flock" ? (
              <Select value={selected[0] ? String(selected[0]) : ""} onValueChange={(v) => setSelected([Number(v)])} disabled={!!prefill?.lifecycle}>
                <SelectTrigger className="max-w-md"><SelectValue placeholder={flocks.length ? "Choose the flock" : "No active flocks on this date"} /></SelectTrigger>
                <SelectContent>
                  {flocks.filter((f) => f.recordstatus !== "Duplicate").map((f) => (
                    <SelectItem key={f.flockid} value={String(f.flockid)}>
                      {f.flockname}{f.batchname ? ` · ${f.batchname}` : ""}{f.birds ? ` · ${f.birds.toLocaleString()} birds` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="max-h-48 space-y-1 overflow-y-auto">
                {flocks.filter((f) => scope === "Flocks" || f.batchid === batchId).map((f) => (
                  <label key={f.flockid} className={cn("flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50", f.recordstatus === "Duplicate" && "opacity-50")}>
                    <Checkbox checked={selected.includes(f.flockid)} disabled={f.recordstatus === "Duplicate"}
                      onCheckedChange={(c) => toggleFlock(f.flockid, c === true)} />
                    <span className="flex-1">{f.flockname}{scope === "Flocks" && f.batchname ? <span className="text-slate-500"> · {f.batchname}</span> : null}</span>
                    <span className="tabular-nums text-xs text-slate-500">{f.birds?.toLocaleString() ?? "–"} birds</span>
                    {f.recordstatus === "Duplicate" && <span className="text-xs text-rose-600">two records that day</span>}
                  </label>
                ))}
              </div>
            )}

            {multi && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-600">Share it</span>
                {(["ByBirds", "Equally", "Percent", "Manual"] as Basis[]).map((b) => (
                  <button key={b} type="button" onClick={() => setBasis(b)}
                    className={cn("rounded-full border px-2.5 py-0.5", basis === b ? "border-violet-600 bg-violet-50 text-violet-800" : "border-slate-200 text-slate-600")}>
                    {b === "ByBirds" ? "By birds" : b === "Equally" ? "Equally" : b === "Percent" ? "By %" : "Type each"}
                  </button>
                ))}
              </div>
            )}
            {multi && basis === "Percent" && (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {targets.map((t) => (
                  <div key={t.flockid} className="flex items-center gap-1 text-xs">
                    <span className="w-28 truncate">{t.flockname}</span>
                    <Input className="h-8 w-20" inputMode="decimal" value={percent[t.flockid] ?? ""} onChange={(e) => setPercent({ ...percent, [t.flockid]: e.target.value })} />%
                  </div>
                ))}
                <div className={cn("text-xs", Math.abs(percentTotal - 100) > 0.01 ? "text-rose-600" : "text-emerald-700")}>Total {fmtQ(percentTotal)}%</div>
              </div>
            )}
            {noRecordCount > 0 && (
              <p className="mt-2 text-xs text-slate-500">
                {noRecordCount === 1 ? "One flock has" : `${noRecordCount} flocks have`} no production record for {date} yet. One is made to hold the medicine;
                it does not count as production filled in.
              </p>
            )}
          </div>

          {/* Products */}
          {lines.map((l, i) => {
            const p = product(l.itemId)
            const ls = p ? lots[p.itemid] ?? [] : []
            const chosen = ls.find((x) => x.lotid === l.lotId)
            const suggested = ls.find((x) => x.issuggested)
            const split = lineSplit(l)
            const total = split.reduce((a, s) => a + s.quantity, 0)
            const unitCost = (chosen ?? suggested)?.unitcost ?? 0
            return (
              <div key={l.key} className="space-y-3 rounded-lg border border-slate-200 p-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr_auto]">
                  <div className="space-y-1">
                    <Label>Product {lines.length > 1 ? i + 1 : ""}</Label>
                    <Select value={l.itemId ? String(l.itemId) : ""} onValueChange={(v) => pickProduct(l.key, Number(v))}>
                      <SelectTrigger><SelectValue placeholder={products.length ? "Choose medicine or vaccine" : "No medicines in stock yet"} /></SelectTrigger>
                      <SelectContent>
                        {products.map((s) => (
                          <SelectItem key={s.itemid} value={String(s.itemid)}>
                            {s.itemname} · {fmtQ(s.usable)} {s.unitofmeasure ?? ""} usable
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {!multi || effBasis !== "Manual" ? (
                    <div className="space-y-1">
                      <Label>Quantity used{p?.unitofmeasure ? ` (${p.unitofmeasure})` : ""}</Label>
                      <Input inputMode="decimal" value={l.total} onChange={(e) => setLine(l.key, { total: e.target.value })} placeholder="0" />
                    </div>
                  ) : <div />}
                  {lines.length > 1 && (
                    <Button type="button" variant="ghost" size="icon" className="self-end" onClick={() => setLines(lines.filter((x) => x.key !== l.key))} aria-label="Remove product">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>

                {p && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label>Lot</Label>
                      <Select value={l.lotId ? String(l.lotId) : "auto"} onValueChange={(v) => setLine(l.key, { lotId: v === "auto" ? null : Number(v), lotReason: "" })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="auto">Earliest expiry first{suggested ? ` (${suggested.lotnumber ?? "lot #" + suggested.lotid}${suggested.expirydate ? ", exp " + suggested.expirydate : ""})` : ""}</SelectItem>
                          {ls.map((x) => (
                            <SelectItem key={x.lotid} value={String(x.lotid)}>
                              {x.lotnumber ?? `Lot #${x.lotid}`} · {fmtQ(x.availableqty)} left · {x.expirydate ? `exp ${x.expirydate}` : "no expiry recorded"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {ls.length === 0 && <p className="text-xs text-rose-600">No usable lot on {date}: expired, quarantined or none in stock.</p>}
                    </div>
                    {chosen && !chosen.issuggested && (
                      <div className="space-y-1">
                        <Label>Why this lot?</Label>
                        <Input value={l.lotReason} onChange={(e) => setLine(l.key, { lotReason: e.target.value })} placeholder="e.g. bottle already opened" />
                      </div>
                    )}
                    <div className="space-y-1 sm:col-span-2">
                      <Label>Dose instructions (from the label or vet)</Label>
                      <Input value={l.dose} onChange={(e) => setLine(l.key, { dose: e.target.value })} placeholder="As written on the label or by the vet" />
                    </div>
                    <div className="space-y-1">
                      <Label>Egg withdrawal (days)</Label>
                      <Input inputMode="numeric" value={l.egg} onChange={(e) => setLine(l.key, { egg: e.target.value })} placeholder="Not verified" />
                    </div>
                    <div className="space-y-1">
                      <Label>Meat withdrawal (days)</Label>
                      <Input inputMode="numeric" value={l.meat} onChange={(e) => setLine(l.key, { meat: e.target.value })} placeholder="Not verified" />
                    </div>
                    {l.egg === "" && l.meat === "" && !/(supplement|vitamin)/i.test(p.category) && (
                      <p className="flex items-start gap-1 text-xs text-amber-700 sm:col-span-2">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        No withdrawal period recorded for this product. It will show as &quot;Not verified&quot;, never as cleared. Check the label or ask your vet.
                      </p>
                    )}
                  </div>
                )}

                {multi && targets.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead><tr className="text-left text-slate-500"><th className="py-1">Flock</th><th className="py-1 text-right">Birds</th><th className="py-1 text-right">Quantity</th><th className="py-1 text-right">Est. cost</th></tr></thead>
                      <tbody>
                        {targets.map((t) => {
                          const q = split.find((s) => s.flockId === t.flockid)?.quantity ?? 0
                          return (
                            <tr key={t.flockid} className="border-t border-slate-100">
                              <td className="py-1">{t.flockname}</td>
                              <td className="py-1 text-right tabular-nums">{t.birds?.toLocaleString() ?? "–"}</td>
                              <td className="py-1 text-right">
                                {effBasis === "Manual"
                                  ? <Input className="ml-auto h-7 w-24 text-right" inputMode="decimal" value={l.manual[t.flockid] ?? ""} onChange={(e) => setLine(l.key, { manual: { ...l.manual, [t.flockid]: e.target.value } })} />
                                  : <span className="tabular-nums">{fmtQ(q)}</span>}
                              </td>
                              <td className="py-1 text-right tabular-nums text-slate-600">{fmt(q * unitCost)}</td>
                            </tr>
                          )
                        })}
                        <tr className="border-t border-slate-200 font-medium">
                          <td className="py-1">Total</td><td />
                          <td className="py-1 text-right tabular-nums">{fmtQ(total)} {p?.unitofmeasure ?? ""}</td>
                          <td className="py-1 text-right tabular-nums">{fmt(total * unitCost)}</td>
                        </tr>
                      </tbody>
                    </table>
                    <p className="mt-1 text-[11px] text-slate-500">Stock is taken once for the total; the split only says which flock it went to. Cost is an estimate until saved.</p>
                  </div>
                )}
                {!multi && p && total > 0 && (
                  <p className="text-xs text-slate-500">Estimated cost {fmt(total * unitCost)} at the lot&apos;s price. The saved cost comes from the lots actually drawn.</p>
                )}
              </div>
            )
          })}
          <Button type="button" variant="outline" size="sm" onClick={() => setLines([...lines, blankLine()])}>
            <Plus className="mr-1 h-4 w-4" /> Add another product
          </Button>

          {/* Secondary */}
          <button type="button" onClick={() => setMore(!more)} className="flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
            {more ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />} More details (time, people, health record, notes)
          </button>
          {more && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label>Time</Label><Input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></div>
              <div className="space-y-1"><Label>Given by</Label><Input value={responsible} onChange={(e) => setResponsible(e.target.value)} placeholder="Person responsible" /></div>
              <div className="space-y-1"><Label>Veterinarian</Label><Input value={vet} onChange={(e) => setVet(e.target.value)} placeholder="Optional" /></div>
              <div className="space-y-1">
                <Label>Health record</Label>
                <Select value={healthRecordId ? String(healthRecordId) : "none"} onValueChange={(v) => setHealthRecordId(v === "none" ? null : Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not linked</SelectItem>
                    {health.map((h) => (
                      <SelectItem key={h.id} value={String(h.id)}>
                        {h.recordDate?.slice(0, 10)} · {(h.notes ?? "").match(/^\[Type:([^\]]+)\]/)?.[1] ?? "Record"} · {h.vaccination || h.medication || (h.notes ?? "").replace(/^\[Type:[^\]]+\]\s*/, "").slice(0, 40)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 sm:col-span-2"><Label>Notes</Label><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
            </div>
          )}

          {problems.length > 0 && (
            <ul className="space-y-0.5 rounded-md bg-amber-50 p-2 text-xs text-amber-800">
              {problems.map((p) => <li key={p}>• {p}</li>)}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || problems.length > 0}>
            {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null} Save administration
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
