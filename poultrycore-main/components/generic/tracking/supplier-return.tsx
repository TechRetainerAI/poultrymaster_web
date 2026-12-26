"use client"

/**
 * 714: return chosen goods from an approved purchase to the supplier.
 * Quantity lines take a quantity; batch lines say how much of which batch; serial lines tick the
 * exact items. The money first comes off what is still owed on the purchase; anything already paid
 * becomes supplier credit or is refunded into a cash account. Check shows the effect before posting.
 * Posting and undoing need purchase approve rights (the API's ".../approve" routes).
 */
import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, Banknote, CheckCircle2, Hash, Layers, Loader2, PackageMinus, Undo2, Wallet } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { fmtDateTime } from "@/lib/utils/company-datetime"
import { getCashAccounts, type GenericCashAccount } from "@/lib/api/generic"
import {
  getReturnable, listSupplierReturns, postSupplierReturn, previewSupplierReturn, reverseSupplierReturn,
  type Returnable, type ReturnableLine, type SupplierReturn, type SupplierReturnInput, type SupplierReturnPreview,
} from "@/lib/api/generic-inventory-tracking"

const qty = (n: number | null | undefined) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 })
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : "")

/** what the user entered for one line */
interface LineChoice { qty: string; batches: Record<number, string>; units: Set<number> }
const emptyChoice = (): LineChoice => ({ qty: "", batches: {}, units: new Set() })

function lineQuantity(l: ReturnableLine, c: LineChoice): number {
  if (l.method === "Serial") return c.units.size
  if (l.method === "Batch" && (l.batches?.length ?? 0) > 1)
    return Object.values(c.batches).reduce((s, v) => s + (Number(v) || 0), 0)
  return Number(c.qty) || 0
}

function buildInput(r: Returnable, choices: Record<number, LineChoice>, reason: string,
                    handling: "KeepAsCredit" | "Refund", cashAccountId: number | null, requestKey: string): SupplierReturnInput {
  const lines = r.lines.flatMap((l) => {
    const c = choices[l.itemId] ?? emptyChoice()
    const q = lineQuantity(l, c)
    if (q <= 0) return []
    if (l.method === "Serial") return [{ itemId: l.itemId, quantity: q, tracking: [...c.units].map((unitId) => ({ unitId })) }]
    if (l.method === "Batch") {
      const batches = l.batches ?? []
      const tracking = batches.length > 1
        ? batches.map((b) => ({ batchId: b.batchId, quantity: Number(c.batches[b.batchId]) || 0 })).filter((t) => t.quantity > 0)
        : batches.length === 1 ? [{ batchId: batches[0].batchId, quantity: q }] : []
      return [{ itemId: l.itemId, quantity: q, tracking }]
    }
    return [{ itemId: l.itemId, quantity: q }]
  })
  return { reason: reason.trim(), handling, cashAccountId: handling === "Refund" ? cashAccountId : null, requestKey, lines }
}

