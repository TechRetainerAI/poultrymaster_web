"use client"

/**
 * 722: Exchange — the customer brings items back and takes others instead, in one
 * step. The items coming back go through the normal sale return (stock back at
 * the cost it left at, revenue and tax back in proportion); the new items are an
 * ordinary new sale, linked to this one. What the returned items are worth pays
 * for the new ones first; the customer pays any extra, or gets the difference
 * back. "Review" runs the real exchange and rolls it back.
 * 723: items tracked by batch or serial number work too: tick the exact items
 * (or enter the quantity per batch) coming back, and choose the batches / items
 * for the new ones like on a new sale.
 */

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowRightLeft, Loader2, Plus, X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ReasonSelect } from "@/components/ui/reason-select"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { companyToday } from "@/lib/regional/business-time"
import { SALE_RETURN_REASONS } from "@/lib/reversal-reasons"
import { getCashAccounts, getProducts, type GenericCashAccount, type GenericProduct } from "@/lib/api/generic"
import { getSaleReturnable, type ReturnCondition, type SaleReturnable } from "@/lib/api/generic-project-sales"
import { genericVariantsApi, type Exchange, type SoldTrackingLine } from "@/lib/api/generic-variants"
import { getAllProductTracking, type ProductTracking } from "@/lib/api/generic-inventory-tracking"
import { SaleTrackingPicker, pickCount, type SalePick } from "@/components/generic/tracking/sale-tracking-picker"
import { Checkbox } from "@/components/ui/checkbox"
import { VariantProductPicker, useVariantMap } from "@/components/generic/variant-product-picker"
import { cn } from "@/lib/utils"

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)
interface NewLine { productId: number | null; quantity: number; unitPrice: number; tracking?: SalePick[] }
const round6 = (n: number) => Math.round(n * 1e6) / 1e6

