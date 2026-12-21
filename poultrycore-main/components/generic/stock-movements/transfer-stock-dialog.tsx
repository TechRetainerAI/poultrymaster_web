"use client"

/**
 * 589: Transfer stock between projects. Moves ownership of stock between
 * General company inventory, a project / contract and (as a source only)
 * Unassigned. Company stock, cash, payables, revenue and expense do not change:
 * the stock keeps its purchase, supplier, acquisition date and cost, and is
 * expensed in the destination when it is used. Already-expensed cost stays
 * where it was unless the user ticks "move it too".
 * "Review transfer" runs the real posting and rolls it back; "Transfer" sends
 * the same request with that preview's fingerprint.
 */

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowRightLeft, Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormField, FormSection } from "@/components/ui/form-section"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { NumberInput } from "@/components/ui/number-input"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { ReasonSelect } from "@/components/ui/reason-select"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { useProjectOptions } from "@/hooks/use-generic-projects"
import { STOCK_TRANSFER_REASONS } from "@/lib/reversal-reasons"
import type { GenericProduct } from "@/lib/api/generic"
import {
  StockMoveError, getStockByScope, postStockTransfer, previewStockTransfer,
  type StockByScope, type StockTransfer, type StockTransferInput,
} from "@/lib/api/generic-stock-movements"
import { Figure, SectionLabel, fmtQty } from "./impact-panel"
import { scopeFromValue, type ScopeValue } from "./scope-fields"
import { SaleTrackingPicker, pickCount, type SalePick } from "@/components/generic/tracking/sale-tracking-picker"
import { getProductTracking, type ProductTracking } from "@/lib/api/generic-inventory-tracking"

const today = () => new Date().toISOString().slice(0, 10)
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)
const valueOf = (kind: string, projectId: number | null | undefined): ScopeValue =>
  kind === "Project" ? `p:${projectId}` : kind === "General" ? "general" : "unassigned"

export interface TransferPrefill {
  productId?: number | null
  from?: ScopeValue | null
  to?: ScopeValue | null
  quantity?: number | null
}

