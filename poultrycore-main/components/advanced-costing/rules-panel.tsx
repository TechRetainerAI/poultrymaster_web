"use client"

// Advanced Flock Costing -- allocation rules (owner / admin). A rule sets the
// method used for a kind of shared cost; with auto-apply, Automatic mode
// records the split without a review step. Rules never override a split a
// person has approved.

import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Plus, Scale, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/hooks/use-toast"
import { Section } from "@/components/egg-cost/bits"
import {
  categoryLabel, getRules, METHOD_LABELS, retireRule, saveRule,
  type AdvancedCostingBatch, type AllocationMode, type AllocationRule, type RuleCategory, type RuleMethod,
} from "@/lib/api/advanced-costing"

const CATEGORIES: RuleCategory[] = ["Utilities", "Overhead", "Labour", "Veterinary", "FeedExpense", "Packaging", "Depreciation"]
const METHODS: Record<RuleCategory, RuleMethod[]> = {
  Utilities: ["WeightedBirdDays", "BirdDays", "SaleableEggs", "FixedPercent"],
  Overhead: ["WeightedBirdDays", "BirdDays", "SaleableEggs", "FixedPercent"],
  Labour: ["StaffAssignment", "WeightedBirdDays", "BirdDays", "FixedPercent"],
  Veterinary: ["TreatedBirds", "FixedPercent"],
  FeedExpense: ["FeedKg", "FixedPercent"],
  Packaging: ["SaleableEggs", "FixedPercent"],
  Depreciation: ["WeightedBirdDays", "BirdDays", "SaleableEggs", "FixedPercent"],
}

