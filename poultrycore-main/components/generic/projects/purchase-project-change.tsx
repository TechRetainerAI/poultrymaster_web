"use client"

/**
 * 613: change the project / contract of an APPROVED purchase, line by line.
 *
 * The money side is the same allocation as before (the purchase's expense and
 * its supplier payments / balance follow the lines). New: by default the stock
 * that came from the line and is still on hand moves to the new project too:
 * only that line's own stock. Stock a user moved elsewhere with Transfer stock
 * stays there, and stock already sold or used is never recreated. Other
 * purchases' stock is never touched. A line can be split by quantity between
 * projects. Preview first (the real posting, rolled back), then confirm.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { ArrowRight, History, Loader2, Plus, Split, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { NumberInput } from "@/components/ui/number-input"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { ProjectPicker, GENERAL_LABEL } from "./project-picker"
import { RecognitionBadge } from "@/components/generic/purchase-details-dialog"
import {
  getPurchaseProjects, previewPurchaseProjectChange, postPurchaseProjectChange,
  type ProjectChangeInput, type ProjectChangeLine, type PurchaseProjectLine, type PurchaseProjects, type Reassignment,
} from "@/lib/api/generic-inventory-visibility"
import { fmtInstant } from "@/lib/utils/company-datetime"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"

const qty = (n?: number | null) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 4 })

type LineEdit =
  | { mode: "keep" }
  | { mode: "one"; projectId: number | null }
  | { mode: "split"; rows: { projectId: number | null; quantity: string }[] }

function currentLabel(l: PurchaseProjectLine) {
  if (l.allocation.length === 0) return GENERAL_LABEL
  return l.allocation.map((a) => a.share >= 0.999999 ? a.scope : `${a.scope} (${a.quantity != null ? `${qty(a.quantity)}` : `${Math.round(a.share * 1000) / 10}%`})`).join(", ")
}

function toInput(l: PurchaseProjectLine, e: LineEdit): ProjectChangeLine | null {
  if (e.mode === "keep") return null
  if (e.mode === "one") return { lineId: l.lineId, splits: e.projectId == null ? [] : [{ projectId: e.projectId }] }
  const rows = e.rows.filter((r) => r.projectId != null && Number(r.quantity) > 0)
  return { lineId: l.lineId, splits: rows.map((r) => ({ projectId: r.projectId!, quantity: Number(r.quantity) })) }
}

export function PurchaseProjectChange({ purchaseId, onChanged }: { purchaseId: number; onChanged?: () => void }) {
  const gh = useFmt()
  const { toast } = useToast()
  const { can } = usePermissions() as any
  const canChange = typeof can === "function" ? can("generic.project-allocations.edit") : true
  const [data, setData] = useState<PurchaseProjects | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<number, LineEdit>>({})
  const [moveStock, setMoveStock] = useState(true)
  const [reason, setReason] = useState("")
  const [preview, setPreview] = useState<Reassignment | null>(null)
  const [busy, setBusy] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID())

  const load = useCallback(async () => {
    setError(null)
    try { setData(await getPurchaseProjects(purchaseId)) } catch (e: any) { setError(e?.message ?? String(e)) }
  }, [purchaseId])
  useEffect(() => { void load() }, [load])

  const input: ProjectChangeInput | null = useMemo(() => {
    if (!data) return null
    const lines = data.lines.map((l) => toInput(l, edits[l.lineId] ?? { mode: "keep" })).filter((x): x is ProjectChangeLine => !!x)
    return lines.length ? { lines, moveStock, reason: reason.trim(), requestKey } : null
  }, [data, edits, moveStock, reason, requestKey])

  // any edit invalidates the preview
  useEffect(() => { setPreview(null) }, [edits, moveStock])

  const setEdit = (lineId: number, e: LineEdit) => setEdits((m) => ({ ...m, [lineId]: e }))

  const runPreview = async () => {
    if (!input) return
    if (input.reason.length < 3) { toast({ title: "Give a reason", description: "It is kept in the history.", variant: "destructive" }); return }
    setBusy(true)
    try { setPreview(await previewPurchaseProjectChange(purchaseId, input)) }
    catch (e: any) { toast({ title: "Cannot change the project", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  const confirm = async () => {
    if (!input || !preview) return
    setBusy(true)
    try {
      const r = await postPurchaseProjectChange(purchaseId, { ...input, expectedFingerprint: preview.fingerprint })
      const moved = r.lines.reduce((t, l) => t + Number(l.movedQuantity || 0), 0)
      toast({
        title: "Project changed",
        description: moved > 0 ? `${qty(moved)} unit(s) of remaining stock moved with it. No cash, expense or supplier balance changed.`
                               : "Only the attribution changed. No cash, expense or supplier balance changed.",
      })
      setEdits({}); setReason(""); setPreview(null); setRequestKey(crypto.randomUUID())
      await load()
      onChanged?.()
    } catch (e: any) {
      toast({ title: e?.code === "ImpactChanged" ? "Something changed since the preview" : "Could not change the project",
              description: e?.message, variant: "destructive" })
      if (e?.code === "ImpactChanged") setPreview(null)
    } finally { setBusy(false) }
  }

  if (error) return <p className="text-sm text-rose-600">{error}</p>
  if (!data) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />

  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-2">
        {data.lines.map((l) => {
          const e = edits[l.lineId] ?? { mode: "keep" as const }
          const p = l.position
          return (
            <div key={l.lineId} className={cn("rounded-md border p-3", e.mode !== "keep" ? "border-blue-300 bg-blue-50/40" : "border-slate-200")}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800">{l.product}</div>
                  <div className="text-xs text-slate-500">{qty(l.quantity)} {l.purchaseUnit ?? l.unit} · {gh(l.amount)} · now: {currentLabel(l)}</div>
                  {l.tracksStock && p.traceable && (
                    <div className="mt-0.5 text-xs text-slate-500">
                      Stock: {qty(p.acquired)} acquired · {qty(p.used)} sold / used · <b className="text-slate-700">{qty(p.eligible)} left that can move</b>
                      {p.heldElsewhere > 0 && <> · {qty(p.heldElsewhere)} transferred elsewhere ({p.transfers.map((t) => `${t.reference} to ${t.to}`).join(", ")}), stays there</>}
                    </div>
                  )}
                  {l.tracksStock && !p.traceable && (
                    <div className="mt-0.5 text-xs text-amber-700">This line&apos;s stock cannot be told apart from the purchase&apos;s other lines of the same item: only the attribution can change here.</div>
                  )}
                </div>
                {canChange && (
                  <div className="flex gap-1">
                    {e.mode === "keep" ? (
                      <>
                        <Button variant="outline" size="sm" onClick={() => setEdit(l.lineId, { mode: "one", projectId: l.allocation.length === 1 && l.allocation[0].scopeKind === "Project" ? l.allocation[0].projectId : null })}>Change</Button>
                        <Button variant="ghost" size="sm" onClick={() => setEdit(l.lineId, { mode: "split", rows: [{ projectId: null, quantity: "" }, { projectId: null, quantity: "" }] })}><Split className="mr-1 h-4 w-4" />Split</Button>
                      </>
                    ) : <Button variant="ghost" size="sm" onClick={() => setEdit(l.lineId, { mode: "keep" })}>Keep as is</Button>}
                  </div>
                )}
              </div>

              {e.mode === "one" && (
                <div className="mt-2 space-y-1">
                  <Label className="text-xs">Belongs to</Label>
                  <ProjectPicker value={e.projectId} onChange={(v) => setEdit(l.lineId, { mode: "one", projectId: v })} />
                </div>
              )}
              {e.mode === "split" && (
                <div className="mt-2 space-y-2">
                  <div className="text-xs text-slate-500">Split by quantity ({l.purchaseUnit ?? l.unit}). Whatever is not given to a project is General.</div>
                  {e.rows.map((r, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <div className="flex-1"><ProjectPicker value={r.projectId} allowGeneral={false} placeholder="Choose a project"
                        onChange={(v) => setEdit(l.lineId, { mode: "split", rows: e.rows.map((x, k) => k === i ? { ...x, projectId: v } : x) })} /></div>
                      <NumberInput className="w-24" value={r.quantity} placeholder="Qty"
                        onChange={(ev: any) => setEdit(l.lineId, { mode: "split", rows: e.rows.map((x, k) => k === i ? { ...x, quantity: ev?.target ? ev.target.value : String(ev ?? "") } : x) })} />
                      <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setEdit(l.lineId, { mode: "split", rows: e.rows.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  ))}
                  <div className="flex items-center justify-between">
                    <Button variant="ghost" size="sm" onClick={() => setEdit(l.lineId, { mode: "split", rows: [...e.rows, { projectId: null, quantity: "" }] })}><Plus className="mr-1 h-4 w-4" />Project</Button>
                    <span className="text-xs text-slate-500">
                      General: {qty(Math.max(0, l.quantity - e.rows.reduce((t, r) => t + (Number(r.quantity) || 0), 0)))} of {qty(l.quantity)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {canChange && input && (
        <div className="space-y-3 rounded-md border border-slate-200 p-3">
          <label className="flex items-start gap-2">
            <Checkbox checked={moveStock} onCheckedChange={(v) => setMoveStock(v === true)} className="mt-0.5" />
            <span>
              <span className="font-medium">Also reassign the eligible remaining inventory to the selected project</span>
              <span className="block text-xs text-slate-500">
                {moveStock
                  ? "Only this purchase's own stock that is still on hand moves. Sold or used stock and stock transferred elsewhere stay as they are."
                  : "The purchase's attribution changes; the stock stays with whoever holds it now (for when the purchase was funded by one project but the stock belongs to another)."}
              </span>
            </span>
          </label>
          <div className="space-y-1">
            <Label className="text-xs">Why (kept in the history)</Label>
            <Input value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="e.g. recorded against the wrong contract" />
          </div>
          {!preview ? (
            <Button onClick={runPreview} disabled={busy}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Preview impact</Button>
          ) : (
            <ImpactPreview r={preview} />
          )}
          {preview && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setPreview(null)} disabled={busy}>Back</Button>
              <Button onClick={confirm} disabled={busy}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Confirm change</Button>
            </div>
          )}
        </div>
      )}

      {data.history.length > 0 && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setShowHistory((v) => !v)}><History className="mr-1 h-4 w-4" />History ({data.history.length})</Button>
          {showHistory && (
            <div className="mt-2 space-y-2">
              {data.history.map((h) => (
                <div key={h.reassignmentId ?? h.createdAt} className="rounded-md border border-slate-200 p-3">
                  <div className="text-xs text-slate-500">{fmtInstant(h.createdAt)} · {h.createdBy ?? "—"} · {h.moveStock ? "stock moved with it" : "stock kept where it was"}</div>
                  <div className="text-xs text-slate-700">{h.reason}</div>
                  {h.lines.map((l) => (
                    <div key={l.lineId} className="mt-1 text-xs">
                      <b>{l.product}</b>: {l.fromLabel} <ArrowRight className="inline h-3 w-3" /> {l.toLabel}
                      {l.movedQuantity > 0 && <> · {qty(l.movedQuantity)} {l.unit} moved ({l.moves.map((m) => m.reference).join(", ")}), {gh(l.movedValue)}</>}
                      {l.note && <span className="text-slate-500"> · {l.note}</span>}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function ImpactPreview({ r }: { r: Reassignment }) {
  const gh = useFmt()
  return (
    <div className="space-y-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Impact</div>
      {r.lines.map((l) => (
        <div key={l.lineId} className="rounded-md border border-slate-200 p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <b>{l.product}</b> <RecognitionBadge policy={l.recognitionPolicy} />
          </div>
          <div className="mt-1">{l.fromLabel} <ArrowRight className="inline h-3 w-3" /> <b>{l.toLabel}</b></div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-700">
            <li>Purchase line {gh(l.lineAmount)} is reported under the new attribution
              {l.expensedAtPurchase > 0 && <> (including {gh(l.expensedAtPurchase)} already expensed at purchase — moved, not expensed again)</>}.</li>
            <li>Supplier: {gh(l.linePaid)} paid and {gh(l.lineOwed)} owed on this line follow it. No payment is made or moved between accounts.</li>
            <li>Stock: {qty(l.position.acquired)} acquired, {qty(l.position.used)} already sold / used (stays where it happened)
              {l.position.heldElsewhere > 0 && <>, {qty(l.position.heldElsewhere)} transferred elsewhere (stays)</>}.</li>
            {l.moves.map((m) => (
              <li key={m.transferId ?? `${m.from}-${m.to}`}><b>{qty(m.quantity)} {l.unit}</b> move {m.from} <ArrowRight className="inline h-3 w-3" /> {m.to}: {gh(m.acquisitionValue)} acquisition value, {gh(m.deferredValue)} not yet expensed.</li>
            ))}
            {l.note && <li className="text-amber-700">{l.note}</li>}
          </ul>
        </div>
      ))}
      <p className="text-xs text-slate-500">
        Company totals do not change: no cash moves, no expense is added, company stock and value and the supplier balance stay the same.
        Each project&apos;s P&amp;L, payables and stock follow the new attribution. Sales, losses and other events already recorded keep their project.
      </p>
    </div>
  )
}
