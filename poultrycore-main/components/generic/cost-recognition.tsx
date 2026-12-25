"use client"

// 565: Generic cost recognition adjustments.
//   ChangeCostRecognitionDialog   -- change an approved purchase's remaining
//                                    stock between Expense at purchase and Deferred
//   RecognitionAdjustmentHistory  -- every adjustment, with view / reverse / export
//   RecognitionAdjustmentDialog   -- one adjustment in full
//   DeferredReconciliationCard    -- opening .. closing deferred inventory cost
// Every figure comes from the database (preview / stored adjustment); nothing
// is calculated here except sums of what the server returned.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { AlertTriangle, ArrowRight, ArrowRightLeft, CheckCircle2, Download, Eye, History, Info, Loader2, Search, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Card, CardContent } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ReasonSelect } from "@/components/ui/reason-select"
import { PromptDialog } from "@/components/ui/prompt-dialog"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useFmt } from "@/lib/currency"
import { COST_RECOGNITION_REASONS, COST_RECOGNITION_REVERSAL_REASONS } from "@/lib/reversal-reasons"
import {
  getDeferredReconciliation, getRecognitionAdjustment, getRecognitionPreview, listRecognitionAdjustments,
  policyShortLabel, postRecognitionAdjustment, reverseRecognitionAdjustment,
  type DeferredReconciliation, type RecognitionAdjustment, type RecognitionPolicy, type RecognitionPreview,
} from "@/lib/api/generic-costing"