export function RulesPanel({ batches, canManage, mode, today }: { batches: AdvancedCostingBatch[]; canManage: boolean; mode: AllocationMode; today: string }) {
  const { toast } = useToast()
  const [rules, setRules] = useState<AllocationRule[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState("")
  const [category, setCategory] = useState<RuleCategory>("Utilities")
  const [method, setMethod] = useState<RuleMethod>("WeightedBirdDays")
  const [autoApply, setAutoApply] = useState(false)
  const [from, setFrom] = useState("")
  const [split, setSplit] = useState<{ batchId: string; pct: string }[]>([{ batchId: "", pct: "" }])
  const [saving, setSaving] = useState(false)
  // state only disables the button on the next render; this stops a second click before that
  const busy = useRef(false)

  const load = useCallback(async () => {
    const r = await getRules()
    if (r.success) setRules(r.data ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  async function save() {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    const r = await saveRule({
      name, costCategory: category, method, autoApply, effectiveFrom: from || today,
      fixedSplit: method === "FixedPercent" ? split.filter((x) => x.batchId && Number(x.pct) > 0).map((x) => ({ batchId: Number(x.batchId), pct: Number(x.pct) })) : null,
    })
    setSaving(false)
    busy.current = false
    // the list is read again either way: a lost connection can hide a save that worked
    if (!r.success) { toast({ title: "Rule not saved", description: `${r.message ?? "Something went wrong."} Check the list below before trying again.`, variant: "destructive" }); void load(); return }
    toast({ title: "Rule saved", description: name.trim() })
    setAdding(false); setName(""); setSplit([{ batchId: "", pct: "" }])
    void load()
  }

  async function retire(rule: AllocationRule) {
    if (busy.current) return
    busy.current = true
    const r = await retireRule(rule.ruleId)
    busy.current = false
    if (!r.success) { toast({ title: "Not retired", description: r.message, variant: "destructive" }); void load(); return }
    toast({ title: "Rule retired", description: `${rule.name} is no longer used. It stays in the list as history.` })
    void load()
  }

  return (
    <Section title="Allocation rules" icon={Scale}
      description={`A rule chooses how a kind of shared cost is split. ${mode === "Automatic" ? "Rules marked auto-apply allocate without review." : "Auto-apply only acts when allocation is set to Automatic."} A split a person approved is never replaced.`}
      actions={canManage && !adding ? <Button size="sm" variant="outline" onClick={() => { setAdding(true); setFrom(today) }}><Plus className="mr-1 h-4 w-4" />New rule</Button> : undefined}>
      {adding && (
        <div className="mb-4 space-y-3 rounded-md border border-slate-200 p-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1"><Label className="text-xs">Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Power by bird-days" /></div>
            <div className="space-y-1">
              <Label className="text-xs">Cost</Label>
              <Select value={category} onValueChange={(v) => { setCategory(v as RuleCategory); setMethod(METHODS[v as RuleCategory][0]) }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{categoryLabel(c)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Split by</Label>
              <Select value={method} onValueChange={(v) => setMethod(v as RuleMethod)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{METHODS[category].map((m) => <SelectItem key={m} value={m}>{METHOD_LABELS[m]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          </div>
          {method === "FixedPercent" && (
            <div className="space-y-2">
              {split.map((x, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Select value={x.batchId} onValueChange={(v) => setSplit(split.map((y, j) => j === i ? { ...y, batchId: v } : y))}>
                    <SelectTrigger className="h-9 w-48"><SelectValue placeholder="Batch" /></SelectTrigger>
                    <SelectContent>{batches.map((b) => <SelectItem key={b.batchId} value={String(b.batchId)}>{b.batchCode}</SelectItem>)}</SelectContent>
                  </Select>
                  <Input className="h-9 w-24" type="number" placeholder="%" value={x.pct} onChange={(e) => setSplit(split.map((y, j) => j === i ? { ...y, pct: e.target.value } : y))} />
                  <Button variant="ghost" size="icon" className="h-8 w-8" disabled={split.length === 1} onClick={() => setSplit(split.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={() => setSplit([...split, { batchId: "", pct: "" }])}><Plus className="mr-1 h-4 w-4" />Add batch</Button>
              <p className="text-xs text-slate-500">Up to 100%. Anything below 100% stays at farm level.</p>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm"><Switch checked={autoApply} onCheckedChange={setAutoApply} />Auto-apply in Automatic mode</label>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
            <Button disabled={saving || !name.trim()} onClick={() => void save()}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save rule</Button>
          </div>
        </div>
      )}
      {rules == null ? <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
        : rules.length === 0 ? <p className="text-sm text-slate-500">No rules. Suggestions use the default method for each kind of cost.</p> : (
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th className="py-1.5 pr-3 font-medium">Rule</th><th className="py-1.5 pr-3 font-medium">Cost</th><th className="py-1.5 pr-3 font-medium">Split by</th><th className="py-1.5 pr-3 font-medium">In force</th><th className="py-1.5" /></tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.ruleId} className={`border-t border-slate-100 ${r.status === "Retired" ? "text-slate-400" : ""}`}>
                  <td className="py-1.5 pr-3">{r.name} <span className="whitespace-nowrap text-xs text-slate-500">(version {r.version})</span>{r.autoApply && <Badge variant="outline" className="ml-2 text-[10px]">auto-apply</Badge>}</td>
                  <td className="py-1.5 pr-3">{categoryLabel(r.costCategory)}</td>
                  <td className="py-1.5 pr-3">{METHOD_LABELS[r.method]}{r.fixedSplit ? `: ${r.fixedSplit.map((x) => `${x.batchCode ?? x.batchId} ${x.pct}%`).join(", ")}` : ""}</td>
                  <td className="py-1.5 pr-3 text-xs">{r.status === "Retired" ? `Retired ${r.retiredAt?.slice(0, 10) ?? ""}` : `${r.effectiveFrom.slice(0, 10)}${r.effectiveTo ? ` to ${r.effectiveTo.slice(0, 10)}` : " onwards"}`}</td>
                  <td className="py-1.5 text-right">{canManage && r.status === "Active" && <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => void retire(r)}>Retire</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </Section>
  )
}
