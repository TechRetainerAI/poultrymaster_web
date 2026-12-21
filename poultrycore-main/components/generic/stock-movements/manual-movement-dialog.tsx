"use client"

/**
 * 574: Record Manual Movement. Four operations:
 *   Add inventory      -- stock up (found, count surplus, other)
 *   Remove inventory   -- stock down WITHOUT a sale (damage, theft, expiry,
 *                         shortage, or a correction of a wrong entry)
 *   Set physical stock -- enter what is on the shelf; the server works out
 *                         the difference against the recorded stock
 *   Opening inventory  -- stock owned before VisibilityCore, with its cost
 *                         and whether that cost was already expensed
 * "Review impact" asks the server to run the real posting and roll it back;
 * "Post" sends the same request with that preview's fingerprint, so a stale
 * preview is refused instead of posted.
 */

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpDown, Loader2, Info } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FORM_DIALOG_PRIMARY, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { FormSection, FormField } from "@/components/ui/form-section"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { NumberInput } from "@/components/ui/number-input"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import type { GenericProduct } from "@/lib/api/generic"
import {
  ADD_REASONS, REMOVE_REASONS, RECOGNITION_STATUS_LABEL, StockMoveError,
  getStockSources, postManualMovement, previewManualMovement,
  type CostSource, type ManualMovementInput, type ManualOperation, type MovementImpact,
  type RecognitionStatus, type StockSource,
} from "@/lib/api/generic-stock-movements"
import { ImpactPanel, fmtQty } from "./impact-panel"
import { ScopeFields, scopeFromValue, splitsToParts, type ScopeValue, type SplitRow } from "./scope-fields"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"

import { companyToday } from "@/lib/regional/business-time"
import { TrackingLineCell } from "@/components/generic/tracking/tracking-line-cell"
import { SaleTrackingPicker, pickCount, type SalePick } from "@/components/generic/tracking/sale-tracking-picker"
import { getProductTracking, type ProductTracking } from "@/lib/api/generic-inventory-tracking"
import { trackingProgress, type TrackingEntry } from "@/lib/generic/tracking"
const OPS: { value: ManualOperation; label: string; blurb: string }[] = [
  { value: "Add", label: "Add inventory", blurb: "Stock goes up" },
  { value: "Remove", label: "Remove inventory", blurb: "Stock goes down, not a sale" },
  { value: "Count", label: "Set physical stock", blurb: "Enter what you counted" },
  { value: "Opening", label: "Opening inventory", blurb: "Owned before using the system" },
]

type CostChoice = "Actual" | "Estimated" | "ProductDefault" | "Unknown" | "Zero"

const today = () => companyToday()
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