import { companyToday } from "@/lib/regional/business-time"
import { companyCurrency } from "@/lib/currency"
const qty = (n: number | null | undefined) => {
  const v = Number(n ?? 0)
  return Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")
}
const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`

const STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  Eligible: { text: "Can be adjusted", tone: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  NoRemaining: { text: "Nothing left in stock", tone: "bg-slate-50 text-slate-600 border-slate-200" },
  AlreadyConverted: { text: "Already this treatment", tone: "bg-slate-50 text-slate-600 border-slate-200" },
  ReconciliationRequired: { text: "Reconciliation needed", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  Unsupported: { text: "Not supported", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  PurchaseNotApproved: { text: "Purchase not approved", tone: "bg-rose-50 text-rose-700 border-rose-200" },
}

/** Who may do what (backend enforces the same keys). */
export function useCostRecognitionAccess() {
  const p = usePermissions()
  return {
    view: p.isAdmin || p.can("generic.cost-recognition.view"),
    create: p.isAdmin || p.can("generic.cost-recognition.create"),
    reverse: p.isAdmin || p.can("generic.cost-recognition.reverse"),
    productDefaults: p.isAdmin || p.can("generic.inventory-costing.edit"),
  }
}

// ------------------------------------------------------------------ dialog ---

export function ChangeCostRecognitionDialog({
  purchaseId, open, onOpenChange, onDone,
}: {
  purchaseId: number | null
  open: boolean
  onOpenChange: (v: boolean) => void
  onDone?: (a: RecognitionAdjustment) => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = useCostRecognitionAccess()
  const [toPolicy, setToPolicy] = useState<RecognitionPolicy>("DEFERRED")
  const [pv, setPv] = useState<RecognitionPreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [date, setDate] = useState("")
  const [reason, setReason] = useState("")
  const [updateDefault, setUpdateDefault] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [requestKey, setRequestKey] = useState(newKey())

  // a fresh form (and request key) each time it opens
  useEffect(() => {
    if (!open || purchaseId == null) return
    setReason(""); setUpdateDefault(false); setConfirm(false); setRequestKey(newKey()); setError(null); setPv(null)
  }, [open, purchaseId])

  function apply(d: RecognitionPreview) {
    setPv(d)
    const eligible = d.lines.filter((l) => l.status === "Eligible" && l.eligibleAmount > 0)
    setSel(new Set(eligible.map((l) => l.layerId)))
    setDate(d.today)
  }

  useEffect(() => {
    if (!open || purchaseId == null) return
    setLoading(true); setError(null)
    getRecognitionPreview(purchaseId, toPolicy).then(apply)
      .catch((e) => setError(e?.message ?? String(e))).finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toPolicy, open, purchaseId])

  const chosen = useMemo(() => (pv?.lines ?? []).filter((l) => sel.has(l.layerId) && l.status === "Eligible"), [pv, sel])
  const total = Math.round(chosen.reduce((s, l) => s + l.eligibleAmount, 0) * 100) / 100
  const minDate = chosen.reduce((m, l) => (l.earliestDate > m ? l.earliestDate : m), "")
  const toDeferred = toPolicy === "DEFERRED"
  const expenseImpact = toDeferred ? -total : total
  const dateOk = !!date && (!minDate || date >= minDate) && (!pv || date <= pv.today)
  const partnersAffected = !!pv?.partnershipCoveredTo && !!date && date <= pv.partnershipCoveredTo
  const canPost = access.create && chosen.length > 0 && total > 0 && dateOk && reason.trim().length > 0

  async function post() {
    if (!pv) return
    setBusy(true)
    try {
      const r = await postRecognitionAdjustment({
        purchaseId: pv.purchaseId, layerIds: chosen.map((l) => l.layerId), toPolicy, effectiveDate: date,
        reason: reason.trim(), requestKey, expectedAmount: total, updateProductDefault: updateDefault,
      })
      toast({
        title: `${r.reference} posted`,
        description: `${toDeferred ? "Expense reduced" : "Expense increased"} by ${fmt(Math.abs(r.amount))}. No cash, supplier or stock change.`,
      })
      setConfirm(false); onOpenChange(false); onDone?.(r)
    } catch (e: any) {
      setConfirm(false)
      toast({ title: "Not posted", description: e?.message ?? String(e), variant: "destructive" })
      // a stale preview: show the current figures and a new request
      setRequestKey(newKey())
      if (purchaseId != null) getRecognitionPreview(purchaseId, toPolicy).then(apply).catch(() => {})
    } finally { setBusy(false) }
  }

  const products = Array.from(new Set(chosen.map((l) => l.productName)))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-5xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ArrowRightLeft className="h-5 w-5 text-teal-600" /> Change Inventory Cost Recognition</DialogTitle>
          <DialogDescription>
            Changes when this purchase&apos;s stock cost counts on the Profit &amp; Loss. The purchase, stock, supplier balance and cash stay exactly as they are.
          </DialogDescription>
        </DialogHeader>

        {error && <div className="rounded border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
        {!pv && !error && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}

        {pv && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-md border bg-slate-50 p-3 text-sm sm:grid-cols-4">
              <Fig label="Purchase" value={pv.purchaseRef} />
              <Fig label="Date" value={pv.purchaseDate} />
              <Fig label="Supplier" value={pv.supplierName ?? "—"} />
              <Fig label="Purchase total" value={fmt(pv.purchaseTotal)} />
              <Fig label="Original expense" value={pv.originalExpenseAmount != null ? fmt(pv.originalExpenseAmount) : "None"} />
              <Fig label="Active adjustments" value={String(pv.activeAdjustments)} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>New cost recognition</Label>
                <Select value={toPolicy} onValueChange={(v) => setToPolicy(v as RecognitionPolicy)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DEFERRED">Deferred — expense when sold or used</SelectItem>
                    <SelectItem value="EXPENSE_AT_PURCHASE">Expense at purchase — expense now</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Adjustment approach</Label>
                <Select value="REMAINING" onValueChange={() => {}}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="REMAINING">Adjust remaining inventory only (recommended)</SelectItem>
                    <SelectItem value="HISTORICAL" disabled>Recalculate historical recognition — not available yet</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-slate-500">Stock already sold or used keeps the treatment it had. Only what is still on hand changes, on the date below.</p>
              </div>
            </div>

            <div className="rounded border overflow-x-auto">
              <Table className="text-xs">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8" />
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Bought</TableHead>
                    <TableHead className="text-right">Sold / used</TableHead>
                    <TableHead className="text-right">On hand</TableHead>
                    <TableHead className="text-right">Cost recognised</TableHead>
                    <TableHead className="text-right">Deferred now</TableHead>
                    <TableHead>Now</TableHead>
                    <TableHead className="text-right">Eligible</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading && <TableRow><TableCell colSpan={9} className="text-center text-slate-500"><Loader2 className="inline h-4 w-4 animate-spin" /></TableCell></TableRow>}
                  {!loading && pv.lines.length === 0 && (
                    <TableRow><TableCell colSpan={9} className="text-center text-slate-500 py-4">This purchase has no stock lines.</TableCell></TableRow>
                  )}
                  {!loading && pv.lines.map((l) => {
                    const ok = l.status === "Eligible" && l.eligibleAmount > 0
                    const st = STATUS_LABEL[l.status] ?? STATUS_LABEL.Unsupported
                    return (
                      <TableRow key={l.layerId} className={ok ? "" : "opacity-80"}>
                        <TableCell>
                          <Checkbox disabled={!ok} checked={ok && sel.has(l.layerId)}
                            onCheckedChange={(v) => setSel((s) => { const n = new Set(s); v ? n.add(l.layerId) : n.delete(l.layerId); return n })} />
                        </TableCell>
                        <TableCell>
                          <div className="font-medium text-slate-800">{l.productName}</div>
                          <Badge variant="outline" className={`mt-0.5 text-[10px] ${st.tone}`}>{st.text}</Badge>
                          {l.message && <div className="mt-0.5 max-w-[16rem] text-[11px] text-slate-500">{l.message}</div>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{qty(l.originalQuantity)} {l.unit ?? ""}<div className="text-[11px] text-slate-500">{fmt(l.totalCost)}</div></TableCell>
                        <TableCell className="text-right tabular-nums">{qty(l.consumedQuantity)}<div className="text-[11px] text-slate-500">{fmt(l.consumedCost)}</div></TableCell>
                        <TableCell className="text-right tabular-nums">{qty(l.remainingQuantity)}<div className="text-[11px] text-slate-500">{fmt(l.remainingCost)}</div></TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(l.recognizedCost)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(l.deferredRemainingCost)}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          {policyShortLabel(l.currentPolicy)}
                          {l.currentPolicy !== l.originalPolicy && <div className="text-[10px] text-slate-500">was {policyShortLabel(l.originalPolicy)}</div>}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{ok ? fmt(l.eligibleAmount) : "—"}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cra-date">Effective date</Label>
                <Input id="cra-date" type="date" value={date} min={minDate || undefined} max={pv.today} onChange={(e) => setDate(e.target.value)} />
                <p className={`text-[11px] ${dateOk ? "text-slate-500" : "text-rose-700"}`}>
                  From {minDate || "—"} (the last time this stock moved) to today, {pv.today}. The P&amp;L shows the change in this date&apos;s period.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Reason *</Label>
                <ReasonSelect options={COST_RECOGNITION_REASONS} value={reason} onChange={setReason} placeholder="Why is the treatment changing?" />
              </div>
            </div>

            {access.productDefaults && products.length > 0 && (
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={updateDefault} onCheckedChange={(v) => setUpdateDefault(!!v)} className="mt-0.5" />
                <span>
                  Also update the product&apos;s default cost recognition for future purchases
                  <span className="block text-xs text-slate-500">
                    {products.join(", ")} → {policyShortLabel(toPolicy)}. Other purchases and the company default are not changed.
                  </span>
                </span>
              </label>
            )}

            <Card className="gap-0 py-0 border-teal-200 bg-teal-50/40">
              <CardContent className="p-3 space-y-2">
                <div className="text-sm font-semibold text-slate-800">Financial impact</div>
                <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                  <Fig label={toDeferred ? "Expense reduced by" : "Expense increased by"} value={fmt(total)} strong />
                  <Fig label={toDeferred ? "Deferred inventory cost +" : "Deferred inventory cost −"} value={fmt(total)} />
                  <Fig label="P&L line" value="Inventory purchases" />
                  <Fig label="Cash Flow" value={fmt(0)} />
                  <Fig label="Supplier balance" value={fmt(0)} />
                  <Fig label="Stock quantity" value="No change" />
                </div>
                <p className="text-[11px] text-slate-600">
                  {toDeferred
                    ? "A non-cash adjustment row reduces the original purchase expense. When the stock is later sold or used, its cost reaches the P&L then — once."
                    : "A non-cash adjustment row expenses the remaining stock now. When it is later sold or used, nothing is expensed again."}
                </p>
                {partnersAffected && (
                  <div className="flex gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    An approved partner profit run already covers {pv.partnershipCoveredTo}. This adjustment changes profit on {date}; the
                    run is not rewritten — use the partnership correction if partners need re-sharing.
                  </div>
                )}
              </CardContent>
            </Card>

            <div className="flex items-center justify-end gap-2">
              {!access.create && <span className="mr-auto text-xs text-amber-700">You can see this but not post adjustments.</span>}
              <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              <Button disabled={!canPost || loading} onClick={() => setConfirm(true)}>Review and post</Button>
            </div>
          </div>
        )}

        <AlertDialog open={confirm} onOpenChange={setConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Post this cost recognition adjustment?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2 text-sm">
                  <p>
                    You are changing the cost recognition of {chosen.length} line{chosen.length === 1 ? "" : "s"} on {pv?.purchaseRef}.
                    This will {toDeferred ? "reduce" : "increase"} recognised expenses by <b>{fmt(total)}</b> and {toDeferred ? "increase" : "reduce"} deferred
                    inventory cost by <b>{fmt(total)}</b>, effective {date}.
                  </p>
                  <p>Your original purchase, stock quantities, supplier balance and cash stay unchanged.</p>
                  <p>This creates a permanent, auditable adjustment record{updateDefault ? " and changes the product default for future purchases" : ""}.</p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Back</AlertDialogCancel>
              <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void post() }}>
                {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Post adjustment ({toDeferred ? "−" : "+"}{fmt(Math.abs(expenseImpact))})
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}

function Fig({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`truncate ${strong ? "text-base font-semibold text-slate-900" : "text-slate-800"}`}>{value}</div>
    </div>
  )
}

// ---------------------------------------------------------- detail dialog ---

export function RecognitionAdjustmentDialog({
  adjustmentId, open, onOpenChange, onChanged,
}: {
  adjustmentId: number | null
  open: boolean
  onOpenChange: (v: boolean) => void
  onChanged?: () => void
}) {
  const fmt = useFmt()
  const { toast } = useToast()
  const access = useCostRecognitionAccess()
  const [a, setA] = useState<RecognitionAdjustment | null>(null)
  const [reversing, setReversing] = useState(false)

  useEffect(() => {
    if (!open || adjustmentId == null) return
    setA(null)
    getRecognitionAdjustment(adjustmentId).then(setA)
      .catch((e) => toast({ title: "Could not load the adjustment", description: e?.message, variant: "destructive" }))
  }, [open, adjustmentId, toast])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><History className="h-5 w-5 text-teal-600" /> {a?.reference ?? "Adjustment"}</DialogTitle>
          <DialogDescription>Cost recognition adjustment (non-cash).</DialogDescription>
        </DialogHeader>
        {!a ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Fig label="Status" value={<AdjStatus a={a} />} />
              <Fig label="Effective date" value={a.effectiveDate} />
              <Fig label="Change" value={`${policyShortLabel(a.fromPolicy)} → ${policyShortLabel(a.toPolicy)}`} />
              <Fig label="Expense impact" value={fmt(a.amount)} strong />
              <Fig label="Deferred cost impact" value={fmt(a.deferredChange)} />
              <Fig label="Approach" value="Remaining inventory only" />
              <Fig label="Cash / supplier / stock" value="No change" />
              <Fig label="Posted by" value={`${a.createdBy ?? "—"} · ${String(a.createdAt).slice(0, 16).replace("T", " ")}`} />
              {a.reversalDate && <Fig label="Reversed" value={`${a.reversalDate} by ${a.reversedBy ?? "—"}`} />}
            </div>
            <div className="text-slate-700"><span className="text-slate-500">Reason:</span> {a.reason}</div>
            {a.reversalReason && <div className="text-slate-700"><span className="text-slate-500">Reversal reason:</span> {a.reversalReason}</div>}
            <div className="rounded border">
              <div className="border-b bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600">Linked records</div>
              <ul className="divide-y text-xs">
                <li className="flex justify-between px-3 py-1.5"><span>Purchase {a.purchaseRef}{a.supplierName ? ` · ${a.supplierName}` : ""}</span>
                  <Link className="text-teal-700 underline" href={`/generic-purchases/${a.purchaseId}`}>Open</Link></li>
                {a.originalExpenseId && <li className="flex justify-between px-3 py-1.5"><span>Original expense #{a.originalExpenseId}{a.originalExpenseAmount != null ? ` · ${fmt(a.originalExpenseAmount)}` : ""}{a.originalExpenseDate ? ` · ${a.originalExpenseDate}` : ""}</span>
                  <Link className="text-teal-700 underline" href={`/generic-expenses?expenseId=${a.originalExpenseId}`}>Open</Link></li>}
                {a.expenseId && <li className="flex justify-between px-3 py-1.5"><span>Adjustment expense #{a.expenseId} · {fmt(a.amount)}</span>
                  <Link className="text-teal-700 underline" href={`/generic-expenses?expenseId=${a.expenseId}`}>Open</Link></li>}
                {a.reversalExpenseId && <li className="flex justify-between px-3 py-1.5"><span>Reversal expense #{a.reversalExpenseId} · {fmt(-a.amount)}</span>
                  <Link className="text-teal-700 underline" href={`/generic-expenses?expenseId=${a.reversalExpenseId}`}>Open</Link></li>}
              </ul>
            </div>
            <div className="rounded border overflow-x-auto">
              <Table className="text-xs">
                <TableHeader><TableRow>
                  <TableHead>Product (cost layer)</TableHead><TableHead className="text-right">On hand</TableHead>
                  <TableHead className="text-right">Deferred before</TableHead><TableHead className="text-right">Deferred after</TableHead>
                  <TableHead className="text-right">Expense impact</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {(a.lines ?? []).map((l) => (
                    <TableRow key={l.layerId}>
                      <TableCell>{l.productName} <span className="text-slate-400">#{l.layerId}</span></TableCell>
                      <TableCell className="text-right tabular-nums">{qty(l.remainingQuantity)} of {qty(l.originalQuantity)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.deferredBefore)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.deferredAfter)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {a.status === "Posted" && access.reverse && (
              <div className="flex justify-end">
                <Button variant="outline" className="text-rose-700" onClick={() => setReversing(true)}><Undo2 className="mr-1 h-4 w-4" />Reverse adjustment</Button>
              </div>
            )}
          </div>
        )}
        <PromptDialog
          open={reversing} onOpenChange={setReversing}
          title={`Reverse ${a?.reference ?? "adjustment"}?`}
          description="Puts the stock back to its earlier treatment with a linked non-cash reversal row dated today. Only possible while the stock it moved has not been sold, used or adjusted since — otherwise make a new adjustment in the other direction."
          options={COST_RECOGNITION_REVERSAL_REASONS} confirmLabel="Reverse" confirmVariant="destructive"
          onSubmit={async (reason) => {
            if (!a) return
            try {
              const r = await reverseRecognitionAdjustment(a.adjustmentId, reason)
              setA(r); onChanged?.()
              toast({ title: `${r.reference} reversed`, description: "No cash, supplier or stock change." })
            } catch (e: any) {
              toast({ title: "Not reversed", description: e?.message ?? String(e), variant: "destructive" })
            }
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function AdjStatus({ a }: { a: RecognitionAdjustment }) {
  return a.status === "Reversed"
    ? <Badge variant="outline" className="border-slate-300 text-slate-600">Reversed</Badge>
    : <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800"><CheckCircle2 className="mr-1 h-3 w-3" />Posted</Badge>
}

// ----------------------------------------------------------------- history ---

export function RecognitionAdjustmentHistory({ purchaseId, reloadKey }: { purchaseId?: number; reloadKey?: unknown }) {
  const fmt = useFmt()
  const { toast } = useToast()
  const [rows, setRows] = useState<RecognitionAdjustment[] | null>(null)
  const [status, setStatus] = useState("All")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [search, setSearch] = useState("")
  const [openId, setOpenId] = useState<number | null>(null)
  const load = () =>
    listRecognitionAdjustments({ purchaseId, status, from: from || undefined, to: to || undefined }).then(setRows)
      .catch((e) => { setRows([]); toast({ title: "Could not load adjustments", description: e?.message, variant: "destructive" }) })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [purchaseId, status, from, to, reloadKey])

  const shown = (rows ?? []).filter((r) => !search.trim() ||
    `${r.reference} ${r.purchaseRef} ${r.supplierName ?? ""} ${r.products ?? ""} ${r.reason}`.toLowerCase().includes(search.trim().toLowerCase()))

  function exportCsv() {
    const head = ["Reference", "Effective date", "Purchase", "Supplier", "Products", "From", "To", "Expense impact", "Deferred impact", "Status", "Reason", "Posted by", "Reversed on", "Currency"]
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`
    const lines = [head.join(","), ...shown.map((r) => [r.reference, r.effectiveDate, r.purchaseRef, r.supplierName, r.products,
      policyShortLabel(r.fromPolicy), policyShortLabel(r.toPolicy), r.amount, r.deferredChange, r.status, r.reason, r.createdBy, r.reversalDate, companyCurrency().code].map(esc).join(","))]
    const blob = new Blob([lines.join("\n")], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const el = document.createElement("a"); el.href = url; el.download = "cost-recognition-adjustments.csv"; el.click(); URL.revokeObjectURL(url)
  }

  // Sums of what the server returned, posted adjustments only (a reversed one
  // has been cancelled out by its reversal row).
  const posted = shown.filter((r) => r.status !== "Reversed")
  const netExpense = Math.round(posted.reduce((s, r) => s + Number(r.amount ?? 0), 0) * 100) / 100
  const netDeferred = Math.round(posted.reduce((s, r) => s + Number(r.deferredChange ?? 0), 0) * 100) / 100
  const filtered = status !== "All" || !!from || !!to || !!search.trim()
  const signed = (v: number) => (v > 0 ? `+${fmt(v)}` : fmt(v))

  return (
    <div className="space-y-4">
      {/* summary */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <SummaryTile label="Adjustments" value={rows === null ? "—" : String(shown.length)} hint={filtered ? "matching the filters" : "in total"} />
        <SummaryTile label="Posted / reversed" value={rows === null ? "—" : `${posted.length} / ${shown.length - posted.length}`} hint="reversed ones no longer count" />
        <SummaryTile label="Net expense impact" value={rows === null ? "—" : signed(netExpense)}
          tone={netExpense < 0 ? "text-emerald-700" : netExpense > 0 ? "text-rose-700" : undefined}
          hint={netExpense < 0 ? "expense reduced (moved to deferred)" : netExpense > 0 ? "expense increased" : "no net change"} />
        <SummaryTile label="Net deferred cost change" value={rows === null ? "—" : signed(netDeferred)} hint="stock cost not yet in P&L" />
      </div>

      {/* filters */}
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-slate-50 p-3">
        <div className="space-y-1">
          <Label className="text-xs text-slate-600">Effective from</Label>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40 bg-white" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-slate-600">To</Label>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-40 bg-white" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-slate-600">Status</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-9 w-36 bg-white"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="All">All statuses</SelectItem><SelectItem value="Posted">Posted</SelectItem><SelectItem value="Reversed">Reversed</SelectItem></SelectContent>
          </Select>
        </div>
        <div className="min-w-[14rem] flex-1 space-y-1">
          <Label className="text-xs text-slate-600">Search</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Reference, purchase, product, supplier, reason…" value={search} onChange={(e) => setSearch(e.target.value)} className="h-9 bg-white pl-8" />
          </div>
        </div>
        <div className="flex gap-2">
          {filtered && (
            <Button variant="ghost" size="sm" className="h-9" onClick={() => { setFrom(""); setTo(""); setStatus("All"); setSearch("") }}>
              <X className="mr-1 h-4 w-4" />Clear
            </Button>
          )}
          <Button variant="outline" size="sm" className="h-9 bg-white" onClick={exportCsv} disabled={shown.length === 0}><Download className="mr-1 h-4 w-4" />Export CSV</Button>
        </div>
      </div>

      {/* list */}
      <div className="overflow-hidden rounded-lg border bg-white">
        <div className="max-h-[50vh] overflow-auto">
          <Table className="text-sm">
            <TableHeader className="sticky top-0 z-10 bg-slate-50">
              <TableRow>
                <TableHead className="whitespace-nowrap">Adjustment</TableHead>
                <TableHead className="whitespace-nowrap">Purchase</TableHead>
                <TableHead>Products</TableHead>
                <TableHead className="whitespace-nowrap">Change</TableHead>
                <TableHead className="whitespace-nowrap text-right">Expense impact</TableHead>
                <TableHead className="whitespace-nowrap text-right">Deferred impact</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows === null && (
                <TableRow><TableCell colSpan={8} className="py-10 text-center text-slate-500">
                  <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading adjustments…
                </TableCell></TableRow>
              )}
              {rows !== null && shown.length === 0 && (
                <TableRow><TableCell colSpan={8} className="py-12 text-center">
                  <History className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                  <div className="font-medium text-slate-700">{filtered ? "No adjustments match these filters" : "No cost recognition adjustments yet"}</div>
                  <div className="mt-1 text-xs text-slate-500">
                    {filtered ? "Clear the filters to see every adjustment." : "They appear here when an approved purchase's remaining stock is changed between Expense at purchase and Deferred."}
                  </div>
                </TableCell></TableRow>
              )}
              {shown.map((r) => {
                const reversed = r.status === "Reversed"
                return (
                  <TableRow key={r.adjustmentId} className={`cursor-pointer hover:bg-teal-50/40 ${reversed ? "text-slate-500" : ""}`}
                    onClick={() => setOpenId(r.adjustmentId)}>
                    <TableCell className="align-top">
                      <div className={`font-medium ${reversed ? "line-through decoration-slate-400" : "text-slate-900"}`}>{r.reference}</div>
                      <div className="text-xs text-slate-500 whitespace-nowrap">{r.effectiveDate}{r.createdBy ? ` · ${r.createdBy}` : ""}</div>
                      {r.batchId ? <div className="text-[11px] text-slate-400">Batch {r.batchId}</div> : null}
                    </TableCell>
                    <TableCell className="align-top">
                      <div className="whitespace-nowrap">{r.purchaseRef}</div>
                      {r.supplierName && <div className="max-w-[10rem] truncate text-xs text-slate-500" title={r.supplierName}>{r.supplierName}</div>}
                    </TableCell>
                    <TableCell className="align-top">
                      <div className="max-w-[14rem] truncate" title={r.products ?? ""}>{r.products || "—"}</div>
                      {r.reason && <div className="max-w-[14rem] truncate text-xs text-slate-500" title={r.reason}>{r.reason}</div>}
                    </TableCell>
                    <TableCell className="align-top">
                      <div className="flex items-center gap-1.5 whitespace-nowrap text-xs">
                        <PolicyChip policy={r.fromPolicy} />
                        <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                        <PolicyChip policy={r.toPolicy} />
                      </div>
                    </TableCell>
                    <TableCell className={`align-top text-right font-medium tabular-nums whitespace-nowrap ${reversed ? "" : r.amount < 0 ? "text-emerald-700" : "text-rose-700"}`}>
                      {signed(Number(r.amount ?? 0))}
                    </TableCell>
                    <TableCell className="align-top text-right tabular-nums whitespace-nowrap">{signed(Number(r.deferredChange ?? 0))}</TableCell>
                    <TableCell className="align-top">
                      <AdjStatus a={r} />
                      {reversed && r.reversalDate && <div className="mt-0.5 text-[11px] text-slate-500 whitespace-nowrap">on {r.reversalDate}</div>}
                    </TableCell>
                    <TableCell className="align-top text-right">
                      <Button size="icon" variant="ghost" className="h-8 w-8" title="View adjustment"
                        onClick={(e) => { e.stopPropagation(); setOpenId(r.adjustmentId) }}><Eye className="h-4 w-4" /></Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
        {rows !== null && shown.length > 0 && (
          <div className="flex items-center justify-between border-t bg-slate-50 px-3 py-2 text-xs text-slate-500">
            <span>Showing {shown.length} adjustment{shown.length === 1 ? "" : "s"}{rows.length !== shown.length ? ` of ${rows.length}` : ""}</span>
            <span>Click a row to see its lines, linked records and reversal.</span>
          </div>
        )}
      </div>
      <RecognitionAdjustmentDialog adjustmentId={openId} open={openId != null} onOpenChange={(v) => { if (!v) setOpenId(null) }} onChanged={() => void load()} />
    </div>
  )
}

/** The history in a dialog (purchases page / deferred costs page). */
export function RecognitionAdjustmentHistoryDialog({ open, onOpenChange, purchaseId }: { open: boolean; onOpenChange: (v: boolean) => void; purchaseId?: number }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* sm:max-w-* — the base dialog's sm:max-w-2xl wins over an unprefixed max-w-* */}
      <DialogContent className="w-[95vw] sm:max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader className="border-b pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <History className="h-5 w-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <DialogTitle>Recognition adjustment history</DialogTitle>
              <DialogDescription>
                Every change of cost recognition on an approved purchase{purchaseId != null ? " (this purchase only)" : ""}, between Expense at purchase and Deferred.
              </DialogDescription>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {["No cash moved", "No stock moved", "No supplier balance change"].map((t) => (
                  <span key={t} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600">
                    <CheckCircle2 className="h-3 w-3 text-emerald-600" />{t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </DialogHeader>
        {open && <RecognitionAdjustmentHistory purchaseId={purchaseId} />}
      </DialogContent>
    </Dialog>
  )
}

function SummaryTile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-lg border bg-white px-3 py-2.5">
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-0.5 text-lg font-semibold tabular-nums ${tone ?? "text-slate-900"}`}>{value}</div>
      {hint && <div className="text-[11px] text-slate-500">{hint}</div>}
    </div>
  )
}

function PolicyChip({ policy }: { policy: RecognitionPolicy | string }) {
  const deferred = policy === "DEFERRED"
  return (
    <span className={`rounded border px-1.5 py-0.5 ${deferred ? "border-sky-200 bg-sky-50 text-sky-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
      {policyShortLabel(policy as RecognitionPolicy)}
    </span>
  )
}

// ---------------------------------------------------------- reconciliation ---

export function DeferredReconciliationCard() {
  const fmt = useFmt()
  const today = companyToday()
  const [from, setFrom] = useState(today.slice(0, 8) + "01")
  const [to, setTo] = useState(today)
  const [r, setR] = useState<DeferredReconciliation | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!from || !to || from > to) return
    setErr(null)
    getDeferredReconciliation(from, to).then(setR).catch((e) => setErr(e?.message ?? String(e)))
  }, [from, to])
  const row = (label: string, v: number | undefined, sign = "") => (
    <div className="flex justify-between border-b border-dashed py-1 last:border-0">
      <span className="text-slate-600">{sign}{label}</span><span className="tabular-nums">{fmt(v ?? 0)}</span>
    </div>
  )
  return (
    <Card className="gap-0 py-0">
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="mr-auto">
            <div className="font-semibold text-slate-900">Deferred inventory cost — movement</div>
            <div className="text-xs text-slate-500">From stored purchase, sale, use and adjustment records.</div>
          </div>
          <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></div>
          <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></div>
        </div>
        {err && <div className="text-sm text-rose-700">{err}</div>}
        {r && (
          <div className="grid gap-4 text-sm md:grid-cols-2">
            <div>
              {row("Opening deferred cost", r.opening)}
              {row("New deferred purchases", r.newDeferredPurchases, "+ ")}
              {row("Converted to deferred", r.convertedToDeferred, "+ ")}
              {row("Converted to expense", r.convertedToExpense, "− ")}
              {row("Adjustments reversed", r.adjustmentsReversed, "± ")}
              {row("Recognised through sales and use", r.recognised, "− ")}
              {row("Returned to stock", r.returned, "+ ")}
              {row("Other (purchase reversals)", r.otherAdjustments, "± ")}
              <div className="flex justify-between pt-1 font-semibold"><span>Closing deferred cost</span><span className="tabular-nums">{fmt(r.closing)}</span></div>
            </div>
            <div className="flex items-start gap-2 rounded bg-slate-50 p-3 text-xs text-slate-600">
              <Info className="h-4 w-4 shrink-0 text-slate-400" />
              <div>
                Deferred cost is stock cost that has not reached the Profit &amp; Loss yet. It moves only when stock is bought as deferred,
                converted, sold, used, returned or reversed — moving stock between places does not change it.
                <div className="mt-2">Held on stock today: <b>{fmt(r.currentOnLayers)}</b></div>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
