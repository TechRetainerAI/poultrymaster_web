"use client"

// Advanced Flock Costing -- the dashboard: flock investment, what is still
// carried, the period's charge, cost per crate, both profits, what needs
// review, and how complete each batch's data is (spec Parts M and P.18.1).

import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, ClipboardCheck, LayoutDashboard, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Kpi, Section, num, useMoney } from "@/components/egg-cost/bits"
import { cn } from "@/lib/utils"
import {
  downloadCsv, getBatchProfit, getCompare, getCompleteness, getFlockPeriod,
  type BatchProfit, type CompareView, type Completeness, type CompletenessStatus, type FlockPeriodRow,
} from "@/lib/api/advanced-costing"

const CELL: Record<CompletenessStatus, { label: string; tone: string }> = {
  Actual: { label: "Actual", tone: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  UserAllocated: { label: "Allocated", tone: "bg-sky-50 text-sky-800 border-sky-200" },
  Estimated: { label: "Estimated", tone: "bg-violet-50 text-violet-800 border-violet-200" },
  Missing: { label: "Missing", tone: "bg-amber-50 text-amber-900 border-amber-200" },
  NotApplicable: { label: "n/a", tone: "bg-white text-slate-400 border-slate-200" },
}

export function OverviewPanel({ startDate, endDate, onGoTo, onExportChange }: {
  startDate: string; endDate: string; onGoTo: (tab: string) => void
  /** receives the CSV export once the figures have loaded, null otherwise */
  onExportChange?: (exportCsv: (() => void) | null) => void
}) {
  const { money } = useMoney()
  const [cmp, setCmp] = useState<CompareView | null>(null)
  const [fp, setFp] = useState<FlockPeriodRow[] | null>(null)
  const [bp, setBp] = useState<BatchProfit | null>(null)
  const [cp, setCp] = useState<Completeness | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!startDate || !endDate) return
    setError(null)
    const [a, b, c, d] = await Promise.all([getCompare(startDate, endDate), getFlockPeriod(startDate, endDate), getBatchProfit(startDate, endDate), getCompleteness(startDate, endDate)])
    const fail = [a, b, c, d].find((r) => !r.success)
    if (fail) { setError(fail.message ?? "Could not load the overview."); return }
    setCmp(a.data!); setFp(b.data!); setBp(c.data!); setCp(d.data!)
  }, [startDate, endDate])
  useEffect(() => { void load() }, [load])

  const exportCsv = useCallback(() => {
    if (!cmp || !bp || !cp) return
    downloadCsv(`advanced-flock-costing-${startDate}-${endDate}.csv`, [
      ["Advanced Flock Costing", `${startDate} to ${endDate}`, `${bp.coverage.analysed} of ${bp.coverage.batches} batches analysed`],
      [],
      ["Reconciliation", "Amount"],
      ...cmp.reconciliation.map((r) => [r.label, r.amount]),
      [],
      ["Batch", "Analysed", "Saleable eggs", "Production cost", "Cost per egg", "Cost per crate", "Eggs sold (actual)", "Eggs sold (estimated)",
        "Egg revenue (actual)", "Egg revenue (estimated)", "Cost of eggs sold", "Other revenue", "Disposal result", "Other cost", "Abnormal mortality",
        "Closure write-off", "Profit", "Profit is"],
      ...bp.batches.map((b) => [b.batchCode, b.participates ? "Yes" : "No", b.saleableEggs, b.productionCost, b.costPerEgg, b.costPerCrate, b.eggsSoldActual,
        b.eggsSoldEstimated, b.eggRevenueActual, b.eggRevenueEstimated, b.costOfEggsSold, b.otherRevenue, b.disposalResult, b.otherCost,
        b.abnormalMortality, b.closureWriteOff, b.profit, b.profitStatus]),
      [],
      ["Batch", ...(cp.batches[0]?.items.map((i) => i.label) ?? [])],
      ...cp.batches.map((b) => [b.batchCode, ...b.items.map((i) => i.status)]),
      [],
      ["Management analysis only. The Standard P&L, cash and stock are unchanged."],
    ])
  }, [cmp, bp, cp, startDate, endDate])
  // the page header shows CSV once the overview has loaded
  useEffect(() => {
    onExportChange?.(cmp && bp && cp ? exportCsv : null)
    return () => onExportChange?.(null)
  }, [cmp, bp, cp, exportCsv, onExportChange])


  if (error) return <p className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><AlertTriangle className="h-4 w-4" />{error}</p>
  if (!cmp || !fp || !bp || !cp) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Building the overview…</p>

  const layers = fp.filter((f) => f.pool != null)
  const invested = layers.reduce((s, f) => s + (f.pool ?? 0), 0)
  const carried = layers.reduce((s, f) => s + (f.cvclose ?? 0), 0)
  const charge = fp.reduce((s, f) => s + f.charge, 0)
  const analysed = bp.batches.filter((b) => b.participates)
  const eggs = analysed.reduce((s, b) => s + b.saleableEggs, 0)
  const prodCost = analysed.reduce((s, b) => s + b.productionCost, 0)
  const feedMed = cmp.reconciliation.find((r) => r.key === "Eaten")?.amount ?? 0
  const attributed = cp.farm.direct + cp.farm.allocatedUser + cp.farm.allocatedEstimated

  return (
    <div className="space-y-4">
      {bp.coverage.analysed < bp.coverage.batches && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {bp.coverage.analysed} of {bp.coverage.batches} batches are analysed (not: {bp.coverage.notAnalysed.join(", ")}). Batch figures cover the analysed batches only.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Flock establishment investment" value={money(invested)} tone="sky" hint="Eligible costs of establishing the laying flocks (birds + rearing), all time." />
        <Kpi label="Still carried (flock value)" value={money(carried)} tone="amber" hint="Establishment cost not yet charged, written off or released on sale." />
        <Kpi label="Establishment charge (period)" value={money(charge)} tone="slate" />
        <Kpi label="Feed & medication eaten" value={money(-feedMed)} tone="slate" sub="Cost layers on production records" />
        <Kpi label="Saleable eggs (analysed batches)" value={num(eggs)} tone="sky" sub={`${num(eggs / bp.eggsPerCrate, 1)} crates`} />
        <Kpi label="Full cost per egg" value={money(eggs > 0 ? prodCost / eggs : null, 4)} tone="slate" />
        <Kpi label="Full cost per crate" value={money(eggs > 0 ? (prodCost / eggs) * bp.eggsPerCrate : null)} tone="emerald" emphasis sub="Not feed-only cost" />
        <Kpi label="Profit: Standard → Advanced" value={`${money(cmp.standard.profit)} → ${money(cmp.advanced.profit)}`} tone="violet" sub="See Standard vs Advanced" />
      </div>

      <Section title="Review" icon={ClipboardCheck} description="What needs a person before the figures are complete."
        actions={<Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => onGoTo("sources")}>Open the review queue</Button>}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Attributed to batches" value={money(attributed)} tone="emerald"
            sub={cp.farm.eligibleCost ? `${((attributed / cp.farm.eligibleCost) * 100).toFixed(1)}% of ${money(cp.farm.eligibleCost)} eligible` : undefined}
            hint="Recorded on a batch, allocated by a person, or by an approved rule. A share, not a measure of accuracy." />
          <Kpi label="Unallocated (farm level)" value={money(cp.farm.unallocated)} tone={cp.farm.unallocated > 0 ? "amber" : "slate"} />
          <Kpi label="Suggestions awaiting review" value={num(cp.farm.pendingSuggestions)} tone={cp.farm.pendingSuggestions > 0 ? "violet" : "slate"} />
          <Kpi label="Need review" value={num(cp.farm.needsReview + cp.farm.orphans)} tone={cp.farm.needsReview + cp.farm.orphans > 0 ? "rose" : "slate"}
            sub="Changed or removed source records" />
        </div>
      </Section>

      <Section title="Data completeness by batch" icon={LayoutDashboard}
        description="How each input is known in this period. Missing inputs are not guessed: the figures that need them say so.">
        {cp.batches.length === 0 ? <p className="text-sm text-slate-500">No batch had flocks in this period.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="py-1.5 pr-2 font-medium">Batch</th>
                  {cp.batches[0].items.map((i) => <th key={i.key} className="px-1 py-1.5 text-center font-medium">{i.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {cp.batches.map((b) => (
                  <tr key={b.batchId} className={cn("border-t border-slate-100", !b.participates && "opacity-60")}>
                    <td className="py-1.5 pr-2 font-medium">{b.batchCode}{!b.participates && <span className="block text-[10px] font-normal">not analysed</span>}</td>
                    {b.items.map((i) => (
                      <td key={i.key} className="px-1 py-1 text-center">
                        <span title={i.note ?? undefined} className={cn("inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium", CELL[i.status].tone)}>{CELL[i.status].label}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cp.batches.some((b) => b.items.some((i) => i.note)) && (
          <ul className="mt-3 space-y-0.5 text-xs text-slate-600">
            {cp.batches.flatMap((b) => b.items.filter((i) => i.note && i.status !== "Actual").map((i) => (
              <li key={`${b.batchId}-${i.key}`}><span className="font-medium">{b.batchCode} · {i.label}:</span> {i.note}</li>
            )))}
          </ul>
        )}
      </Section>
    </div>
  )
}
