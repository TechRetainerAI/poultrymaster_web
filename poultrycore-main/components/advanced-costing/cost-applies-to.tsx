"use client"

// Advanced Flock Costing -- compact "cost applies to several batches" control
// for entry forms. Renders NOTHING unless the company has switched Advanced
// Flock Costing on, so the form is unchanged for everyone else.
//
// The split is never part of the transaction: after the expense is saved,
// recordCostSplit() records it as an allocation decision in the analysis
// (approved when the user may approve, otherwise a suggestion for review).

import { useEffect, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  decide, getAdvancedCostingBatches, suggestDecision,
  type AdvancedCostingBatch,
} from "@/lib/api/advanced-costing"

export interface CostSplitLine { batchId: number; pct: number }

/** Is Advanced Flock Costing on for the active company, and its batches. */
export function useAdvancedCosting() {
  const [state, setState] = useState<{ enabled: boolean; batches: AdvancedCostingBatch[] }>({ enabled: false, batches: [] })
  useEffect(() => {
    let live = true
    void getAdvancedCostingBatches().then((r) => {
      if (live && r.success && r.data?.settings.enabled) setState({ enabled: true, batches: r.data.batches })
    })
    return () => { live = false }
  }, [])
  return state
}

export function CostAppliesTo({ batches, value, onChange }: {
  batches: AdvancedCostingBatch[]
  value: CostSplitLine[] | null
  onChange: (v: CostSplitLine[] | null) => void
}) {
  const [rows, setRows] = useState<{ batchId: string; pct: string }[]>([{ batchId: "", pct: "" }, { batchId: "", pct: "" }])
  const on = value != null

  useEffect(() => {
    if (!on) return
    onChange(rows.filter((r) => r.batchId && Number(r.pct) > 0).map((r) => ({ batchId: Number(r.batchId), pct: Number(r.pct) })))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, on])

  const total = rows.reduce((s, r) => s + (Number(r.pct) || 0), 0)

  return (
    <div className="space-y-2 rounded-md border border-dashed border-emerald-200 bg-emerald-50/40 p-3 sm:col-span-2 lg:col-span-3">
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <Switch checked={on} onCheckedChange={(v) => onChange(v ? [] : null)} />
        Shared by several batches <span className="text-xs text-slate-500">(Advanced Flock Costing only -- the expense itself is not split)</span>
      </label>
      {on && (
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <Select value={r.batchId} onValueChange={(v) => setRows(rows.map((x, j) => j === i ? { ...x, batchId: v } : x))}>
                <SelectTrigger className="h-9 w-48"><SelectValue placeholder="Batch" /></SelectTrigger>
                <SelectContent>{batches.map((b) => <SelectItem key={b.batchId} value={String(b.batchId)}>{b.batchCode}</SelectItem>)}</SelectContent>
              </Select>
              <Input className="h-9 w-24" type="number" min={0} max={100} step="0.5" placeholder="%" value={r.pct}
                onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, pct: e.target.value } : x))} />
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={rows.length <= 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { batchId: "", pct: "" }])}><Plus className="mr-1 h-4 w-4" />Add batch</Button>
            <Label className={`text-xs ${total > 100 ? "text-rose-700" : "text-slate-600"}`}>
              {total}% allocated{total < 100 ? ` · ${100 - total}% stays at farm level` : ""}{total > 100 ? " -- more than 100%" : ""}
            </Label>
          </div>
        </div>
      )}
    </div>
  )
}

/** Problems with a split before the expense is saved, or null. */
export function costSplitError(lines: CostSplitLine[] | null): string | null {
  if (lines == null) return null
  if (lines.length === 0) return "Choose the batches this cost is shared by, or switch 'Shared by several batches' off."
  if (lines.reduce((s, l) => s + l.pct, 0) > 100.0001) return "The batch shares add up to more than 100%."
  if (new Set(lines.map((l) => l.batchId)).size !== lines.length) return "Each batch only once in the split."
  return null
}

/**
 * Record the split for a saved expense. Approved when the user may approve
 * allocations, otherwise saved as a suggestion for review. Returns a message
 * when it could not be recorded (the expense itself is saved either way).
 */
export async function recordCostSplit(expenseId: number, amount: number, lines: CostSplitLine[] | { batchId: number; pct: number }[]): Promise<string | null> {
  if (!expenseId || !lines.length) return null
  let given = 0
  const total = lines.reduce((s, l) => s + l.pct, 0)
  const out = lines.map((l, i) => {
    const amt = i === lines.length - 1 && Math.abs(total - 100) < 0.0001
      ? Math.round((amount - given) * 100) / 100
      : Math.round(((amount * l.pct) / 100) * 100) / 100
    given = Math.round((given + amt) * 100) / 100
    return { batchId: l.batchId, amount: amt, pct: l.pct }
  })
  const input = {
    sourceType: "Expense" as const, sourceId: expenseId, decision: "Allocate" as const,
    method: "Percentage", attribution: "UserDefined" as const, lines: out,
  }
  const r = await decide(input)
  if (r.success) return null
  const s = await suggestDecision(input)
  return s.success ? null : (s.message ?? r.message ?? "The batch split could not be recorded.")
}
