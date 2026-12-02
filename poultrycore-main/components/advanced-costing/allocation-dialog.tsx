"use client"

// Advanced Flock Costing -- review one cost: see where it stands, the system's
// suggestion and how it was worked out, split it by hand, exclude it, keep it
// at farm level, or reopen an approved split. Nothing here changes the cost
// itself, the P&L or cash: only the analysis's own allocation record.

import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, Calculator, CheckCircle2, Loader2, Plus, Trash2, Undo2, XCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { num, useMoney } from "@/components/egg-cost/bits"
import { StatusBadge } from "@/components/advanced-costing/sources-panel"
import {
  categoryLabel, decide, getDecision, getSuggestion, METHOD_LABELS, reopenDecision, reviewDecision, suggestDecision,
  type AdvancedCostingBatch, type DecisionDetail, type DecisionInput, type SourceCostRow, type Suggestion,
} from "@/lib/api/advanced-costing"

type SplitLine = { key: number; batchId: string; flockId: string; value: string }
let nextKey = 1

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export function AllocationDialog({ row, batches, canCreate, canApprove, onClose, onChanged }: {
  row: SourceCostRow | null
  batches: AdvancedCostingBatch[]
  canCreate: boolean
  canApprove: boolean
  onClose: () => void
  onChanged: () => void
}) {
  const { toast } = useToast()
  const { money } = useMoney()
  const [tab, setTab] = useState("suggested")
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null)
  const [current, setCurrent] = useState<DecisionDetail | null>(null)
  const [pending, setPending] = useState<DecisionDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [unit, setUnit] = useState<"amount" | "pct">("pct")
  const [lines, setLines] = useState<SplitLine[]>([])
  const [reason, setReason] = useState("")

  const open = row != null
  const shared = row != null && row.batchId == null

  useEffect(() => {
    if (!row) return
    let live = true
    setSuggestion(null); setCurrent(null); setPending(null); setReason("")
    setLines([{ key: nextKey++, batchId: "", flockId: "", value: "" }])
    setTab(row.pendingDecisionId ? "pending" : shared ? "suggested" : "manual")
    setLoading(true)
    void Promise.all([
      shared ? getSuggestion(row.sourceType, row.sourceId, row.sourceLineId) : Promise.resolve(null),
      row.decisionId ? getDecision(row.decisionId) : Promise.resolve(null),
      row.pendingDecisionId ? getDecision(row.pendingDecisionId) : Promise.resolve(null),
    ]).then(([s, c, p]) => {
      if (!live) return
      setLoading(false)
      if (s && s.success) setSuggestion(s.data ?? null)
      if (c && c.success) {
        setCurrent(c.data ?? null)
        // start the hand split from what is in force
        if (c.data?.decision === "Allocate" && c.data.lines.length) {
          setUnit("amount")
          setLines(c.data.lines.map((l) => ({ key: nextKey++, batchId: String(l.batchid), flockId: l.flockid ? String(l.flockid) : "", value: String(l.amount) })))
        }
      }
      if (p && p.success) setPending(p.data ?? null)
    })
    return () => { live = false }
  }, [row, shared])

  const amount = row?.amount ?? 0
  const computed = useMemo(() => lines.map((l) => {
    const v = Number(l.value)
    const amt = !Number.isFinite(v) || v === 0 ? 0 : unit === "pct" ? round2((amount * v) / 100) : round2(v)
    return { ...l, amount: amt }
  }), [lines, unit, amount])
  const splitTotal = round2(computed.reduce((s, l) => s + l.amount, 0))
  const remainder = round2(amount - splitTotal)
  const splitError = computed.some((l) => l.amount !== 0 && !l.batchId) ? "Choose a batch on every line."
    : Math.abs(splitTotal) > Math.abs(amount) + 0.005 ? "The split adds up to more than the cost."
      : computed.some((l) => l.amount !== 0 && Math.sign(l.amount) !== Math.sign(amount)) ? "Amounts must have the same sign as the cost."
        : new Set(computed.filter((l) => l.batchId).map((l) => `${l.batchId}-${l.flockId}`)).size !== computed.filter((l) => l.batchId).length ? "Each batch / flock only once."
          : splitTotal === 0 ? "Enter at least one amount." : null

  async function submit(d: Omit<DecisionInput, "sourceType" | "sourceId" | "sourceLineId">, approveNow: boolean, okText: string) {
    if (!row) return
    setBusy(true)
    const input: DecisionInput = { sourceType: row.sourceType, sourceId: row.sourceId, sourceLineId: row.sourceLineId, ...d }
    const r = approveNow ? await decide(input) : await suggestDecision(input)
    setBusy(false)
    if (!r.success) { toast({ title: "Not saved", description: r.message, variant: "destructive" }); return }
    toast({ title: okText, description: "Only the analysis changed. The expense, the P&L and cash are as they were." })
    onChanged(); onClose()
  }

  async function review(approve: boolean) {
    if (!pending) return
    setBusy(true)
    const r = await reviewDecision(pending.decisionid, approve, reason || undefined)
    setBusy(false)
    if (!r.success) { toast({ title: approve ? "Not approved" : "Not rejected", description: r.message, variant: "destructive" }); return }
    toast({ title: approve ? "Allocation approved" : "Suggestion rejected" })
    onChanged(); onClose()
  }

  async function reopen() {
    if (!current) return
    if (!reason.trim()) { toast({ title: "Give a reason for reopening", variant: "destructive" }); return }
    setBusy(true)
    const r = await reopenDecision(current.decisionid, reason.trim())
    setBusy(false)
    if (!r.success) { toast({ title: "Not reopened", description: r.message, variant: "destructive" }); return }
    toast({ title: "Allocation reopened", description: "The cost is unallocated again." })
    onChanged(); onClose()
  }

  const batchCode = (id: number) => batches.find((b) => b.batchId === id)?.batchCode ?? `#${id}`
  const flocksOf = (batchId: string) => batches.find((b) => String(b.batchId) === batchId)?.flocks ?? []
  const writeAllowed = canApprove || canCreate
  const approveLabel = canApprove ? "Save and approve" : "Save as suggestion"

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Allocate cost</DialogTitle>
          <DialogDescription>
            Which batches this cost belongs to in the advanced analysis. The cost itself, the Standard P&amp;L and cash never change.
          </DialogDescription>
        </DialogHeader>

        {row && (
          <div className="space-y-4">
            <div className="grid gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-4">
              <div className="sm:col-span-2"><p className="text-xs text-slate-500">Cost</p><p className="font-medium text-slate-900">{row.description}</p></div>
              <div><p className="text-xs text-slate-500">Date · category</p><p>{row.date.slice(0, 10)} · {categoryLabel(row.category)}</p></div>
              <div className="text-right"><p className="text-xs text-slate-500">Amount</p><p className="text-lg font-semibold tabular-nums">{money(row.amount)}</p></div>
              <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
                <StatusBadge status={row.status} />
                {row.batchCode && <span className="text-xs text-slate-600">Recorded against {row.batchCode}{row.flockName ? ` · ${row.flockName}` : ""}</span>}
                {row.reviewReason && <span className="text-xs text-rose-700">{row.reviewReason}</span>}
              </div>
            </div>

            {current && (
              <div className="rounded-md border border-sky-200 bg-sky-50/50 p-3 text-sm">
                <p className="mb-1 font-medium text-sky-900">
                  In force: {current.decision === "Allocate" ? "allocated" : current.decision === "Exclude" ? "excluded" : "kept at farm level"} ·{" "}
                  {METHOD_LABELS[current.method] ?? current.method} · {current.attribution === "SystemEstimated" ? "system-estimated" : "set by a person"}
                </p>
                <p className="text-xs text-slate-600">Approved by {current.approvedby ?? "—"} on {current.approvedat?.slice(0, 10) ?? "—"}{current.reason ? ` · ${current.reason}` : ""}</p>
                {current.lines.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {current.lines.map((l) => <li key={l.allocationlineid} className="flex justify-between gap-3"><span>{l.batchCode ?? batchCode(l.batchid)}{l.flockName ? ` · ${l.flockName}` : ""}</span><span className="tabular-nums">{money(l.amount)}</span></li>)}
                  </ul>
                )}
              </div>
            )}

            {loading ? <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p> : (
              <Tabs value={tab} onValueChange={setTab}>
                <TabsList className="flex-wrap">
                  {pending && <TabsTrigger value="pending">Pending suggestion</TabsTrigger>}
                  {shared && <TabsTrigger value="suggested">System suggestion</TabsTrigger>}
                  <TabsTrigger value="manual">Split by hand</TabsTrigger>
                  <TabsTrigger value="other">Exclude / keep</TabsTrigger>
                  {current && <TabsTrigger value="history">History</TabsTrigger>}
                </TabsList>

                {pending && (
                  <TabsContent value="pending" className="space-y-3 pt-3">
                    <p className="text-sm text-slate-700">
                      {METHOD_LABELS[pending.method] ?? pending.method} · suggested by {pending.createdby ?? "the system"} on {pending.createdat.slice(0, 10)}
                    </p>
                    <BasisTable basis={pending.basis as Suggestion | null} lines={pending.lines.map((l) => ({ batchId: l.batchid, amount: l.amount }))} money={money} batchCode={batchCode} amount={amount} />
                    {canApprove ? (
                      <div className="space-y-2">
                        <Textarea rows={2} placeholder="Note (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button variant="outline" disabled={busy} onClick={() => void review(false)}><XCircle className="mr-1 h-4 w-4" />Reject</Button>
                          <Button disabled={busy} onClick={() => void review(true)}><CheckCircle2 className="mr-1 h-4 w-4" />Approve</Button>
                        </div>
                      </div>
                    ) : <p className="text-xs text-slate-500">You can see this suggestion but not approve it.</p>}
                  </TabsContent>
                )}

                {shared && (
                  <TabsContent value="suggested" className="space-y-3 pt-3">
                    {!suggestion ? <p className="text-sm text-slate-500">No suggestion available.</p> : suggestion.noBasisReason ? (
                      <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{suggestion.noBasisReason}
                      </p>
                    ) : (
                      <>
                        <p className="flex items-start gap-2 text-sm text-slate-700">
                          <Calculator className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
                          Split by <strong className="mx-1">{suggestion.basisLabel}</strong> for {suggestion.window?.from} to {suggestion.window?.to}
                          {suggestion.ruleId ? " (company rule)" : ""}.
                        </p>
                        <BasisTable basis={suggestion} lines={suggestion.lines ?? []} money={money} batchCode={batchCode} amount={amount} />
                        {(suggestion.warnings ?? []).map((w) => <p key={w} className="text-xs text-amber-800">• {w}</p>)}
                        {writeAllowed && (
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button variant="outline" disabled={busy} onClick={() => {
                              setUnit("amount")
                              setLines((suggestion.lines ?? []).map((l) => ({ key: nextKey++, batchId: String(l.batchId), flockId: "", value: String(l.amount) })))
                              setTab("manual")
                            }}>Adjust by hand</Button>
                            <Button disabled={busy || !(suggestion.lines ?? []).length} onClick={() => void submit({
                              decision: "Allocate", method: suggestion.method, attribution: suggestion.attribution ?? "SystemEstimated",
                              lines: suggestion.lines, basis: { ...suggestion, lines: undefined },
                            }, canApprove, canApprove ? "Allocation approved" : "Suggestion saved for review")}>
                              <CheckCircle2 className="mr-1 h-4 w-4" />{canApprove ? "Use this split" : "Save as suggestion"}
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </TabsContent>
                )}

                <TabsContent value="manual" className="space-y-3 pt-3">
                  {!shared && <p className="text-xs text-slate-500">This cost is already recorded against a batch. A hand split here overrides that record in the analysis only.</p>}
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs">Split by</Label>
                    <Select value={unit} onValueChange={(v) => setUnit(v as typeof unit)}>
                      <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="pct">Percentage</SelectItem><SelectItem value="amount">Amount</SelectItem></SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    {computed.map((l, i) => (
                      <div key={l.key} className="grid grid-cols-12 items-center gap-2">
                        <Select value={l.batchId} onValueChange={(v) => setLines(lines.map((x, j) => j === i ? { ...x, batchId: v, flockId: "" } : x))}>
                          <SelectTrigger className="col-span-4 h-9 text-xs"><SelectValue placeholder="Batch" /></SelectTrigger>
                          <SelectContent>{batches.map((b) => <SelectItem key={b.batchId} value={String(b.batchId)}>{b.batchCode}{b.participates ? "" : " (not analysed)"}</SelectItem>)}</SelectContent>
                        </Select>
                        <Select value={l.flockId || "all"} onValueChange={(v) => setLines(lines.map((x, j) => j === i ? { ...x, flockId: v === "all" ? "" : v } : x))} disabled={!l.batchId}>
                          <SelectTrigger className="col-span-3 h-9 text-xs"><SelectValue placeholder="Whole batch" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">Whole batch</SelectItem>
                            {flocksOf(l.batchId).map((f) => <SelectItem key={f.flockId} value={String(f.flockId)}>{f.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <Input className="col-span-2 h-9 text-right text-xs" type="number" step="0.01" placeholder={unit === "pct" ? "%" : "Amount"}
                          value={l.value} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} />
                        <span className="col-span-2 text-right text-xs tabular-nums text-slate-600">{money(l.amount)}</span>
                        <Button variant="ghost" size="icon" className="col-span-1 h-8 w-8" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <Button variant="outline" size="sm" onClick={() => setLines([...lines, { key: nextKey++, batchId: "", flockId: "", value: "" }])}><Plus className="mr-1 h-4 w-4" />Add batch</Button>
                    <span className="tabular-nums">Allocated {money(splitTotal)} · <span className={remainder !== 0 ? "text-amber-800" : "text-emerald-700"}>stays at farm level {money(remainder)}</span></span>
                  </div>
                  {splitError && <p className="text-xs text-rose-700">{splitError}</p>}
                  {writeAllowed && (
                    <div className="flex justify-end">
                      <Button disabled={busy || !!splitError} onClick={() => void submit({
                        decision: "Allocate", method: unit === "pct" ? "Percentage" : "Amount", attribution: "UserDefined",
                        lines: computed.filter((l) => l.amount !== 0).map((l) => ({
                          batchId: Number(l.batchId), flockId: l.flockId ? Number(l.flockId) : null, amount: l.amount,
                          pct: amount ? round2((l.amount / amount) * 10000) / 100 : null,
                        })),
                      }, canApprove, canApprove ? "Allocation approved" : "Suggestion saved for review")}>
                        <CheckCircle2 className="mr-1 h-4 w-4" />{approveLabel}
                      </Button>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="other" className="space-y-3 pt-3">
                  <div className="space-y-1">
                    <Label htmlFor="afc-reason" className="text-xs">Reason</Label>
                    <Textarea id="afc-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
                      placeholder="e.g. Office refurbishment -- not part of running the flocks" />
                  </div>
                  {writeAllowed && (
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="outline" disabled={busy} onClick={() => void submit({ decision: "LeaveUnallocated", reason: reason || null }, canApprove, "Kept at farm level")}>
                        Keep at farm level
                      </Button>
                      <Button variant="outline" disabled={busy || !reason.trim()} onClick={() => void submit({ decision: "Exclude", reason }, canApprove, "Excluded from the analysis")}>
                        Exclude from analysis
                      </Button>
                    </div>
                  )}
                  <p className="text-xs text-slate-500">
                    Kept at farm level: the cost stays visible as unallocated farm cost. Excluded: it is not a production cost (a reason is required); it still shows in the reconciliation.
                  </p>
                  {current && canApprove && (
                    <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                      <p className="text-xs text-slate-600">Reopen the approved decision: the cost goes back to unallocated (the reason above is required).</p>
                      <Button variant="outline" size="sm" disabled={busy || !reason.trim()} onClick={() => void reopen()}><Undo2 className="mr-1 h-4 w-4" />Reopen</Button>
                    </div>
                  )}
                </TabsContent>

                {current && (
                  <TabsContent value="history" className="pt-3">
                    <ul className="space-y-1 text-sm">
                      {current.history.map((h) => (
                        <li key={h.decisionId} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-1">
                          <span><Badge variant="outline" className="mr-2 text-[10px]">{h.status}</Badge>{h.decision} · {METHOD_LABELS[h.method] ?? h.method}{h.reason ? ` · ${h.reason}` : ""}</span>
                          <span className="text-xs text-slate-500">{h.createdBy ?? "—"} {h.createdAt.slice(0, 10)}{h.supersededAt ? ` → closed ${h.supersededAt.slice(0, 10)} by ${h.supersededBy ?? "—"}` : ""}</span>
                        </li>
                      ))}
                    </ul>
                  </TabsContent>
                )}
              </Tabs>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function BasisTable({ basis, lines, money, batchCode, amount }: {
  basis: Suggestion | null
  lines: { batchId: number; amount: number }[]
  money: (n: number | null | undefined, dp?: number) => string
  batchCode: (id: number) => string
  amount: number
}) {
  const measures = basis?.measures ?? []
  const allocated = lines.reduce((s, l) => s + l.amount, 0)
  if (!measures.length) {
    return (
      <ul className="space-y-0.5 text-sm">
        {lines.map((l) => <li key={l.batchId} className="flex justify-between"><span>{batchCode(l.batchId)}</span><span className="tabular-nums">{money(l.amount)}</span></li>)}
        <li className="flex justify-between border-t border-slate-100 pt-1 text-xs text-slate-500"><span>Stays at farm level</span><span className="tabular-nums">{money(amount - allocated)}</span></li>
      </ul>
    )
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
          <tr><th className="py-1 pr-3 font-medium">Batch</th><th className="py-1 pr-3 text-right font-medium">{basis?.unit ?? "Measure"}</th><th className="py-1 pr-3 text-right font-medium">Share</th><th className="py-1 text-right font-medium">Amount</th></tr>
        </thead>
        <tbody>
          {measures.map((m) => (
            <tr key={m.batchId} className={`border-t border-slate-100 ${m.participates ? "" : "text-slate-400"}`}>
              <td className="py-1 pr-3">{m.batchCode ?? batchCode(m.batchId)}{m.participates === false ? " (not analysed)" : m.participates == null ? " (batch no longer exists)" : ""}</td>
              <td className="py-1 pr-3 text-right tabular-nums">{num(m.measure, 1)}{m.rearing != null && m.laying != null ? <span className="block text-[11px] text-slate-400">rearing {num(m.rearing)} · laying {num(m.laying)}</span> : null}</td>
              <td className="py-1 pr-3 text-right tabular-nums">{num(m.pct, 2)}%</td>
              <td className="py-1 text-right tabular-nums">{m.participates ? money(m.share) : <span title="Stays at farm level">{money(m.share)}*</span>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-200 text-xs text-slate-600">
            <td className="py-1 pr-3" colSpan={3}>Allocated · stays at farm level{measures.some((m) => !m.participates) ? " (* shares of batches that receive no line)" : ""}</td>
            <td className="py-1 text-right tabular-nums">{money(allocated)} · {money(amount - allocated)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
