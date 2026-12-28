"use client"

// Advanced Flock Costing -- the dashboard: flock investment, what is still
// carried, the period's charge, cost per crate, both profits, what needs
// review, and how complete each batch's data is (spec Parts M and P.18.1).

import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, ClipboardCheck, LayoutDashboard, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Kpi, Section, num, useMoney } from "@/components/egg-cost/bits"
import { CompletenessGrid } from "@/components/advanced-costing/completeness-grid"
import { BirdCostCheck } from "@/components/advanced-costing/bird-cost-check"
import {
  downloadCsv, getBatchProfit, getBirdCostCheck, getCompare, getCompleteness, getFlockPeriod,
  type BatchProfit, type CompareView, type Completeness, type FlockPeriodRow,
} from "@/lib/api/advanced-costing"


/** The headline figures: one source for the tiles and the CSV. */
function overviewFigures(cmp: CompareView, fp: FlockPeriodRow[], bp: BatchProfit, cp: Completeness) {
  const layers = fp.filter((f) => f.pool != null)
  const invested = layers.reduce((s, f) => s + (f.pool ?? 0), 0)
  const carried = layers.reduce((s, f) => s + (f.cvclose ?? 0), 0)
  const charge = fp.reduce((s, f) => s + f.charge, 0)
  const analysed = bp.batches.filter((b) => b.participates)
  const eggs = analysed.reduce((s, b) => s + b.saleableEggs, 0)
  const prodCost = analysed.reduce((s, b) => s + b.productionCost, 0)
  const feedMed = cmp.reconciliation.find((r) => r.key === "Eaten")?.amount ?? 0
  const attributed = cp.farm.direct + cp.farm.allocatedUser + cp.farm.allocatedEstimated
  return { invested, carried, charge, eggs, prodCost, feedMed, attributed }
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

  const exportCsv = useCallback(async () => {
    if (!cmp || !fp || !bp || !cp) return
    const f = overviewFigures(cmp, fp, bp, cp)
    const birds = await getBirdCostCheck(endDate)
    const check = birds.success ? birds.data : null
    downloadCsv(`advanced-flock-costing-${startDate}-${endDate}.csv`, [
      ["Advanced Flock Costing", `${startDate} to ${endDate}`, `${bp.coverage.analysed} of ${bp.coverage.batches} batches analysed`],
      [],
      ["Overview", "Amount"],
      ["Flock establishment investment", f.invested],
      ["Still carried (flock value)", f.carried],
      ["Establishment charge (period)", f.charge],
      ["Feed & medication eaten", -f.feedMed],
      ["Saleable eggs (analysed batches)", f.eggs],
      ["Full cost per egg", f.eggs > 0 ? f.prodCost / f.eggs : null],
      ["Full cost per crate", f.eggs > 0 ? (f.prodCost / f.eggs) * bp.eggsPerCrate : null],
      ["Standard profit", cmp.standard.profit],
      ["Advanced profit", cmp.advanced.profit],
      ...(check ? [
        ["Bird cost on record", check.onRecord],
        ["Bird cost in flocks", check.inFlocks],
        ["Bird cost difference", check.difference],
      ] : []),
      ["Attributed to batches", f.attributed],
      ["Unallocated (farm level)", cp.farm.unallocated],
      ["Suggestions awaiting review", cp.farm.pendingSuggestions],
      ["Need review", cp.farm.needsReview + cp.farm.orphans],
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
  }, [cmp, fp, bp, cp, startDate, endDate])
  // the page header shows CSV once the overview has loaded
  useEffect(() => {
    onExportChange?.(cmp && fp && bp && cp ? () => void exportCsv() : null)
    return () => onExportChange?.(null)
  }, [cmp, fp, bp, cp, exportCsv, onExportChange])


  if (error) return <p className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><AlertTriangle className="h-4 w-4" />{error}</p>
  if (!cmp || !fp || !bp || !cp) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Building the overview…</p>

  const { invested, carried, charge, eggs, prodCost, feedMed, attributed } = overviewFigures(cmp, fp, bp, cp)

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
      <BirdCostCheck asOf={endDate} />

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
        description="Where each batch's figures come from in this period. Missing inputs are never guessed; hover an icon for details.">
        <CompletenessGrid batches={cp.batches} />
      </Section>
    </div>
  )
}