export function ExchangeSaleItemsDialog({ open, onOpenChange, saleId, onPosted }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  saleId: number
  onPosted?: (x: Exchange) => void
}) {
  const { toast } = useToast()
  const gh = useFmt()
  const map = useVariantMap()
  const [data, setData] = useState<SaleReturnable | null>(null)
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [qty, setQty] = useState<Record<number, string>>({})
  const [cond, setCond] = useState<Record<number, ReturnCondition>>({})
  // 723: tracked lines -- what each sold and has not had back, and what the user says is coming back
  const [sold, setSold] = useState<Record<number, SoldTrackingLine>>({})
  const [backUnits, setBackUnits] = useState<Record<number, number[]>>({})
  const [backBatch, setBackBatch] = useState<Record<number, Record<number, string>>>({})
  const [trackingOf, setTrackingOf] = useState<Record<number, ProductTracking>>({})
  const [lines, setLines] = useState<NewLine[]>([{ productId: null, quantity: 1, unitPrice: 0 }])
  const [extra, setExtra] = useState(0)
  const [method, setMethod] = useState("Cash")
  const [accountId, setAccountId] = useState("")
  const [date, setDate] = useState(companyToday())
  const [reason, setReason] = useState("")
  const [preview, setPreview] = useState<Exchange | null>(null)
  const [busy, setBusy] = useState<"load" | "preview" | "post" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const requestKey = useRef(newKey())

  useEffect(() => {
    if (!open) return
    setQty({}); setCond({}); setBackUnits({}); setBackBatch({}); setLines([{ productId: null, quantity: 1, unitPrice: 0 }]); setExtra(0); setMethod("Cash")
    setDate(companyToday()); setReason(""); setPreview(null); setError(null); requestKey.current = newKey()
    setBusy("load")
    Promise.all([getSaleReturnable(saleId), getProducts(), getCashAccounts().catch(() => [] as GenericCashAccount[]),
                 genericVariantsApi.soldTracking(saleId).catch(() => [] as SoldTrackingLine[]),
                 getAllProductTracking().catch(() => [] as Awaited<ReturnType<typeof getAllProductTracking>>)])
      .then(([r, ps, a, st, ts]) => {
        setData(r); setProducts(ps)
        setSold(Object.fromEntries(st.map((x) => [x.saleItemId, x])))
        setTrackingOf(Object.fromEntries(ts.filter((t) => t.settings).map((t) => [t.productId, t.settings!])))
        const active = a.filter((x) => x.isActive !== false)
        setAccounts(active); setAccountId(active[0] ? String(active[0].genericCashAccountId) : "")
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(null))
  }, [open, saleId])
  useEffect(() => { setPreview(null); setError(null) }, [qty, cond, lines, extra, method, accountId, date, reason, backUnits, backBatch])

  const byId = useMemo(() => new Map(products.map((p) => [p.genericProductId, p])), [products])
  const tracked = (pid: number | null | undefined) => { const p = pid ? byId.get(pid) : undefined; return !!p && p.trackingMethod != null && p.trackingMethod !== "Quantity" }
  const returnable = (data?.lines ?? []).filter((l) => l.returnable > 0 && l.itemType === "Product")
  // quantity coming back on a line: typed in, or (tracked) the items ticked / batch quantities, in the sale unit
  const backQty = (l: { saleItemId: number; productId: number | null }) => {
    const st = sold[l.saleItemId]
    if (!st || !tracked(l.productId)) return Number(qty[l.saleItemId]) || 0
    const base = st.method === "Serial" ? (backUnits[l.saleItemId] ?? []).length
      : Object.values(backBatch[l.saleItemId] ?? {}).reduce((a, v) => a + (Number(v) || 0), 0)
    return round6(base / (st.unitFactor || 1))
  }
  const backTracking = (saleItemId: number): SalePick[] | undefined => {
    const st = sold[saleItemId]
    if (!st) return undefined
    if (st.method === "Serial") return (backUnits[saleItemId] ?? []).map((unitId) => ({ unitId }))
    return Object.entries(backBatch[saleItemId] ?? {}).filter(([, v]) => (Number(v) || 0) > 0).map(([b, v]) => ({ batchId: Number(b), quantity: Number(v) }))
  }
  const backValue = returnable.reduce((a, l) => a + backQty(l) * l.creditPerUnit, 0)
  const newValue = lines.reduce((a, l) => a + (l.productId ? l.quantity * l.unitPrice : 0), 0)

  // other variants of the returned products, offered as one-click replacements
  const siblings = useMemo(() => {
    const fams = new Set(returnable.filter((l) => backQty(l) > 0).map((l) => (l.productId ? map.get(l.productId)?.familyId : undefined)).filter(Boolean))
    return products.filter((p) => p.isActive !== false && fams.has(map.get(p.genericProductId)?.familyId) && !map.get(p.genericProductId)?.salesBlocked).slice(0, 24)
  }, [returnable, qty, backUnits, backBatch, sold, map, products])

  const setLine = (i: number, patch: Partial<NewLine>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)))
  const pickProduct = (i: number, pid: number) => { const p = byId.get(pid); setLine(i, { productId: pid, unitPrice: p?.sellingPrice ?? 0, tracking: [] }) }
  const addSibling = (pid: number) => {
    const empty = lines.findIndex((l) => !l.productId)
    if (empty >= 0) pickProduct(empty, pid)
    else setLines((ls) => [...ls, { productId: pid, quantity: 1, unitPrice: byId.get(pid)?.sellingPrice ?? 0 }])
  }

  function buildInput() {
    const back = returnable.map((l) => ({ l, q: backQty(l) })).filter((x) => x.q > 0)
    if (back.length === 0) return "Enter how many of at least one item came back."
    const over = back.find((x) => x.q > x.l.returnable + 0.0005)
    if (over) return `${over.l.description}: only ${over.l.returnable} ${over.l.unit} can still be returned.`
    const take = lines.filter((l) => l.productId && l.quantity > 0)
    if (take.length === 0) return "Choose what the customer takes instead."
    const methodOfLine = (l: NewLine) => (byId.get(l.productId!)?.trackingMethod ?? "Quantity") as "Quantity" | "Batch" | "Serial"
    const short = take.find((l) => {
      const m = methodOfLine(l)
      if (m === "Quantity") return false
      const n = pickCount(m, l.tracking)
      // a batch item may be left for the company's batch order (FEFO / FIFO) unless it is picked by hand
      if (m === "Batch" && n === 0 && trackingOf[l.productId!]?.pickMethod !== "Manual") return false
      return Math.abs(n - l.quantity) > 0.0005
    })
    if (short) return `${byId.get(short.productId!)?.productName ?? "A new item"}: choose ${methodOfLine(short) === "Serial" ? "the exact items" : "the batches"} for all ${short.quantity}.`
    if (!reason.trim()) return "Give a reason for the exchange."
    return {
      date: date || undefined,
      reason: reason.trim(),
      requestKey: requestKey.current,
      returnLines: back.map((x) => ({ saleItemId: x.l.saleItemId, quantity: x.q, condition: cond[x.l.saleItemId] ?? "Resaleable",
        tracking: tracked(x.l.productId) ? backTracking(x.l.saleItemId) : undefined })),
      items: take.map((l) => {
        const p = byId.get(l.productId!)!
        const m = p.trackingMethod ?? "Quantity"
        return { itemtype: "Product", genericproductid: p.genericProductId, description: p.productName, quantity: l.quantity, unitprice: l.unitPrice, discountamount: 0, unitfactor: 1,
                 tracking: m !== "Quantity" && (l.tracking?.length ?? 0) > 0 ? l.tracking : null }
      }),
      amountPaid: extra,
      paymentMethod: method,
      cashAccountId: accountId ? Number(accountId) : null,
    }
  }

  async function run(apply: boolean) {
    const input = buildInput()
    if (typeof input === "string") { setError(input); return }
    setBusy(apply ? "post" : "preview"); setError(null)
    try {
      const r = await genericVariantsApi.exchange(saleId, input, !apply)
      if (!apply) { setPreview(r); return }
      toast({ title: "Exchange recorded", description: `Return ${r.returnReference ?? ""} and new sale ${r.newReceipt} are linked.` })
      onOpenChange(false)
      onPosted?.(r)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }

  const due = Math.max(newValue - backValue, 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-4xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ArrowRightLeft} color="orange">Exchange items</FormDialogTitle>
          <DialogDescription>
            Items coming back return to stock; the items taken instead are a new sale linked to this one.
            The value of what comes back pays for the new items first.
          </DialogDescription>
        </DialogHeader>
        {busy === "load" ? <div className="flex items-center gap-2 py-8 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div> : (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <div className="text-sm font-semibold">Coming back</div>
              {returnable.length === 0 ? <p className="text-sm text-slate-500">Nothing on this sale can still be returned.</p> : returnable.map((l) => (
                <div key={l.saleItemId} className="rounded-md border p-2">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{l.description}</span>
                    <span className="text-[11px] text-slate-500">{l.returnable} {l.unit} can come back · {gh(l.creditPerUnit)} each</span>
                  </div>
                  {tracked(l.productId) && sold[l.saleItemId] ? (
                    <TrackedBack line={sold[l.saleItemId]} units={backUnits[l.saleItemId] ?? []} batches={backBatch[l.saleItemId] ?? {}}
                      onUnits={(u) => setBackUnits((x) => ({ ...x, [l.saleItemId]: u }))}
                      onBatches={(b) => setBackBatch((x) => ({ ...x, [l.saleItemId]: b }))} />
                  ) : null}
                  {tracked(l.productId) && !sold[l.saleItemId] ? <p className="text-[11px] text-amber-700">The batches or items this line sold could not be found.</p> : null}
                  {!tracked(l.productId) || sold[l.saleItemId] ? (
                    <div className="mt-1 flex gap-2">
                      {!tracked(l.productId) ? (
                        <NumberInput className="h-8 w-24 text-right" min="0" step="1" placeholder="0" value={qty[l.saleItemId] ?? ""}
                          onChange={(e) => setQty((q) => ({ ...q, [l.saleItemId]: e.target.value }))} />
                      ) : <span className="self-center text-xs text-slate-600">{backQty(l)} {l.unit} coming back</span>}
                      <Select value={cond[l.saleItemId] ?? "Resaleable"} onValueChange={(v) => setCond((c) => ({ ...c, [l.saleItemId]: v as ReturnCondition }))}>
                        <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="Resaleable">Can be sold again</SelectItem><SelectItem value="Damaged">Damaged (written off)</SelectItem></SelectContent>
                      </Select>
                    </div>
                  ) : null}
                </div>
              ))}
              <div className="text-right text-sm">Worth about <b>{gh(backValue)}</b></div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-semibold">Taking instead</div>
              {siblings.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {siblings.map((p) => (
                    <button key={p.genericProductId} type="button" onClick={() => addSibling(p.genericProductId)}
                      className="rounded-full border border-slate-300 px-2 py-0.5 text-[11px] hover:bg-slate-50" title={`${Number(p.currentStock ?? 0)} in stock`}>
                      <Plus className="mr-0.5 inline h-3 w-3" />{map.get(p.genericProductId)?.label ?? p.productName}
                    </button>
                  ))}
                </div>
              ) : null}
              {lines.map((l, i) => (
                <div key={i} className="space-y-1">
                  <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <VariantProductPicker products={products} value={l.productId} onChange={(pid) => pickProduct(i, pid)} purpose="Sale" showStock money={gh} />
                  </div>
                  <NumberInput className="h-8 w-16 text-right" min="0" step="1" value={l.quantity} onChange={(e) => setLine(i, { quantity: Number(e.target.value) || 0 })} />
                  <NumberInput className="h-8 w-24 text-right" min="0" step="0.01" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: Number(e.target.value) || 0 })} />
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setLines((ls) => (ls.length === 1 ? [{ productId: null, quantity: 1, unitPrice: 0 }] : ls.filter((_, k) => k !== i)))} aria-label="Remove"><X className="h-4 w-4" /></Button>
                  </div>
                  {l.productId && tracked(l.productId) ? (
                    <SaleTrackingPicker method={byId.get(l.productId)!.trackingMethod as "Batch" | "Serial"} productId={l.productId}
                      productName={byId.get(l.productId)!.productName} unit={byId.get(l.productId)!.unitOfMeasure ?? ""}
                      required={l.quantity} value={l.tracking} settings={trackingOf[l.productId]}
                      onChange={(rows) => setLine(i, { tracking: rows })} />
                  ) : null}
                </div>
              ))}
              <Button size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, { productId: null, quantity: 1, unitPrice: 0 }])}><Plus className="mr-1 h-3.5 w-3.5" />Another item</Button>
              <div className="text-right text-sm">New items <b>{gh(newValue)}</b> <span className="text-[11px] text-slate-500">(before tax)</span></div>
            </div>

            <div className="grid gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-2 lg:col-span-2 lg:grid-cols-4">
              <div><Label className="text-xs">Extra paid by the customer</Label>
                <NumberInput className="h-9 text-right" min="0" step="0.01" value={extra} onChange={(e) => setExtra(Number(e.target.value) || 0)} />
                {due > 0 ? <button type="button" className="mt-0.5 text-[11px] text-blue-700 hover:underline" onClick={() => setExtra(Math.round(due * 100) / 100)}>About {gh(due)} more is due</button> : null}
              </div>
              <div><Label className="text-xs">Paid by</Label>
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>{["Cash", "Mobile Money", "Bank Transfer", "Card", "Cheque"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label className="text-xs">Cash account (till)</Label>
                <Select value={accountId} onValueChange={setAccountId}>
                  <SelectTrigger className="h-9"><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{accounts.map((a) => <SelectItem key={a.genericCashAccountId} value={String(a.genericCashAccountId)}>{a.accountName}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label className="text-xs">Date</Label><Input type="date" className="h-9" value={date} onChange={(e) => setDate(e.target.value)} /></div>
              <div className="sm:col-span-2 lg:col-span-4"><Label className="text-xs">Reason</Label>
                <ReasonSelect options={SALE_RETURN_REASONS} value={reason} onChange={setReason} />
              </div>
            </div>

            {preview ? (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm lg:col-span-2">
                <div className="mb-1 font-semibold text-emerald-900">What will happen</div>
                <ul className="space-y-0.5 text-emerald-900">
                  <li>Items coming back are worth <b>{gh(preview.returnedValue)}</b> (with tax, after the sale&apos;s discount).</li>
                  <li>The new sale is <b>{gh(preview.newSaleTotal)}</b>{preview.valueUsed ? <>; <b>{gh(preview.valueUsed)}</b> of it is paid by the returned items</> : null}.</li>
                  {preview.amountPaid ? <li>The customer pays <b>{gh(preview.amountPaid)}</b> extra.</li> : null}
                  {preview.refunded ? <li>The customer gets <b>{gh(preview.refunded)}</b> back from the till.</li> : null}
                  {preview.method === "OffOldDebt" ? <li>This sale was not fully paid, so the returned value comes off what is still owed on it.</li> : null}
                  {preview.stillOwed > 0 ? <li className="text-amber-800">Still owed on the new sale: <b>{gh(preview.stillOwed)}</b>.</li> : <li>Nothing is left owing on the new sale.</li>}
                </ul>
              </div>
            ) : null}
            {error ? <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 lg:col-span-2">{error}</p> : null}
          </div>
        )}
        <FormDialogFooter onCancel={() => onOpenChange(false)} cancelDisabled={busy === "post"}>
          {!preview ? (
            <Button onClick={() => run(false)} disabled={busy !== null} className={FORM_DIALOG_PRIMARY.orange}>
              {busy === "preview" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Review exchange
            </Button>
          ) : (
            <Button onClick={() => run(true)} disabled={busy !== null} className={FORM_DIALOG_PRIMARY.orange}>
              {busy === "post" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Record exchange
            </Button>
          )}
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 723: tick the exact items coming back, or enter how many come back from each batch. */
function TrackedBack({ line, units, batches, onUnits, onBatches }: {
  line: SoldTrackingLine
  units: number[]
  batches: Record<number, string>
  onUnits: (u: number[]) => void
  onBatches: (b: Record<number, string>) => void
}) {
  if (line.method === "Serial") {
    return (
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
        {line.rows.map((r) => (
          <label key={r.unitId} className="flex items-center gap-1.5 text-xs">
            <Checkbox checked={units.includes(r.unitId!)}
              onCheckedChange={(c) => onUnits(c ? [...units, r.unitId!] : units.filter((u) => u !== r.unitId))} />
            {r.identifier ?? `Item #${r.unitId}`}
          </label>
        ))}
      </div>
    )
  }
  return (
    <div className="mt-1 space-y-1">
      {line.rows.map((r) => (
        <div key={r.batchId} className="flex items-center gap-2 text-xs">
          <span className="min-w-0 flex-1 truncate">{r.label ?? `Batch #${r.batchId}`}{r.expiry ? ` · expires ${r.expiry}` : ""} <span className="text-slate-500">({r.quantity} sold)</span></span>
          <NumberInput className="h-7 w-20 text-right" min="0" max={r.quantity} step="1" placeholder="0" value={batches[r.batchId!] ?? ""}
            onChange={(e) => onBatches({ ...batches, [r.batchId!]: e.target.value })} />
        </div>
      ))}
    </div>
  )
}
