"use client"

// Generic inventory costing (migration 555, Phase 1).
//   InventoryCostingSection  -- the product form's "Inventory & Costing Settings"
//   CostLayersDialog         -- one product's cost layers and what used them
//   CostingSettingsPanel     -- company defaults (/generic-financial-settings), history, reconciliation
//   CostingDefaultsDialog    -- the same panel as a pop-up on /generic-products
// Costing assigns COST to what leaves stock; it does not pick which physical
// unit leaves (batches / expiry still decide that). Phase 1 changes no P&L.

import { useEffect, useState } from "react"
import { Loader2, Layers, AlertTriangle, CheckCircle2, Coins, Save } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FormSection, FormField } from "@/components/ui/form-section"
import { useToast } from "@/hooks/use-toast"
import { fmtMoney } from "@/lib/currency"
import { Switch } from "@/components/ui/switch"
import {
  COSTING_METHODS, RECOGNITION_POLICIES, deferredExplanation, getCostConsumption, getCostLayers, getCostReconciliation,
  getCostingPolicyLog, getCostingSettings, getDocumentCostEffects, saveCostingSettings, saveRecognitionSettings,
  type CostDocumentType, type CostingMethod, type GenericCostConsumption, type GenericCostDocumentEffect, type GenericCostLayer,
  type GenericCostReconciliationRow, type GenericCostingPolicyLogRow, type RecognitionPolicy,
} from "@/lib/api/generic-costing"

const qty = (n: number | null | undefined) => {
  const v = Number(n ?? 0)
  return Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")
}
const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : "")
const methodLabel = (m: string | null | undefined) => COSTING_METHODS.find((x) => x.value === m)?.label ?? m ?? ""

// ------------------------------------------------------------ form section ---