export function SupplierReturnDialog({ purchaseId, open, onOpenChange, onDone }: {
  purchaseId: number; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [r, setR] = useState<Returnable | null>(null)
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [choices, setChoices] = useState<Record<number, LineChoice>>({})
  const [reason, setReason] = useState("")
  const [handling, setHandling] = useState<"KeepAsCredit" | "Refund">("KeepAsCredit")
  const [account, setAccount] = useState<number | null>(null)
  const [preview, setPreview] = useState<SupplierReturnPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [requestKey, setRequestKey] = useState("")

  useEffect(() => {
    if (!open) return
    setR(null); setChoices({}); setReason(""); setHandling("KeepAsCredit"); setPreview(null); setError(null)
    setRequestKey(`gsr-${purchaseId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
    getReturnable(purchaseId).then((x) => { setR(x); setAccount(x.cashAccountId ?? null) }).catch((e) => setError(e?.message ?? String(e)))
    getCashAccounts().then((a) => setAccounts(a.filter((x) => x.isActive))).catch(() => setAccounts([]))
  }, [open, purchaseId])

  const setChoice = (itemId: number, f: (c: LineChoice) => LineChoice) => {
    setPreview(null)
    setChoices((all) => ({ ...all, [itemId]: f(all[itemId] ?? emptyChoice()) }))
  }

  const input = useMemo(() => (r ? buildInput(r, choices, reason, handling, account, requestKey) : null),
    [r, choices, reason, handling, account, requestKey])
  const anyChosen = (input?.lines.length ?? 0) > 0
  const overLines = r?.lines.filter((l) => lineQuantity(l, choices[l.itemId] ?? emptyChoice()) > l.available + 1e-9) ?? []

  const run = async (post: boolean) => {
    if (!input) return
    setBusy(true); setError(null)
    try {
      if (!post) setPreview(await previewSupplierReturn(purchaseId, input))
      else {
        const done = await postSupplierReturn(purchaseId, input)
        toast({ title: `Return ${done.number} posted`, description: `${fmt(done.amount)} back from the supplier.` })
        onOpenChange(false); onDone?.()
      }
    } catch (e: any) {
      setError(e?.message ?? String(e)); setPreview(null)
    } finally { setBusy(false) }
  }

  const estimate = r ? r.lines.reduce((sum, l) => sum + lineQuantity(l, choices[l.itemId] ?? emptyChoice()) * l.unitAmount, 0) : 0
  const itemsChosen = r ? r.lines.filter((l) => lineQuantity(l, choices[l.itemId] ?? emptyChoice()) > 0).length : 0
  const methodLabel = (m: string) => (m === "Quantity" ? "By quantity" : m === "Batch" ? "By batch" : "Individual items")
  const reasonOk = reason.trim().length >= 3
  const accountName = (id?: number | null) => accounts.find((a) => a.genericCashAccountId === id)?.accountName ?? "the cash account"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><PackageMinus className="h-5 w-5 text-orange-600" />Return goods to the supplier</DialogTitle>
          <DialogDescription>
            Choose what goes back. It leaves stock at this purchase&apos;s own cost. The money first comes off what is still owed;
            anything already paid becomes supplier credit or a refund.
          </DialogDescription>
        </DialogHeader>

        {!r && !error && <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>}
        {r && !r.canReturn && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Goods can only be returned from an approved purchase that has not been reversed.</p>
        )}

        {r && r.canReturn && (
          <div className="space-y-4">
            {/* the purchase at a glance */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border bg-slate-50 px-3 py-2">
                <div className="text-[11px] uppercase tracking-wide text-slate-500">Supplier</div>
                <div className="truncate text-sm font-medium text-slate-900">{r.supplierName ?? "—"}</div>
              </div>
              <div className="rounded-lg border bg-slate-50 px-3 py-2">
                <div className="text-[11px] uppercase tracking-wide text-slate-500">Still owed</div>
                <div className="text-sm font-medium text-slate-900">{fmt(r.owed)}</div>
              </div>
              <div className={cn("rounded-lg border px-3 py-2", estimate > 0 ? "border-orange-200 bg-orange-50" : "bg-slate-50")}>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">Going back</div>
                <div className="text-sm font-semibold text-slate-900">{fmt(estimate)}</div>
              </div>
            </div>

            {/* 1. what goes back */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-800">1. What goes back</h3>
                {itemsChosen > 0 && <span className="text-xs text-slate-500">{itemsChosen} line{itemsChosen === 1 ? "" : "s"} chosen</span>}
              </div>
              {r.lines.length === 0 && <p className="text-sm text-slate-500">This purchase has no stock lines.</p>}
              <div className="max-h-[40vh] space-y-2 overflow-y-auto pr-1">
                {r.lines.map((l) => {
                  const c = choices[l.itemId] ?? emptyChoice()
                  const q = lineQuantity(l, c)
                  const over = q > l.available + 1e-9
                  const empty = l.available <= 0
                  const oneBox = l.method === "Quantity" || (l.method === "Batch" && (l.batches?.length ?? 0) <= 1)
                  const freeUnits = (l.units ?? []).filter((u) => !u.reserved)
                  return (
                    <div key={l.itemId} className={cn("rounded-lg border p-3 transition-colors",
                      empty ? "border-slate-200 bg-slate-50 opacity-70" : over ? "border-rose-300 bg-rose-50/40" : q > 0 ? "border-emerald-300 bg-emerald-50/40" : "border-slate-200 bg-white")}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            {l.method === "Serial" ? <Hash className="h-4 w-4 text-slate-400" /> : l.method === "Batch" ? <Layers className="h-4 w-4 text-slate-400" /> : <PackageMinus className="h-4 w-4 text-slate-400" />}
                            <span className="font-semibold text-slate-900">{l.name}</span>
                            <Badge variant="outline" className="text-[10px] font-normal">{methodLabel(l.method)}</Badge>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-600">
                            Bought {qty(l.quantity)} · returned {qty(l.returned)} · <strong className="text-slate-800">{qty(l.available)} {l.unit}</strong> still in stock from this purchase
                            <span className="mx-1.5 text-slate-300">·</span>{fmt(l.unitAmount)} each
                          </div>
                        </div>
                        {q > 0 && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">{qty(q)} {l.unit} · {fmt(q * l.unitAmount)}</span>}
                      </div>

                      {empty ? <p className="mt-2 text-xs text-slate-500">Nothing from this line is left in stock to send back.</p> : (
                        <div className="mt-3">
                          {oneBox && (
                            <div className="flex flex-wrap items-center gap-2">
                              <Input type="number" min={0} max={l.available} step="any" className={cn("h-9 w-32 text-right font-medium", over && "border-rose-400")} placeholder="0"
                                     value={c.qty} onChange={(e) => setChoice(l.itemId, (x) => ({ ...x, qty: e.target.value }))} />
                              <span className="text-sm text-slate-600">
                                {l.unit}{l.method === "Batch" && l.batches?.[0] ? <> from batch <strong>{l.batches[0].label}</strong>{l.batches[0].expiryDate ? ` (exp ${day(l.batches[0].expiryDate)})` : ""}</> : ""}
                              </span>
                              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs"
                                onClick={() => setChoice(l.itemId, (x) => ({ ...x, qty: String(l.available) }))}>All {qty(l.available)}</Button>
                            </div>
                          )}
                          {l.method === "Batch" && (l.batches?.length ?? 0) > 1 && (
                            <div className="space-y-1.5">
                              {l.batches!.map((b) => {
                                const v = Number(c.batches[b.batchId]) || 0
                                return (
                                  <div key={b.batchId} className={cn("flex flex-wrap items-center gap-3 rounded-md border px-2.5 py-1.5", v > b.available + 1e-9 ? "border-rose-300 bg-rose-50" : v > 0 ? "border-emerald-200 bg-white" : "border-slate-200 bg-white")}>
                                    <div className="min-w-0 flex-1 text-sm">
                                      <span className="font-medium">Batch {b.label}</span>
                                      {b.status === "Blocked" && <Badge variant="destructive" className="ml-1.5">Blocked</Badge>}
                                      <div className="text-xs text-slate-500">{b.expiryDate ? `Expires ${day(b.expiryDate)} · ` : ""}{qty(b.available)} {l.unit} left</div>
                                    </div>
                                    <Button type="button" variant="ghost" size="sm" className="h-7 text-xs"
                                      onClick={() => setChoice(l.itemId, (x) => ({ ...x, batches: { ...x.batches, [b.batchId]: String(b.available) } }))}>All</Button>
                                    <Input type="number" min={0} max={b.available} step="any" className="h-8 w-24 text-right" placeholder="0"
                                           value={c.batches[b.batchId] ?? ""}
                                           onChange={(e) => setChoice(l.itemId, (x) => ({ ...x, batches: { ...x.batches, [b.batchId]: e.target.value } }))} />
                                  </div>
                                )
                              })}
                            </div>
                          )}
                          {l.method === "Serial" && (
                            <div className="space-y-2">
                              <div className="flex items-center justify-between text-xs text-slate-500">
                                <span>Tick the items going back ({c.units.size} of {freeUnits.length} ticked)</span>
                                {freeUnits.length > 0 && (
                                  <Button type="button" variant="ghost" size="sm" className="h-7 text-xs"
                                    onClick={() => setChoice(l.itemId, (x) => ({ ...x, units: c.units.size === freeUnits.length ? new Set() : new Set(freeUnits.map((u) => u.unitId)) }))}>
                                    {c.units.size === freeUnits.length ? "Clear" : "Tick all"}
                                  </Button>
                                )}
                              </div>
                              <div className="grid gap-1.5 sm:grid-cols-3">
                                {(l.units ?? []).map((u) => {
                                  const on = c.units.has(u.unitId)
                                  return (
                                    <label key={u.unitId} title={u.reserved ? "Reserved for a customer order. Take it off the order first." : undefined}
                                      className={cn("flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm transition-colors",
                                        u.reserved ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400" : on ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-slate-200 bg-white hover:bg-slate-50")}>
                                      <input type="checkbox" className="accent-emerald-600" disabled={u.reserved} checked={on}
                                             onChange={(e) => setChoice(l.itemId, (x) => {
                                               const units = new Set(x.units); if (e.target.checked) units.add(u.unitId); else units.delete(u.unitId)
                                               return { ...x, units }
                                             })} />
                                      <span className="truncate font-mono">{u.label}</span>
                                      {u.reserved && <span className="ml-auto text-[10px]">Reserved</span>}
                                    </label>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                          {over && <p className="mt-1.5 flex items-center gap-1 text-xs text-rose-700"><AlertTriangle className="h-3 w-3" />Only {qty(l.available)} {l.unit} can go back from this line.</p>}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>

            {/* 2. the money */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-800">2. Money already paid</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <button type="button" onClick={() => { setHandling("KeepAsCredit"); setPreview(null) }}
                  className={cn("rounded-lg border p-3 text-left transition-colors", handling === "KeepAsCredit" ? "border-orange-400 bg-orange-50 ring-1 ring-orange-300" : "border-slate-200 bg-white hover:bg-slate-50")}>
                  <div className="flex items-center gap-2 text-sm font-medium"><Wallet className="h-4 w-4 text-orange-600" />Keep as supplier credit</div>
                  <p className="mt-0.5 text-xs text-slate-500">Use it against a future purchase from this supplier. No cash moves.</p>
                </button>
                <button type="button" onClick={() => { setHandling("Refund"); setPreview(null) }}
                  className={cn("rounded-lg border p-3 text-left transition-colors", handling === "Refund" ? "border-orange-400 bg-orange-50 ring-1 ring-orange-300" : "border-slate-200 bg-white hover:bg-slate-50")}>
                  <div className="flex items-center gap-2 text-sm font-medium"><Banknote className="h-4 w-4 text-orange-600" />Supplier refunds the money</div>
                  <p className="mt-0.5 text-xs text-slate-500">The money comes back into one of your cash accounts.</p>
                </button>
              </div>
              {handling === "Refund" && (
                <div className="space-y-1">
                  <Label className="text-xs text-slate-600">Refund into <span className="text-rose-600">*</span></Label>
                  <select className="h-9 w-full rounded-md border bg-white px-2 text-sm sm:w-1/2" value={account ?? ""}
                          onChange={(e) => { setAccount(e.target.value ? Number(e.target.value) : null); setPreview(null) }}>
                    <option value="">Choose an account</option>
                    {accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}
                  </select>
                </div>
              )}
              <p className="text-xs text-slate-500">Only what was already paid is credited or refunded. The rest comes off what is still owed.</p>
            </section>

            {/* 3. why */}
            <section className="space-y-1">
              <Label className="text-sm font-semibold text-slate-800">3. Why are the goods going back? <span className="text-rose-600">*</span></Label>
              <Textarea rows={2} placeholder="e.g. Damaged in transit, wrong item, expired on arrival" value={reason}
                        onChange={(e) => { setReason(e.target.value); setPreview(null) }} />
            </section>

            {preview && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-emerald-900"><CheckCircle2 className="h-4 w-4" />What will happen</div>
                <div className="space-y-1 text-sm text-slate-800">
                  <div className="flex justify-between"><span>Back from the supplier{preview.tax ? ` (tax ${fmt(preview.tax)} included)` : ""}</span><strong>{fmt(preview.amount)}</strong></div>
                  {preview.balanceReduced > 0 && <div className="flex justify-between"><span>Comes off what is owed on this purchase</span><span>{fmt(preview.balanceReduced)}</span></div>}
                  {preview.credit > 0 && <div className="flex justify-between"><span>Becomes supplier credit</span><span>{fmt(preview.credit)}</span></div>}
                  {preview.refund > 0 && <div className="flex justify-between"><span>Refunded into {accountName(preview.cashAccountId)}</span><span>{fmt(preview.refund)}</span></div>}
                </div>
              </div>
            )}
          </div>
        )}
        {error && <p className="flex items-start gap-1.5 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}

        <DialogFooter className="items-center">
          {r?.canReturn && !preview && (
            <p className="mr-auto text-xs text-slate-500">
              {!anyChosen ? "Choose what goes back." : overLines.length ? "Lower the quantities marked in red." : !reasonOk ? "Say why the goods are going back." : handling === "Refund" && !account ? "Choose the account for the refund." : "Check shows the effect before anything is posted."}
            </p>
          )}
          {preview && <p className="mr-auto text-xs text-slate-500">Changing anything above clears this check.</p>}
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          {r?.canReturn && (preview
            ? <Button disabled={busy} className="bg-orange-600 hover:bg-orange-700" onClick={() => run(true)}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Post return</Button>
            : <Button disabled={busy || !anyChosen || overLines.length > 0 || !reasonOk || (handling === "Refund" && !account)}
                      onClick={() => run(false)}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Check</Button>)}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** the returns made against one purchase, each with an Undo (approve rights) */
export function SupplierReturnsCard({ purchaseId, refreshKey, canApprove, onChanged }: {
  purchaseId: number; refreshKey?: number; canApprove: boolean; onChanged?: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [rows, setRows] = useState<SupplierReturn[] | null>(null)
  const [undoing, setUndoing] = useState<SupplierReturn | null>(null)
  const [why, setWhy] = useState("")
  const [busy, setBusy] = useState(false)

  const load = () => listSupplierReturns({ purchaseId }).then(setRows).catch(() => setRows([]))
  useEffect(() => { void load() // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchaseId, refreshKey])
  if (!rows || rows.length === 0) return null

  return (
    <Card><CardContent className="p-4 space-y-2">
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-700"><PackageMinus className="h-4 w-4" />Returned to the supplier</div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Return</TableHead><TableHead>What went back</TableHead><TableHead className="text-right">Amount</TableHead>
            <TableHead>Money</TableHead><TableHead>Status</TableHead><TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((x) => (
            <TableRow key={x.returnId}>
              <TableCell className="text-sm">{x.number}<div className="text-xs text-slate-500">{fmtDateTime(x.date)}</div></TableCell>
              <TableCell className="text-sm">
                {x.lines.map((l, i) => (
                  <div key={i}>{qty(l.quantity)} × {l.name}
                    {l.tracking?.length ? <span className="text-xs text-slate-500"> ({l.tracking.map((t) => t.kind === "batch" ? `${t.label} ×${qty(t.quantity)}` : t.label).join(", ")})</span> : null}
                  </div>
                ))}
                <div className="text-xs text-slate-500">{x.reason}</div>
              </TableCell>
              <TableCell className="text-right">{fmt(x.amount)}</TableCell>
              <TableCell className="text-xs">
                {x.balanceReduced > 0 && <div>{fmt(x.balanceReduced)} off what was owed</div>}
                {x.credit > 0 && <div>{fmt(x.credit)} supplier credit</div>}
                {x.refund > 0 && <div>{fmt(x.refund)} refunded</div>}
              </TableCell>
              <TableCell>
                <Badge variant={x.status === "Posted" ? "default" : "outline"}>{x.status === "Posted" ? "Returned" : "Undone"}</Badge>
                {x.status === "Reversed" && x.reversalReason && <div className="text-xs text-slate-500">{x.reversalReason}</div>}
              </TableCell>
              <TableCell>
                {x.status === "Posted" && canApprove && (
                  <Button size="sm" variant="ghost" onClick={() => { setUndoing(x); setWhy("") }}><Undo2 className="mr-1 h-4 w-4" />Undo</Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Dialog open={!!undoing} onOpenChange={(o) => !o && setUndoing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Undo return {undoing?.number}?</DialogTitle>
            <DialogDescription>
              The same goods come back into stock at the same cost, and the money goes back the way it came
              (owed again, credit removed, or the refund reversed).
            </DialogDescription>
          </DialogHeader>
          <Textarea placeholder="Reason (required)" value={why} onChange={(e) => setWhy(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setUndoing(null)}>Keep it</Button>
            <Button disabled={busy || why.trim().length < 3} onClick={async () => {
              if (!undoing) return
              setBusy(true)
              try {
                await reverseSupplierReturn(undoing.returnId, why.trim())
                toast({ title: `Return ${undoing.number} undone` })
                setUndoing(null); await load(); onChanged?.()
              } catch (e: any) {
                toast({ title: "Could not undo it", description: e?.message ?? String(e), variant: "destructive" })
              } finally { setBusy(false) }
            }}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Undo return</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CardContent></Card>
  )
}