export function TransferStockDialog({ open, onOpenChange, products, prefill, onPosted }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: GenericProduct[]
  prefill?: TransferPrefill | null
  onPosted?: (t: StockTransfer) => void
}) {
  const { toast } = useToast()
  const gh = useFmt()
  const { options: projects } = useProjectOptions(false)

  const [productId, setProductId] = useState("")
  const [stock, setStock] = useState<StockByScope | null>(null)
  const [fromV, setFromV] = useState<ScopeValue>("")
  const [toV, setToV] = useState<ScopeValue>("")
  const [quantity, setQuantity] = useState("")
  const [date, setDate] = useState(today())
  const [reason, setReason] = useState("")
  const [notes, setNotes] = useState("")
  const [choose, setChoose] = useState(false)
  const [layerQty, setLayerQty] = useState<Record<number, string>>({})
  const [moveExpensed, setMoveExpensed] = useState(false)
  const [preview, setPreview] = useState<StockTransfer | null>(null)
  const [busy, setBusy] = useState<"preview" | "post" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const requestKey = useRef(newKey())
  // 706: Batch / Serial items move chosen batches / items
  const [trk, setTrk] = useState<SalePick[]>([])
  const [trkSettings, setTrkSettings] = useState<ProductTracking | null>(null)
  const product = useMemo(() => products.find((p) => String(p.genericProductId) === productId) ?? null, [products, productId])
  const method = product?.trackingMethod ?? "Quantity"
  const tracked = method !== "Quantity"

  useEffect(() => {
    setTrk([]); setTrkSettings(null)
    if (product && tracked) { setChoose(false); getProductTracking(product.genericProductId).then(setTrkSettings).catch(() => {}) }
  }, [product, tracked, fromV])

  useEffect(() => {
    if (!open) return
    setProductId(prefill?.productId ? String(prefill.productId) : "")
    setFromV(prefill?.from ?? ""); setToV(prefill?.to ?? "")
    setQuantity(prefill?.quantity ? String(prefill.quantity) : "")
    setDate(today()); setReason(""); setNotes(""); setChoose(false); setLayerQty({}); setMoveExpensed(false)
    setPreview(null); setError(null); setStock(null); requestKey.current = newKey()
  }, [open, prefill])

  useEffect(() => {
    if (!open || !productId) { setStock(null); return }
    let live = true
    getStockByScope(Number(productId)).then((r) => { if (live) setStock(r[0] ?? null) }).catch(() => { if (live) setStock(null) })
    return () => { live = false }
  }, [open, productId])

  useEffect(() => { setPreview(null); setError(null) },
    // moving the expensed cost does not change the stock preview (or its fingerprint)
    [productId, fromV, toV, quantity, date, reason, notes, choose, layerQty, trk])

  const unit = stock?.unit ?? "units"
  const holdings = stock?.scopes ?? []
  const fromHolding = holdings.find((s) => valueOf(s.scopeKind, s.projectId) === fromV) ?? null
  const toHolding = holdings.find((s) => valueOf(s.scopeKind, s.projectId) === toV) ?? null
  const fromLayers = useMemo(
    () => (stock?.layers ?? []).filter((l) => valueOf(l.scopeKind, l.projectId) === fromV),
    [stock, fromV])
  const chosenTotal = Object.values(layerQty).reduce((a, v) => a + (Number(v) || 0), 0)
  const qty = choose ? chosenTotal : Number(quantity) || 0

  function buildInput(): StockTransferInput | string {
    if (!productId) return "Choose an item."
    if (!fromV) return "Choose where the stock comes from."
    if (!toV) return "Choose where the stock goes."
    if (fromV === toV) return "The stock already belongs there. Choose a different destination."
    if (!(qty > 0)) return choose ? "Enter how much to take from each source." : "Enter a quantity greater than zero."
    if (fromHolding && qty > fromHolding.quantity + 0.0005) return `${fromHolding.scope} has only ${fmtQty(fromHolding.quantity)} ${unit}.`
    if (tracked && method === "Serial" && Math.abs(pickCount(method, trk) - qty) > 0.0005) return "Choose the items to transfer."
    if (tracked && trk.length > 0 && Math.abs(pickCount(method, trk) - qty) > 0.0005) return "The batches chosen must add up to the quantity."
    if (!reason.trim()) return "Give a reason for the transfer."
    const from = scopeFromValue(fromV)
    const to = scopeFromValue(toV)
    return {
      productId: Number(productId),
      from: { kind: from.kind as "General" | "Project" | "Unassigned", projectId: from.projectId ?? null },
      to: { kind: to.kind as "General" | "Project", projectId: to.projectId ?? null },
      quantity: qty,
      date: date || null,
      reason: reason.trim(),
      notes: notes.trim() || null,
      sourceLayers: choose
        ? Object.entries(layerQty).filter(([, v]) => Number(v) > 0).map(([k, v]) => ({ layerId: Number(k), quantity: Number(v) }))
        : null,
      moveExpensedCost: moveExpensed,
      requestKey: requestKey.current,
      tracking: tracked && trk.length > 0 ? trk : null,
    }
  }

  async function review() {
    const input = buildInput()
    if (typeof input === "string") { setError(input); return }
    setBusy("preview"); setError(null)
    try { setPreview(await previewStockTransfer(input)) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }

  async function post() {
    const input = buildInput()
    if (typeof input === "string" || !preview) return
    setBusy("post"); setError(null)
    try {
      const res = await postStockTransfer({ ...input, expectedFingerprint: preview.fingerprint })
      toast({ title: "Stock transferred", description: `${res.reference}: ${fmtQty(res.quantity)} ${res.unit} ${res.fromScope} → ${res.toScope}` })
      onPosted?.(res)
      onOpenChange(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      if (e instanceof StockMoveError && e.code === "ImpactChanged") { setPreview(null); void review() }
    } finally { setBusy(null) }
  }

  const toOptions = projects.filter((o) => `p:${o.projectId}` !== fromV)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ArrowRightLeft} color="blue">Transfer stock between projects</FormDialogTitle>
          <DialogDescription>
            Changes who owns the stock, not how much the company has. It keeps its purchase, supplier and cost, and is
            expensed by the project that sells or uses it. No cash, supplier debt, revenue or expense is created.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
          <FormSection title="Item & quantity" color="blue" tinted>
            <FormField label="Item *" full>
              <Select value={productId} onValueChange={(v) => { setProductId(v); setFromV(""); setLayerQty({}) }}>
                <SelectTrigger><SelectValue placeholder="Select item" /></SelectTrigger>
                <SelectContent>
                  {products.filter((p) => p.isActive !== false && p.trackInventory !== false && Number(p.currentStock) > 0).map((p) => (
                    <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>
                      {p.productName} ({fmtQty(p.currentStock)} {p.unitOfMeasure || "units"} in stock)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="From *" hint={fromHolding ? `Available: ${fmtQty(fromHolding.quantity)} ${unit}` : undefined}>
              <Select value={fromV} onValueChange={(v) => { setFromV(v); setLayerQty({}) }} disabled={!stock}>
                <SelectTrigger><SelectValue placeholder={stock ? "Whose stock?" : "Choose an item first"} /></SelectTrigger>
                <SelectContent>
                  {holdings.length === 0 && <SelectItem value="none" disabled>No stock on record</SelectItem>}
                  {holdings.map((s) => (
                    <SelectItem key={valueOf(s.scopeKind, s.projectId)} value={valueOf(s.scopeKind, s.projectId)}>
                      {s.scope} — {fmtQty(s.quantity)} {unit}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="To *" hint={toV ? `Holds now: ${fmtQty(toHolding?.quantity ?? 0)} ${unit}` : undefined}>
              <Select value={toV} onValueChange={setToV}>
                <SelectTrigger><SelectValue placeholder="Who receives it?" /></SelectTrigger>
                <SelectContent>
                  {fromV !== "general" && <SelectItem value="general">General company inventory</SelectItem>}
                  {toOptions.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Projects &amp; contracts</SelectLabel>
                      {toOptions.map((o) => (
                        <SelectItem key={o.projectId} value={`p:${o.projectId}`}>{o.projectNumber} — {o.name}</SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
            </FormField>
            {!choose && (
              <FormField label="Quantity *">
                <NumberInput value={quantity} min={0} max={fromHolding?.quantity} onChange={(e) => setQuantity(e.target.value)} />
              </FormField>
            )}
            <FormField label="Date">
              <Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
            </FormField>
            {tracked && product && fromV && (fromV === "general" || fromV.startsWith("p:")) && (
              <div className="col-span-full">
                <SaleTrackingPicker purpose="removal" method={method} productId={product.genericProductId} productName={product.productName}
                  unit={unit} required={qty} value={trk} settings={trkSettings} onChange={setTrk}
                  scope={fromV === "general" ? { kind: "General" } : { kind: "Project", projectId: Number(fromV.slice(2)) }} />
                {method === "Batch" && trk.length === 0 && (
                  <p className="mt-1 text-xs text-slate-500">No batch chosen: the quantity is taken in costing order across the source&apos;s batches.</p>
                )}
              </div>
            )}
            {!tracked && fromV && fromLayers.length > 0 && (
              <div className="col-span-full space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600">
                    {choose ? "Choose how much to take from each source" : "Taken in costing order (FIFO / LIFO / HIFO) from the source's stock"}
                  </span>
                  <button type="button" className="text-blue-600 hover:underline" onClick={() => { setChoose(!choose); setLayerQty({}) }}>
                    {choose ? "Use costing order instead" : "Choose the stock sources"}
                  </button>
                </div>
                {choose && fromLayers.map((l) => (
                  <div key={l.layerId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-white p-2">
                    <div className="min-w-0 text-sm">
                      <div className="font-medium text-slate-800">{l.source}</div>
                      <div className="text-xs text-slate-500">{fmtQty(l.remaining)} {unit} left @ {gh(l.unitCost)}</div>
                    </div>
                    <div className="w-28">
                      <NumberInput value={layerQty[l.layerId] ?? ""} min={0} max={l.remaining} placeholder="Qty"
                                   onChange={(e) => setLayerQty((m) => ({ ...m, [l.layerId]: e.target.value }))} />
                    </div>
                  </div>
                ))}
                {choose && <p className="text-xs text-slate-500">Transferring {fmtQty(chosenTotal)} {unit}.</p>}
              </div>
            )}
          </FormSection>

          <FormSection title="Reason" color="amber" tinted columns={1}>
            <FormField label="Reason *">
              <ReasonSelect options={STOCK_TRANSFER_REASONS} value={reason} onChange={setReason} />
            </FormField>
            <FormField label="Notes">
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </FormField>
          </FormSection>

          {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

          {preview && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3">
              <SectionLabel>Transfer preview</SectionLabel>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Figure label={preview.fromScope} tone="text-red-600"
                        value={`${fmtQty(preview.fromAvailable ?? fromHolding?.quantity ?? 0)} → ${fmtQty((preview.fromAvailable ?? fromHolding?.quantity ?? 0) - preview.quantity)}`}
                        hint={unit} />
                <Figure label={preview.toScope} tone="text-emerald-700"
                        value={`${fmtQty(toHolding?.quantity ?? 0)} → ${fmtQty((toHolding?.quantity ?? 0) + preview.quantity)}`} hint={unit} />
                <Figure label="Company stock" value={`${fmtQty(stock?.companyStock ?? 0)} ${unit}`} hint="Unchanged" />
                <Figure label="Acquisition value reassigned" value={gh(preview.acquisitionValue)} hint="Company value unchanged" />
                <Figure label="Not yet expensed (moves with it)" value={gh(preview.deferredValue)} hint="Expensed by the destination when used" />
                <Figure label="Cash · supplier · revenue" value={gh(0)} tone="text-slate-500" hint="No money moves" />
              </div>
              {preview.alreadyExpensed > 0 && (
                <label className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
                  <input type="checkbox" className="mt-1" checked={moveExpensed} onChange={(e) => setMoveExpensed(e.target.checked)} />
                  <span>
                    {gh(preview.alreadyExpensed)} of this stock was already expensed by {preview.fromScope}. By default it stays there.
                    Tick to move that cost to {preview.toScope} too: two non-cash entries (−{gh(preview.alreadyExpensed)} {preview.fromScope},
                    +{gh(preview.alreadyExpensed)} {preview.toScope}), the company total does not change.
                  </span>
                </label>
              )}
              {preview.lines.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  <div className="text-[11px] text-slate-500">Stock sources transferred</div>
                  {preview.lines.map((l, i) => (
                    <div key={`${l.sourceLayerId}-${i}`} className="rounded-md border bg-white px-2.5 py-2 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-slate-800">{l.source}</span>
                        <span className="tabular-nums font-semibold">{gh(l.cost)}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600">
                        {fmtQty(l.quantity)} {unit} @ {gh(l.unitCost)}
                        {l.alreadyExpensed > 0 && <> · already expensed {gh(l.alreadyExpensed)}</>}
                        {l.wholeLayer && <> · whole source moves</>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <FormDialogFooter onCancel={() => onOpenChange(false)} cancelDisabled={busy === "post"}>
          <Button variant="outline" onClick={review} disabled={busy !== null}>
            {busy === "preview" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Checking…</> : preview ? "Refresh preview" : "Review transfer"}
          </Button>
          <Button className={FORM_DIALOG_PRIMARY.blue} onClick={post} disabled={!preview || busy !== null}>
            {busy === "post" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Transferring…</> : "Transfer stock"}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