export function InventoryCostingSection({
  value, onChange, companyMethod, canEdit, isNew,
  recognition, onRecognitionChange, companyRecognition, purposes,
}: {
  /** "" = use the company default */
  value: CostingMethod | ""
  onChange: (v: CostingMethod | "") => void
  companyMethod: CostingMethod
  canEdit: boolean
  isNew: boolean
  /** 557: "" = use the company default */
  recognition: RecognitionPolicy | ""
  onRecognitionChange: (v: RecognitionPolicy | "") => void
  companyRecognition: RecognitionPolicy
  purposes: { canSell?: boolean; canUseInternally?: boolean; canUseInProduction?: boolean }
}) {
  const effective = (value || companyMethod) as CostingMethod
  const info = COSTING_METHODS.find((m) => m.value === effective)
  const effectiveRec = (recognition || companyRecognition) as RecognitionPolicy
  const recLabel = (v: RecognitionPolicy) => RECOGNITION_POLICIES.find((r) => r.value === v)?.label ?? v
  return (
    <FormSection title="Inventory & Costing Settings" color="teal" columns={1}>
      <FormField
        label="Inventory costing method"
        info={<>
          The costing method decides which purchase&apos;s cost is used when this item is sold, used internally,
          lost or damaged. It is an accounting rule: it does <b>not</b> decide which physical unit leaves the shelf
          (batches and expiry dates still do that).
        </>}
      >
        <Select value={value || "DEFAULT"} onValueChange={(v) => onChange(v === "DEFAULT" ? "" : (v as CostingMethod))} disabled={!canEdit}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="DEFAULT">Use company default ({companyMethod})</SelectItem>
            {COSTING_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </FormField>
      {info && (
        <div className="rounded-md border border-teal-100 bg-teal-50/50 px-3 py-2 text-xs text-slate-700 space-y-1">
          <div>{info.description}</div>
          <div className="text-slate-500">{info.standard}</div>
          {!isNew && (
            <div className="text-slate-500">
              A change applies to stock that leaves from now on. Sales and uses already recorded keep the cost they were given.
            </div>
          )}
        </div>
      )}
      <FormField
        label="When the cost reaches Profit & Loss"
        info={<>
          <b>Expense at purchase</b> puts the whole purchase on the P&amp;L when it is approved (the simple way, and the default).
          {" "}<b>Deferred</b> keeps it as stock until it is sold or used. Purchases already made keep the treatment they were made with.
        </>}
      >
        <Select value={recognition || "DEFAULT"} onValueChange={(v) => onRecognitionChange(v === "DEFAULT" ? "" : (v as RecognitionPolicy))} disabled={!canEdit}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="DEFAULT">Use company default ({recLabel(companyRecognition)})</SelectItem>
            {RECOGNITION_POLICIES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </FormField>
      <div className="rounded-md border border-teal-100 bg-teal-50/50 px-3 py-2 text-xs text-slate-700 space-y-1">
        {effectiveRec === "DEFERRED" ? (
          <div>{deferredExplanation(purposes)}</div>
        ) : (
          <div>Each purchase of this item is a P&amp;L expense when approved. When it is later sold or used, its cost ({effective})
            is shown for profit analysis only — it is never expensed twice.</div>
        )}
        <div className="text-slate-500">
          Together: {effective} decides <i>which</i> purchase&apos;s cost goes with each sale or use; this setting decides <i>when</i> that cost reaches the P&amp;L.
          {!isNew && " A change applies to purchases made from now on."}
        </div>
        {!canEdit && <div className="text-amber-700">You can see these settings but not change them.</div>}
      </div>
    </FormSection>
  )
}

// ---------------------------------------------------------- layers dialog ---

const KIND_LABEL: Record<string, string> = {
  Draw: "Used", Retire: "Reversed at source", Provisional: "Provisional", Settle: "Covered a provisional",
}

export function CostLayersDialog({
  productId, productName, unit, open, onOpenChange,
}: {
  productId: number | null
  productName?: string | null
  unit?: string | null
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const [layers, setLayers] = useState<GenericCostLayer[] | null>(null)
  const [uses, setUses] = useState<GenericCostConsumption[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || productId == null) return
    let cancelled = false
    setLayers(null); setUses(null); setError(null)
    Promise.all([getCostLayers(productId), getCostConsumption(productId)])
      .then(([l, u]) => { if (!cancelled) { setLayers(l); setUses(u) } })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
    return () => { cancelled = true }
  }, [open, productId])

  const u = unit || "units"
  const open_ = (layers ?? []).filter((l) => l.remainingQuantity > 0)
  const stockQty = open_.reduce((a, l) => a + l.remainingQuantity, 0)
  const stockVal = open_.reduce((a, l) => a + l.remainingCost, 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-teal-600" /> Cost layers{productName ? ` — ${productName}` : ""}
          </DialogTitle>
        </DialogHeader>
        {error ? (
          <p className="text-sm text-rose-700">{error}</p>
        ) : layers === null ? (
          <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        ) : (
          <Tabs defaultValue="layers">
            <div className="grid grid-cols-2 gap-3 text-sm mb-3">
              <div className="rounded border p-2">
                <div className="text-xs text-slate-500">In stock (from cost layers)</div>
                <div className="font-semibold tabular-nums">{qty(stockQty)} {u}</div>
              </div>
              <div className="rounded border p-2">
                <div className="text-xs text-slate-500">Stock value at acquisition cost</div>
                <div className="font-semibold tabular-nums">{fmtMoney(stockVal)}</div>
              </div>
            </div>
            <TabsList>
              <TabsTrigger value="layers">Where the cost came from ({layers.length})</TabsTrigger>
              <TabsTrigger value="uses">What used it ({uses?.length ?? 0})</TabsTrigger>
            </TabsList>

            <TabsContent value="layers" className="mt-3">
              {layers.length === 0 ? (
                <p className="text-sm text-slate-500">No stock has been costed in for this item yet.</p>
              ) : (
                <ul className="divide-y rounded border text-sm">
                  {layers.map((l) => (
                    <li key={l.genericCostLayerId} className="flex items-start justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800">{l.source}</div>
                        <div className="text-xs text-slate-500">
                          {day(l.acquisitionDate)}{l.supplierName ? ` · ${l.supplierName}` : ""} · {qty(l.originalQuantity)} {u} @ {fmtMoney(l.unitCost)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {l.recognitionPolicy === "DEFERRED"
                            ? <>Deferred · {fmtMoney(l.deferredRemainingCost)} of {fmtMoney(l.deferredTotalCost)} not yet on the P&amp;L</>
                            : <>Expensed at purchase</>}
                        </div>
                        {l.costBasis !== "Movement" && (
                          <div className="text-[11px] text-amber-700">
                            {l.costBasis === "Zero" ? "No cost was recorded for this stock." : "No cost was recorded for this stock; it uses the item's cost price."}
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-semibold tabular-nums">{qty(l.remainingQuantity)} {u} left</div>
                        <div className="text-[11px] text-slate-500 tabular-nums">{fmtMoney(l.remainingCost)} of {fmtMoney(l.totalCost)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>

            <TabsContent value="uses" className="mt-3">
              {!uses || uses.length === 0 ? (
                <p className="text-sm text-slate-500">Nothing has used this item&apos;s stock yet.</p>
              ) : (
                <ul className="divide-y rounded border text-sm">
                  {uses.map((a) => (
                    <li key={a.genericCostAllocationId} className="flex items-start justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800">
                          {a.document}
                          <Badge variant="outline" className="ml-2 text-[10px]">{KIND_LABEL[a.kind] ?? a.kind}</Badge>
                          {a.costingMethod && <Badge variant="outline" className="ml-1 text-[10px]">{a.costingMethod}</Badge>}
                        </div>
                        <div className="text-xs text-slate-500">
                          {day(a.movementDate)} · from {a.layerSource} · {qty(a.quantity)} {u} @ {fmtMoney(a.unitCost)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {a.recognizedCost !== 0
                            ? <>Put {fmtMoney(a.recognizedCost)} on the P&amp;L</>
                            : a.kind === "Retire" ? <>Not a P&amp;L event</> : <>Already expensed at purchase — cost shown for analysis</>}
                        </div>
                        {a.restoredQuantity > 0 && (
                          <div className="text-[11px] text-emerald-700">{qty(a.restoredQuantity)} {u} put back ({fmtMoney(a.restoredCost)})</div>
                        )}
                      </div>
                      <div className="text-right shrink-0 font-semibold tabular-nums">{fmtMoney(a.cost)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------- company settings panel ---
// The ONE place for company-level costing (Setup -> Financial Settings), like
// Poultry's Financial Settings page. Products only override it; a purchase
// line overrides the product when the company allows it.

const RECOGNITION_HINT: Record<RecognitionPolicy, string> = {
  EXPENSE_AT_PURCHASE: "Best for small or everyday items you use up quickly.",
  DEFERRED: "Best for stock bought to resell, where profit should match what was sold.",
}

export function CostingSettingsPanel({ canEdit, onSaved }: { canEdit: boolean; onSaved?: () => void }) {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [method, setMethod] = useState<CostingMethod>("FIFO")
  const [saved, setSaved] = useState<CostingMethod>("FIFO")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [log, setLog] = useState<GenericCostingPolicyLogRow[]>([])
  const [recon, setRecon] = useState<GenericCostReconciliationRow[] | null>(null)
  const [rec, setRec] = useState<RecognitionPolicy>("EXPENSE_AT_PURCHASE")
  const [savedRec, setSavedRec] = useState<RecognitionPolicy>("EXPENSE_AT_PURCHASE")
  const [allowOverride, setAllowOverride] = useState(false)
  const [savedAllow, setSavedAllow] = useState(false)
  const [cutover, setCutover] = useState<string | null>(null)

  async function load() {
    setLoading(true); setRecon(null); setReason("")
    try {
      const s = await getCostingSettings()
      setMethod(s.costingMethod); setSaved(s.costingMethod)
      setRec(s.recognitionPolicy ?? "EXPENSE_AT_PURCHASE"); setSavedRec(s.recognitionPolicy ?? "EXPENSE_AT_PURCHASE")
      setAllowOverride(!!s.allowPurchaseOverride); setSavedAllow(!!s.allowPurchaseOverride)
      setCutover(s.recognitionCutover ? s.recognitionCutover.slice(0, 10) : null)
    } catch (e: any) {
      toast({ title: "Could not load financial settings", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
    getCostingPolicyLog().then(setLog).catch(() => setLog([]))
    getCostReconciliation().then(setRecon).catch(() => setRecon([]))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])

  async function saveMethod() {
    setSaving(true)
    try {
      await saveCostingSettings(method, reason.trim() || null)
      setSaved(method); setReason(""); onSaved?.()
      toast({ title: "Company costing method saved", description: `${method} applies to stock that leaves from now on.` })
      setLog(await getCostingPolicyLog())
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  async function saveRec() {
    setSaving(true)
    try {
      await saveRecognitionSettings(rec, allowOverride, reason.trim() || null)
      setSavedRec(rec); setSavedAllow(allowOverride); setReason(""); onSaved?.()
      toast({ title: "Cost recognition saved", description: "New purchases from now on use it. Purchases already made are unchanged." })
      setLog(await getCostingPolicyLog())
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message, variant: "destructive" })
    } finally { setSaving(false) }
  }

  if (loading) {
    return <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
  }

  const info = COSTING_METHODS.find((m) => m.value === method)
  const review = (recon ?? []).filter((r) => r.status !== "OK")
  const recDirty = rec !== savedRec || allowOverride !== savedAllow
  const lastRec = log.find((g) => g.scope === "Company" && (g.field === "Recognition" || g.field === "PurchaseOverride"))

  return (
    <div className="space-y-4">
      {/* 1. When stock cost reaches the P&L */}
      <Card className="gap-0 py-0">
        <CardContent className="p-4 space-y-3">
          <div>
            <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Coins className="h-5 w-5 text-emerald-600" /> Cost recognition</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              When a purchase&apos;s cost counts on the Profit &amp; Loss. Stock is tracked either way. Every product follows
              this unless it is given its own setting on the product form.
            </p>
          </div>
          <div className="space-y-2">
            {RECOGNITION_POLICIES.map((p) => {
              const selected = rec === p.value
              return (
                <button key={p.value} type="button" disabled={!canEdit} onClick={() => setRec(p.value)}
                  className={`w-full text-left rounded-lg border p-3 transition ${selected ? "border-emerald-500 bg-emerald-50" : "border-slate-200 hover:border-slate-300"} ${!canEdit ? "opacity-60 cursor-not-allowed" : ""}`}>
                  <div className="flex items-start gap-3">
                    <span className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${selected ? "border-emerald-600 bg-emerald-600" : "border-slate-300"}`} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-slate-900">{p.label}</span>
                        {p.value === "EXPENSE_AT_PURCHASE" && <Badge variant="secondary" className="text-xs">Current standard</Badge>}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{RECOGNITION_HINT[p.value]}</p>
                      <p className="text-xs text-slate-500 mt-1">{p.description}</p>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
          <label className="flex items-start gap-2 text-sm border-t pt-3">
            <Switch checked={allowOverride} onCheckedChange={setAllowOverride} disabled={!canEdit} className="mt-0.5" />
            <span>
              Allow a purchase line to override its product&apos;s cost recognition
              <span className="block text-xs text-slate-500">Off: every purchase follows the product (or this company default). On: users with costing edit rights can choose per line when buying.</span>
            </span>
          </label>
          <div className="text-xs text-slate-500 border-t pt-3 space-y-1">
            {cutover && <div>The Profit &amp; Loss follows these rules from {cutover}. Earlier periods keep the figures they had.</div>}
            {lastRec && <div>Last changed on {day(lastRec.effectiveAt)}{lastRec.changedBy ? ` by ${lastRec.changedBy}` : ""}.</div>}
          </div>
          {canEdit && recDirty && (
            <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3">
              <div className="flex items-start gap-2 text-xs text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                This applies to purchases made from now on. Purchases already recorded keep the treatment they were made with, so past reports do not change.
              </div>
              <div>
                <Label className="text-xs">Reason for the change (optional)</Label>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. accountant's advice" />
              </div>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => { setRec(savedRec); setAllowOverride(savedAllow) }} disabled={saving}>Discard</Button>
                <Button size="sm" onClick={saveRec} disabled={saving}>{saving ? "Saving…" : <><Save className="h-4 w-4 mr-1" />Save cost recognition</>}</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Which layer's cost a sale or use takes */}
      <Card className="gap-0 py-0">
        <CardContent className="p-4 space-y-3">
          <div>
            <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Layers className="h-5 w-5 text-teal-600" /> Costing method</h2>
            <p className="text-sm text-slate-500 mt-0.5">Which purchase&apos;s cost is given to stock when it is sold or used. Products set to &quot;Use company default&quot; follow this.</p>
          </div>
          <Select value={method} onValueChange={(v) => setMethod(v as CostingMethod)} disabled={!canEdit}>
            <SelectTrigger className="max-w-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              {COSTING_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
            </SelectContent>
          </Select>
          {info && <p className="text-xs text-slate-600">{info.description} <span className="text-slate-500">{info.standard}</span></p>}
          {canEdit && method !== saved && (
            <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3">
              <div className="flex items-start gap-2 text-xs text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Changing from {saved} to {method} changes the cost given to every future sale and use of products that follow the
                company default. Past records do not change.
              </div>
              <div>
                <Label className="text-xs">Reason for the change</Label>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. accountant's advice" />
              </div>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setMethod(saved)} disabled={saving}>Discard</Button>
                <Button size="sm" onClick={saveMethod} disabled={saving}>{saving ? "Saving…" : `Save ${method}`}</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {!canEdit && <p className="text-xs text-slate-500">You can see these settings but not change them.</p>}

      {/* 3. Checks and history */}
      <Card className="gap-0 py-0">
        <CardContent className="p-4">
          <Tabs defaultValue="recon">
            <TabsList>
              <TabsTrigger value="recon">Stock vs cost layers{review.length ? ` (${review.length})` : ""}</TabsTrigger>
              <TabsTrigger value="log">Changes ({log.length})</TabsTrigger>
            </TabsList>
            <TabsContent value="recon" className="mt-3">
              {recon === null ? (
                <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
              ) : recon.length === 0 ? (
                <p className="text-sm text-slate-500">No stocked items yet.</p>
              ) : (
                <>
                  <p className="text-xs text-slate-500 mb-2">
                    Each item&apos;s stock compared with its cost layers. &quot;Review&quot; means some stock has no recorded cost or
                    left before any was costed in, so it was costed at the item&apos;s cost price.
                  </p>
                  <ul className="divide-y rounded border text-sm">
                    {recon.map((r) => (
                      <li key={r.genericProductId} className="flex items-start justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 flex items-center gap-2">
                            {r.status === "OK"
                              ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                              : <AlertTriangle className={`h-4 w-4 ${r.status === "Mismatch" ? "text-rose-600" : "text-amber-600"}`} />}
                            {r.productName}
                            <Badge variant="outline" className="text-[10px]">{r.effectiveMethod}</Badge>
                          </div>
                          <div className="text-xs text-slate-500">
                            Stock {qty(r.currentStock)} · layers {qty(r.layerQuantity)}
                            {r.provisionalOpenQuantity > 0 ? ` · provisional ${qty(r.provisionalOpenQuantity)}` : ""}
                          </div>
                          {r.note && <div className="text-[11px] text-amber-700">{r.note}</div>}
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-semibold tabular-nums">{fmtMoney(r.operationalValue)}</div>
                          <div className="text-[11px] text-slate-500 tabular-nums">at cost price {fmtMoney(r.costPriceValue)}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </TabsContent>
            <TabsContent value="log" className="mt-3">
              {log.length === 0 ? (
                <p className="text-sm text-slate-500">Nothing has been changed yet.</p>
              ) : (
                <ul className="divide-y rounded border text-sm">
                  {log.map((g) => (
                    <li key={g.genericCostingPolicyLogId} className="px-3 py-2">
                      <div className="font-medium text-slate-800">
                        {g.scope === "Company" ? "Company default" : g.scope === "PurchaseLine" ? `Purchase line · ${g.productName ?? ""}` : g.productName ?? `Item #${g.genericProductId}`}
                        {g.field === "Recognition" ? " (cost recognition)" : g.field === "PurchaseOverride" ? " (purchase override)" : " (costing method)"}:{" "}
                        {label(g.oldMethod)} → {label(g.newMethod)}
                      </div>
                      <div className="text-xs text-slate-500">
                        {day(g.effectiveAt)}{g.changedBy ? ` · ${g.changedBy}` : ""}{g.reason ? ` · ${g.reason}` : ""}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  )
}

/** The same settings as a pop-up on the Products page. */
export function CostingDefaultsDialog({
  open, onOpenChange, canEdit, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  canEdit: boolean
  onSaved?: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Coins className="h-5 w-5 text-emerald-600" /> Inventory costing</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-slate-500 -mt-2">
          Company-wide settings, also under Setup &rarr; Financial Settings.{" "}
          <Link href="/generic-financial-settings" className="text-teal-700 underline">Open the page</Link>
        </p>
        {open && <CostingSettingsPanel canEdit={canEdit} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  )
}

const label = (v: string | null | undefined) =>
  v == null ? "default" : RECOGNITION_POLICIES.find((r) => r.value === v)?.label ?? v

// --------------------------------------------------- transaction effects ---

const EFFECT_LABEL: Record<string, string> = {
  NewLayer: "Added to stock", Draw: "Taken from stock", Retire: "Removed at source", Provisional: "Taken (no stock costed in)",
  Settle: "Covered an earlier provisional", Restore: "Put back into stock",
  RecognitionAdjustment: "Cost recognition changed", RecognitionAdjustmentReversed: "Recognition change reversed",
}

/** What one purchase / sale / use did to stock cost and to the P&L (stored figures). */
export function TransactionEffectsDialog({
  type, id, title, open, onOpenChange, revenue,
}: {
  type: CostDocumentType
  id: number | null
  title?: string
  open: boolean
  onOpenChange: (v: boolean) => void
  /** For a sale: its revenue, to show analytical gross profit. */
  revenue?: number | null
}) {
  const [rows, setRows] = useState<GenericCostDocumentEffect[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open || id == null) return
    let cancelled = false
    setRows(null); setError(null)
    getDocumentCostEffects(type, id)
      .then((r) => { if (!cancelled) setRows(r) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? String(e)) })
    return () => { cancelled = true }
  }, [open, type, id])

  const added = (rows ?? []).filter((r) => r.effect === "NewLayer")
  const taken = (rows ?? []).filter((r) => ["Draw", "Provisional", "Settle", "Retire"].includes(r.effect))
  const back = (rows ?? []).filter((r) => r.effect === "Restore")
  // 565: recognition adjustments of a purchase (no stock, cash or supplier change)
  const recAdj = (rows ?? []).filter((r) => r.effect === "RecognitionAdjustment" || r.effect === "RecognitionAdjustmentReversed")
  const recExpense = recAdj.reduce((a, r) => a + r.recognizedCost, 0)
  const recDeferred = recAdj.reduce((a, r) => a + r.deferredCost, 0)
  const addedCost = added.reduce((a, r) => a + r.cost, 0)
  const addedDeferred = added.reduce((a, r) => a + r.deferredCost, 0)
  const takenCost = taken.filter((r) => r.effect !== "Settle").reduce((a, r) => a + r.cost, 0) - back.reduce((a, r) => a + r.cost, 0)
  const recognised = taken.reduce((a, r) => a + r.recognizedCost, 0) + back.reduce((a, r) => a + r.recognizedCost, 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-5 w-5 text-teal-600" /> Transaction effects{title ? ` — ${title}` : ""}</DialogTitle>
        </DialogHeader>
        {error ? <p className="text-sm text-rose-700">{error}</p>
          : rows === null ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          : rows.length === 0 ? <p className="text-sm text-slate-500">This document did not move any stock cost.</p>
          : (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {added.length > 0 && <>
                  <Fig label="Added to stock at cost" value={fmtMoney(addedCost)} />
                  <Fig label="Expensed now (P&L)" value={fmtMoney(addedCost - addedDeferred)} />
                  <Fig label="Deferred (not yet on the P&L)" value={fmtMoney(addedDeferred)} />
                </>}
                {taken.length > 0 && <>
                  <Fig label="Acquisition cost taken from stock" value={fmtMoney(takenCost)} />
                  <Fig label="Put on the P&L by this" value={fmtMoney(recognised)} />
                  <Fig label="Already expensed at purchase" value={fmtMoney(Math.max(takenCost - recognised, 0))} />
                  {revenue != null && <Fig label="Analytical gross profit" value={fmtMoney(revenue - takenCost)} />}
                </>}
                {recAdj.length > 0 && <>
                  <Fig label="Recognition adjustments (expense)" value={fmtMoney(recExpense)} />
                  <Fig label="Deferred cost changed by" value={fmtMoney(recDeferred)} />
                  <Fig label="Net expensed for this purchase" value={fmtMoney(addedCost - addedDeferred + recExpense)} />
                </>}
              </div>
              <ul className="divide-y rounded border">
                {rows.map((r, i) => (
                  <li key={i} className="flex items-start justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800">
                        {r.productName} <Badge variant="outline" className="ml-1 text-[10px]">{EFFECT_LABEL[r.effect] ?? r.effect}</Badge>
                        {r.costingMethod && <Badge variant="outline" className="ml-1 text-[10px]">{r.costingMethod}</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {r.effect.startsWith("RecognitionAdjustment")
                          ? `${qty(r.quantity)} on hand · deferred ${fmtMoney(r.deferredCost)} · no stock, cash or supplier change · ${r.layerSource}`
                          : `${qty(r.quantity)} @ ${fmtMoney(r.unitCost ?? 0)} · ${r.layerSource}`}
                        {r.layerPolicy ? ` · ${r.layerPolicy === "DEFERRED" ? "deferred layer" : "expensed at purchase"}` : ""}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-semibold tabular-nums">{fmtMoney(r.cost)}</div>
                      {r.effect !== "NewLayer" && <div className="text-[11px] text-slate-500 tabular-nums">P&amp;L {fmtMoney(r.recognizedCost)}</div>}
                    </div>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-slate-500">
                Cash and supplier or customer balances are not shown here: they follow what was actually paid, whatever the cost recognition.
              </p>
            </div>
          )}
      </DialogContent>
    </Dialog>
  )
}

function Fig({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border p-2">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="font-semibold tabular-nums">{value}</div>
    </div>
  )
}

export { methodLabel }