export function ManualMovementDialog({ open, onOpenChange, products, onPosted, onTransfer }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: GenericProduct[]
  onPosted: (result: MovementImpact) => void
  /** 589: the chosen project does not hold enough -- offer to transfer stock to it first */
  onTransfer?: (prefill: { productId: number; to: ScopeValue; quantity: number | null }) => void
}) {
  const { toast } = useToast()
  const gh = useFmt()

  const [op, setOp] = useState<ManualOperation>("Remove")
  const [productId, setProductId] = useState("")
  const [quantity, setQuantity] = useState("")
  const [counted, setCounted] = useState("")
  const [reasonCode, setReasonCode] = useState("")
  const [explanation, setExplanation] = useState("")
  const [notes, setNotes] = useState("")
  const [date, setDate] = useState(today())
  const [costChoice, setCostChoice] = useState<CostChoice>("ProductDefault")
  const [unitCost, setUnitCost] = useState("")
  const [recognition, setRecognition] = useState<RecognitionStatus>("NotRecognized")
  const [sources, setSources] = useState<StockSource[] | null>(null)
  const [sourceQty, setSourceQty] = useState<Record<number, string>>({})
  // 587: project scope
  const { enabled: projectsOn } = useProjectsEnabled()
  const [scope, setScope] = useState<ScopeValue>("all")
  const [split, setSplit] = useState(false)
  const [splitRows, setSplitRows] = useState<SplitRow[]>([])

  const [impact, setImpact] = useState<MovementImpact | null>(null)
  const [busy, setBusy] = useState<"preview" | "post" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const requestKey = useRef(newKey())
  // 706: Batch / Serial items name their batches / items
  const [trkIn, setTrkIn] = useState<TrackingEntry[]>([])
  const [trkOut, setTrkOut] = useState<SalePick[]>([])
  const [trkSettings, setTrkSettings] = useState<ProductTracking | null>(null)

  const product = useMemo(() => products.find((p) => String(p.genericProductId) === productId) ?? null, [products, productId])
  const stock = Number(product?.currentStock ?? 0)
  const unit = product?.unitOfMeasure || "units"
  const countDiff = counted === "" ? null : Number(counted) - stock
  const direction: 1 | -1 | 0 = op === "Remove" ? -1 : op === "Count" ? (countDiff == null ? 0 : (Math.sign(countDiff) as 1 | -1 | 0)) : 1
  const method = product?.trackingMethod ?? "Quantity"
  const tracked = method !== "Quantity"
  // a tracked correction names the batches / items instead of choosing a stock source
  const isCorrection = op === "Remove" && !tracked && (reasonCode === "IncorrectOpening" || reasonCode === "RecordingError")
  const needsValuation = op === "Add" || op === "Opening" || (op === "Count" && direction > 0)
  const needsExplanation = reasonCode === "OtherCorrection" || reasonCode === "OtherAddition"
  // a count shortage is a loss; correcting a wrong entry is done with Remove inventory.
  const reasons = op === "Remove" ? REMOVE_REASONS
    : op === "Count" && direction < 0 ? REMOVE_REASONS.filter((r) => r.value !== "IncorrectOpening" && r.value !== "RecordingError")
    : ADD_REASONS

  // reset when opened
  useEffect(() => {
    if (!open) return
    setOp("Remove"); setProductId(""); setQuantity(""); setCounted(""); setReasonCode(""); setExplanation("")
    setNotes(""); setDate(today()); setCostChoice("ProductDefault"); setUnitCost(""); setRecognition("NotRecognized")
    setSources(null); setSourceQty({}); setImpact(null); setError(null); setErrorCode(null); requestKey.current = newKey()
    setScope("all"); setSplit(false); setSplitRows([])
    setTrkIn([]); setTrkOut([])
  }, [open])

  useEffect(() => {
    setTrkIn([]); setTrkOut([]); setTrkSettings(null)
    if (product && product.trackingMethod && product.trackingMethod !== "Quantity") {
      if (op === "Count") setOp("Add")
      getProductTracking(product.genericProductId).then(setTrkSettings).catch(() => {})
    }
  }, [product]) // eslint-disable-line react-hooks/exhaustive-deps

  // any change invalidates the preview
  useEffect(() => { setImpact(null); setError(null); setErrorCode(null) },
    [op, productId, quantity, counted, reasonCode, explanation, date, costChoice, unitCost, recognition, sourceQty, scope, split, splitRows, trkIn, trkOut])

  // 587: a removal defaults to "All projects"; an addition has no default (the owner is a real choice)
  const removal = direction < 0
  const showScope = projectsOn && !isCorrection && direction !== 0
  const allowSplit = showScope && !removal && op !== "Count" && !tracked
  useEffect(() => {
    if (removal) { if (scope === "") setScope("all") }
    else if (scope === "all" || scope === "unassigned") setScope("")
    if (!allowSplit) setSplit(false)
  }, [removal, allowSplit, scope])

  // default valuation follows the product's own cost price
  useEffect(() => {
    if (!product) return
    setCostChoice(Number(product.costPrice) > 0 ? "ProductDefault" : "Unknown")
  }, [product])

  // stock sources, for source-specific corrections
  useEffect(() => {
    if (!isCorrection || !productId) { setSources(null); return }
    let live = true
    getStockSources(Number(productId)).then((s) => { if (live) setSources(s) }).catch(() => { if (live) setSources([]) })
    return () => { live = false }
  }, [isCorrection, productId])

  // a count picks shortage / surplus itself unless the user chose a fitting reason
  useEffect(() => {
    if (op !== "Count") return
    if (direction < 0 && !REMOVE_REASONS.some((r) => r.value === reasonCode)) setReasonCode("CountShortage")
    if (direction > 0 && !ADD_REASONS.some((r) => r.value === reasonCode)) setReasonCode("CountSurplus")
  }, [op, direction, reasonCode])

  const correctable = (sources ?? []).filter((s) => reasonCode === "IncorrectOpening" ? s.correctableAsOpening : s.correctableAsRecordingError)
  const sourceTotal = Object.values(sourceQty).reduce((a, v) => a + (Number(v) || 0), 0)

  function buildInput(): ManualMovementInput | string {
    if (!product) return "Choose an item."
    if (op === "Count") {
      if (counted === "" || Number(counted) < 0) return "Enter the quantity you counted."
      if (countDiff === 0) return "The count matches the recorded stock — no movement is needed."
    } else if (!isCorrection && !(Number(quantity) > 0)) {
      return "Enter a quantity greater than zero."
    }
    if (op !== "Opening" && !reasonCode) return "Choose a reason."
    if (needsExplanation && explanation.trim().length < 5) return "Explain this movement."
    if (isCorrection && !(sourceTotal > 0)) return "Enter how much of the wrong entry to remove."
    const qtyTotal = op === "Count" ? Math.abs(countDiff ?? 0) : Number(quantity)
    if (showScope && !removal) {
      if (split) {
        const parts = splitsToParts(splitRows)
        if (parts.length < 2) return "Give at least two parts of the split a scope and a quantity."
        if (Math.abs(parts.reduce((a, p) => a + p.quantity, 0) - qtyTotal) > 0.0005) return "The split must add up to the quantity."
      } else if (!scope) {
        return "Choose who this stock belongs to: General company inventory or a project."
      }
    }
    if (tracked) {
      const need = Number(quantity) || 0
      if (direction > 0 && !trackingProgress(method as "Batch" | "Serial", trkIn, need).done) {
        return method === "Serial" ? "Enter every item added." : "Put the whole quantity into batches."
      }
      if (direction < 0 && Math.abs(pickCount(method, trkOut) - need) > 0.0005) {
        return method === "Serial" ? "Choose the items removed." : "Choose the batches the quantity is removed from."
      }
    }
    const ownCosts = tracked && direction > 0 && trkIn.some((r) => (r as any).cost != null || (r as any).unitCost != null)
    if (needsValuation && !ownCosts && (costChoice === "Actual" || costChoice === "Estimated") && !(Number(unitCost) > 0)) {
      return "Enter the unit cost, or choose another way to value the stock."
    }
    const input: ManualMovementInput = {
      productId: product.genericProductId,
      operation: op,
      quantity: op === "Count" ? null : isCorrection ? sourceTotal : Number(quantity),
      countedQuantity: op === "Count" ? Number(counted) : null,
      expectedStock: op === "Count" ? stock : null,
      reasonCode: op === "Opening" ? "OpeningInventory" : reasonCode,
      reason: explanation.trim() || null,
      notes: notes.trim() || null,
      date: date || null,
      requestKey: requestKey.current,
    }
    if (needsValuation) {
      input.costSource = costChoice === "ProductDefault" ? null : (costChoice as CostSource)
      input.unitCost = costChoice === "Actual" || costChoice === "Estimated" ? Number(unitCost) : null
    }
    if (op === "Opening") input.recognitionStatus = recognition
    if (tracked) input.tracking = direction > 0 ? trkIn : trkOut
    if (showScope) {
      if (split && allowSplit) input.splits = splitsToParts(splitRows)
      else input.scope = scopeFromValue(scope || "all")
    }
    if (isCorrection) {
      input.sourceLayers = Object.entries(sourceQty)
        .filter(([, v]) => Number(v) > 0)
        .map(([k, v]) => ({ layerId: Number(k), quantity: Number(v) }))
    }
    return input
  }

  async function review() {
    const input = buildInput()
    if (typeof input === "string") { setError(input); setErrorCode(null); return }
    setBusy("preview"); setError(null); setErrorCode(null)
    try { setImpact(await previewManualMovement(input)) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setErrorCode(e instanceof StockMoveError ? e.code : null) }
    finally { setBusy(null) }
  }

  async function post() {
    const input = buildInput()
    if (typeof input === "string" || !impact) return
    setBusy("post"); setError(null); setErrorCode(null)
    try {
      const res = await postManualMovement({ ...input, expectedFingerprint: impact.fingerprint })
      toast({
        title: res.pending ? "Submitted for approval" : "Movement recorded",
        description: res.pending
          ? `${res.reference}: stock does not change until it is approved.`
          : `${res.reference}: ${res.productName} ${res.quantity > 0 ? "+" : "−"}${fmtQty(Math.abs(res.quantity))}`
            + (res.newlyRecognized ? ` · P&L ${gh(res.newlyRecognized)}` : ""),
      })
      onPosted(res)
      onOpenChange(false)
    } catch (e) {
      const code = e instanceof StockMoveError ? e.code : null
      setError(e instanceof Error ? e.message : String(e)); setErrorCode(code)
      if (code === "ImpactChanged") { setImpact(null); void review() }
    } finally { setBusy(null) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ArrowUpDown} color="purple">Record Manual Movement</FormDialogTitle>
          <DialogDescription>
            Change stock without a sale or purchase. Every movement needs a reason, is valued from the stock it
            touches and can be reversed exactly later.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {OPS.map((o) => (
              <button key={o.value} type="button" onClick={() => { setOp(o.value); setReasonCode(""); setTrkIn([]); setTrkOut([]) }}
                      disabled={tracked && o.value === "Count"}
                      title={tracked && o.value === "Count" ? "Batch and serialized items are counted batch by batch / item by item: record differences with Add and Remove." : undefined}
                      className={cn("rounded-md border px-2.5 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-40",
                        op === o.value ? "border-purple-500 bg-purple-50 ring-1 ring-purple-500" : "border-slate-200 hover:bg-slate-50")}>
                <div className="text-sm font-semibold text-slate-900">{o.label}</div>
                <div className="text-[11px] text-slate-500">{o.blurb}</div>
              </button>
            ))}
          </div>

          <FormSection title="Item & quantity" color="purple" tinted>
            <FormField label="Item *" full>
              <Select value={productId} onValueChange={setProductId}>
                <SelectTrigger><SelectValue placeholder="Select item" /></SelectTrigger>
                <SelectContent>
                  {products.filter((p) => p.isActive !== false && p.trackInventory !== false).map((p) => (
                    <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>
                      {p.productName} ({fmtQty(p.currentStock)} {p.unitOfMeasure || "units"} in stock)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            {op === "Count" ? (
              <FormField label="Counted quantity *" hint={product ? `Recorded: ${fmtQty(stock)} ${unit}` : undefined}>
                <NumberInput value={counted} min={0} onChange={(e) => setCounted(e.target.value)} />
              </FormField>
            ) : !isCorrection ? (
              <FormField label="Quantity *" hint={product ? `In stock: ${fmtQty(stock)} ${unit}` : undefined}>
                <NumberInput value={quantity} min={0} onChange={(e) => setQuantity(e.target.value)} />
              </FormField>
            ) : null}
            <FormField label="Date">
              <Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
            </FormField>
            {/* 706: which batches / items */}
            {tracked && product && op !== "Count" && (
              <div className="col-span-full">
                {direction > 0 ? (
                  <TrackingLineCell method={method} productId={product.genericProductId} productName={product.productName} unit={unit}
                    required={Number(quantity) || 0} unitCost={Number(unitCost) || Number(product.costPrice) || 0} value={trkIn}
                    settings={trkSettings} today={today()} onChange={(rows) => setTrkIn(rows)} />
                ) : (
                  <SaleTrackingPicker purpose="removal" method={method} productId={product.genericProductId} productName={product.productName}
                    unit={unit} required={Number(quantity) || 0} value={trkOut} settings={trkSettings} onChange={setTrkOut} />
                )}
              </div>
            )}
            {op === "Count" && product && countDiff != null && (
              <div className={cn("col-span-full rounded-md border p-2 text-sm",
                countDiff === 0 ? "border-slate-200 bg-slate-50 text-slate-600"
                  : countDiff < 0 ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-700")}>
                {countDiff === 0
                  ? "The count matches the recorded stock: nothing to record."
                  : `Adjustment ${countDiff > 0 ? "+" : "−"}${fmtQty(Math.abs(countDiff))} ${unit} → stock becomes ${fmtQty(Number(counted))} ${unit}.`}
              </div>
            )}
          </FormSection>

          {op !== "Opening" && direction !== 0 && (
            <FormSection title="Reason" color="amber" tinted columns={1}>
              <FormField label="Reason *">
                <Select value={reasonCode} onValueChange={setReasonCode}>
                  <SelectTrigger><SelectValue placeholder="Why did the stock change?" /></SelectTrigger>
                  <SelectContent>
                    {reasons.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                {reasonCode && <p className="mt-1 text-xs text-slate-500">{reasons.find((r) => r.value === reasonCode)?.hint}</p>}
              </FormField>
              <FormField label={needsExplanation ? "Explanation *" : "Explanation"}>
                <Input value={explanation} maxLength={300} onChange={(e) => setExplanation(e.target.value)}
                       placeholder={needsExplanation ? "Required for this reason" : "Optional"} />
              </FormField>
              <p className="flex items-start gap-1.5 text-xs text-slate-500">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Selling? Use <Link className="text-blue-600 hover:underline" href="/generic-sales">Sales</Link>.
                  Bought stock? Use <Link className="text-blue-600 hover:underline" href="/generic-inventory">Purchases</Link>.
                  Used it in the business? Use <Link className="text-blue-600 hover:underline" href="/generic-internal-use">Internal use</Link>.
                  Undoing an earlier manual movement? Reverse it from the list instead.
                </span>
              </p>
            </FormSection>
          )}

          {showScope && (
            <ScopeFields removal={removal} value={scope} onChange={setScope} split={split} onSplitChange={setSplit}
                         splitRows={splitRows} onSplitRowsChange={setSplitRows} allowSplit={allowSplit}
                         quantity={op === "Count" ? Math.abs(countDiff ?? 0) : Number(quantity) || 0} unit={unit} />
          )}

          {isCorrection && (
            <FormSection title="Which entry was wrong?" color="rose" tinted columns={1}>
              {sources == null ? (
                <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading stock sources…</div>
              ) : correctable.length === 0 ? (
                <p className="text-sm text-slate-600">
                  No {reasonCode === "IncorrectOpening" ? "opening" : "opening or manually added"} stock of this item is left to correct.
                  A purchase is corrected by reversing the purchase.
                </p>
              ) : (
                <div className="space-y-2">
                  {correctable.map((s) => (
                    <div key={s.layerId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-white p-2">
                      <div className="min-w-0 text-sm">
                        <div className="font-medium text-slate-800">{s.source}</div>
                        <div className="text-xs text-slate-500">
                          {fmtQty(s.remaining)} {unit} left @ {gh(s.unitCost)}{projectsOn && s.scope ? ` · ${s.scope}` : ""}
                        </div>
                      </div>
                      <div className="w-28">
                        <NumberInput value={sourceQty[s.layerId] ?? ""} min={0} max={s.remaining} placeholder="Qty"
                                     onChange={(e) => setSourceQty((m) => ({ ...m, [s.layerId]: e.target.value }))} />
                      </div>
                    </div>
                  ))}
                  <p className="text-xs text-slate-500">
                    Removing {fmtQty(sourceTotal)} {unit}. A correction removes a wrong entry: no loss reaches the P&amp;L.
                    Purchased stock is never touched.
                  </p>
                </div>
              )}
            </FormSection>
          )}

          {needsValuation && product && (
            <FormSection title="Value of the stock" color="blue" tinted>
              <FormField label="How is it valued? *" full>
                <Select value={costChoice} onValueChange={(v) => setCostChoice(v as CostChoice)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Actual">Actual cost (known)</SelectItem>
                    <SelectItem value="Estimated">Estimated cost</SelectItem>
                    {Number(product.costPrice) > 0 && (
                      <SelectItem value="ProductDefault">Product default cost — {gh(Number(product.costPrice))} (estimate)</SelectItem>
                    )}
                    <SelectItem value="Unknown">Cost unknown (flag for valuation)</SelectItem>
                    <SelectItem value="Zero">Genuinely free (zero cost)</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              {(costChoice === "Actual" || costChoice === "Estimated") && (
                <FormField label="Unit cost *" hint="Acquisition cost per unit — never the selling price">
                  <NumberInput value={unitCost} min={0} onChange={(e) => setUnitCost(e.target.value)} />
                </FormField>
              )}
              {op === "Opening" && (
                <FormField label="Was this cost already expensed? *" full
                           info="The cost and whether it was expensed are separate. If your earlier books already counted this stock as an expense, choose 'Already expensed' so it is never expensed again when sold.">
                  <Select value={recognition} onValueChange={(v) => setRecognition(v as RecognitionStatus)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(RECOGNITION_STATUS_LABEL) as RecognitionStatus[]).map((k) => (
                        <SelectItem key={k} value={k}>{RECOGNITION_STATUS_LABEL[k]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
              )}
              {op === "Opening" && (
                <p className="col-span-full text-xs text-slate-500">
                  Opening inventory is stock you already owned. It is not a purchase, creates no supplier debt and moves no cash.
                  Date it on or before the item&apos;s first sale or purchase.
                </p>
              )}
            </FormSection>
          )}

          <FormSection title="Notes" color="slate" tinted columns={1}>
            <FormField label="Notes">
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </FormField>
          </FormSection>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <p>{error}</p>
              {errorCode === "ScopeShort" && onTransfer && product && (scope === "general" || scope.startsWith("p:")) && !split && (
                <Button size="sm" variant="outline" className="mt-2 border-blue-200 bg-white text-blue-700"
                        onClick={() => { onTransfer({ productId: product.genericProductId, to: scope, quantity: Number(quantity) || null }); onOpenChange(false) }}>
                  Transfer stock to it first
                </Button>
              )}
            </div>
          )}
          {impact && (
            <div className="rounded-lg border border-purple-200 bg-purple-50/40 p-3">
              <ImpactPanel impact={impact} title={impact.approvalRequired ? "Impact once approved" : "Financial impact preview"} />
              {impact.approvalRequired && (
                <p className="mt-2 text-xs text-slate-600">This company requires approval: nothing changes until a manager approves it.</p>
              )}
            </div>
          )}
        </div>

        <FormDialogFooter onCancel={() => onOpenChange(false)} cancelDisabled={busy === "post"}>
          <Button variant="outline" onClick={review} disabled={busy !== null}>
            {busy === "preview" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Checking…</> : impact ? "Refresh impact" : "Review impact"}
          </Button>
          <Button className={FORM_DIALOG_PRIMARY.purple} onClick={post} disabled={!impact || busy !== null}>
            {busy === "post" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Posting…</>
              : impact?.approvalRequired ? "Submit for approval" : "Post movement"}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
