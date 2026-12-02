"use client"

// Advanced Flock Costing -- what each batch's eggs cost to produce, which eggs
// sold came from it (actual or estimated through the pooled store), and the
// batch's management profit. Production cost never depends on sales; profit
// is labelled by how much of it is known.

import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, Egg, ListChecks, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { Kpi, Section, num, useMoney } from "@/components/egg-cost/bits"
import { cn } from "@/lib/utils"
import {
  categoryLabel, getBatchProfit, getEggAttribution,
  type BatchProfit, type BatchProfitRow, type EggAttributionRow,
} from "@/lib/api/advanced-costing"

const PROFIT_STATUS: Record<BatchProfitRow["profitStatus"], { label: string; tone: string }> = {
  Actual: { label: "Actual", tone: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  Estimated: { label: "Estimated", tone: "border-violet-200 bg-violet-50 text-violet-800" },
  Partial: { label: "Partial", tone: "border-amber-200 bg-amber-50 text-amber-900" },
  NotYetAvailable: { label: "Not yet available", tone: "border-slate-200 bg-slate-50 text-slate-600" },
}
const ATTR_LABEL: Record<EggAttributionRow["attribution"], string> = {
  Actual: "Sale names the flock / batch",
  ActualNoProduction: "Named batch, but more than it is recorded to have laid",
  EstimatedFIFO: "Pooled stock, oldest eggs first (estimate)",
  Unattributed: "More sold than recorded production",
}

export function BatchProfitPanel({ startDate, endDate }: { startDate: string; endDate: string }) {
  const { money } = useMoney()
  const [data, setData] = useState<BatchProfit | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [detail, setDetail] = useState<BatchProfitRow | null>(null)
  const [attr, setAttr] = useState<EggAttributionRow[] | null>(null)
  const [attrOpen, setAttrOpen] = useState(false)

  const load = useCallback(async () => {
    if (!startDate || !endDate) return
    setLoading(true); setError(null)
    const r = await getBatchProfit(startDate, endDate)
    setLoading(false)
    if (!r.success || !r.data) { setError(r.message ?? "Could not load batch profitability."); return }
    setData(r.data)
  }, [startDate, endDate])
  useEffect(() => { void load() }, [load])

  async function openAttribution() {
    setAttrOpen(true); setAttr(null)
    const r = await getEggAttribution(startDate, endDate)
    setAttr(r.success ? (r.data ?? []) : [])
  }

  if (error) return <p className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><AlertTriangle className="h-4 w-4" />{error}</p>
  if (!data) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Working out batch costs and egg sales…</p>

  const rows = data.batches
  const t = rows.filter((r) => r.participates).reduce((a, r) => ({
    eggs: a.eggs + r.saleableEggs, cost: a.cost + r.productionCost, profit: a.profit + r.profit,
    actual: a.actual + r.eggRevenueActual, est: a.est + r.eggRevenueEstimated,
  }), { eggs: 0, cost: 0, profit: 0, actual: 0, est: 0 })
  const partial = data.coverage.analysed < data.coverage.batches

  return (
    <div className="space-y-4">
      {partial && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Covers {data.coverage.analysed} of {data.coverage.batches} batches. Not analysed: {data.coverage.notAnalysed.join(", ")}. Totals below are for the analysed batches only -- not the whole farm.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi label="Saleable eggs produced" value={num(t.eggs)} tone="sky" sub={`${num(t.eggs / data.eggsPerCrate, 1)} crates of ${data.eggsPerCrate}`} />
        <Kpi label="Full production cost" value={money(t.cost)} tone="slate" hint="Production-stage costs of laying flocks plus their establishment charge." />
        <Kpi label="Cost per crate" value={money(t.eggs > 0 ? (t.cost / t.eggs) * data.eggsPerCrate : null)} tone="emerald" emphasis sub="Full production cost (not feed-only)" />
        <Kpi label="Egg revenue attributed" value={money(t.actual + t.est)} tone="violet" sub={`${money(t.actual)} actual · ${money(t.est)} estimated`} />
        <Kpi label="Batch profit (management)" value={money(t.profit)} tone={t.profit < 0 ? "rose" : "emerald"} sub="Not the Standard P&L" />
      </div>

      <Section title="Batches" icon={Egg}
        description="Production cost is known from records alone. Realised profit depends on knowing which eggs were sold: pooled sales are estimated oldest-eggs-first."
        actions={<Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => void openAttribution()}><ListChecks className="mr-1 h-3.5 w-3.5" />Egg sale attribution</Button>}>
        {loading && <Loader2 className="mb-2 h-4 w-4 animate-spin text-slate-400" />}
        {rows.length === 0 ? <p className="text-sm text-slate-500">No batch produced or sold anything in this period.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">Batch</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Saleable eggs</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Cost / crate</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Eggs sold</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Egg revenue</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Cost of eggs sold</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Profit</th>
                  <th className="py-1.5 font-medium">Profit is</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.batchId} className={cn("cursor-pointer border-t border-slate-100 hover:bg-sky-50/50", !r.participates && "text-slate-400")} onClick={() => setDetail(r)}>
                    <td className="py-1.5 pr-3">{r.batchCode}{!r.participates && <span className="ml-1 text-xs">(not analysed)</span>}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{num(r.saleableEggs)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(r.costPerCrate)}{r.productionCostStatus === "Estimated" && <span className="ml-1 text-xs text-violet-700">est.</span>}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{num(r.eggsSoldActual + r.eggsSoldEstimated)}{r.eggsSoldEstimated > 0 && <span className="block text-[11px] text-violet-700">{num(r.eggsSoldEstimated)} estimated</span>}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(r.eggRevenueActual + r.eggRevenueEstimated)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(r.costOfEggsSold)}{r.eggsSoldCostUnknown > 0 && <span className="block text-[11px] text-amber-800">{num(r.eggsSoldCostUnknown)} eggs cost unknown</span>}</td>
                    <td className={cn("py-1.5 pr-3 text-right font-medium tabular-nums", r.profit < 0 && "text-rose-700")}>{r.profitStatus === "NotYetAvailable" ? "—" : money(r.profit)}</td>
                    <td className="py-1.5"><Badge variant="outline" className={cn("text-[11px]", PROFIT_STATUS[r.profitStatus].tone)}>{PROFIT_STATUS[r.profitStatus].label}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.unattributedEggSales.eggs > 0 && (
          <p className="mt-3 text-xs text-amber-800">
            {num(data.unattributedEggSales.eggs)} eggs ({money(data.unattributedEggSales.revenue)}) were sold beyond recorded production, so no batch can be named for them.
          </p>
        )}
        <p className="mt-2 text-xs text-slate-500">
          Egg sales in the period: {num(data.eggSalesTotal.eggs)} eggs, {money(data.eggSalesTotal.revenue)}. Every one is attributed once -- to a batch, as an estimate, or as unattributed. No sale is duplicated.
        </p>
      </Section>

      <Dialog open={detail != null} onOpenChange={(o) => { if (!o) setDetail(null) }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Batch {detail?.batchCode} · {startDate} to {endDate}</DialogTitle>
            <DialogDescription>Management profitability of the batch. Your Standard P&amp;L is unchanged.</DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="space-y-4 text-sm">
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Production cost</p>
                <ul className="space-y-0.5">
                  {Object.entries(detail.costByCategory).filter(([k]) => !k.endsWith(":other")).map(([k, v]) => (
                    <li key={k} className="flex justify-between"><span>{categoryLabel(k)}</span><span className="tabular-nums">{money(v)}</span></li>
                  ))}
                  <li className="flex justify-between"><span>Flock establishment charge</span><span className="tabular-nums">{money(detail.establishmentCharge)}</span></li>
                  <li className="flex justify-between border-t border-slate-100 pt-1 font-medium"><span>Full production cost</span><span className="tabular-nums">{money(detail.productionCost)}</span></li>
                  <li className="flex justify-between text-slate-600"><span>Saleable eggs · per egg · per crate</span><span className="tabular-nums">{num(detail.saleableEggs)} · {money(detail.costPerEgg, 4)} · {money(detail.costPerCrate)}</span></li>
                  {detail.estimatedCost > 0 && <li className="text-xs text-violet-700">{money(detail.estimatedCost)} of it comes from estimated allocations or entries.</li>}
                </ul>
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Profit</p>
                <ul className="space-y-0.5">
                  <li className="flex justify-between"><span>Egg revenue (actual)</span><span className="tabular-nums">{money(detail.eggRevenueActual)}</span></li>
                  <li className="flex justify-between"><span>Egg revenue (estimated, pooled)</span><span className="tabular-nums">{money(detail.eggRevenueEstimated)}</span></li>
                  <li className="flex justify-between"><span>Less cost of eggs sold</span><span className="tabular-nums">−{money(detail.costOfEggsSold)}</span></li>
                  <li className="flex justify-between"><span>Other sales tagged to the batch</span><span className="tabular-nums">{money(detail.otherRevenue)}</span></li>
                  <li className="flex justify-between"><span>Spent-layer disposal: {money(detail.disposalProceeds)} proceeds − {money(detail.disposalCarrying)} carried</span><span className="tabular-nums">{money(detail.disposalResult)}</span></li>
                  <li className="flex justify-between"><span>Less other batch costs (not egg cost)</span><span className="tabular-nums">−{money(detail.otherCost)}</span></li>
                  <li className="flex justify-between"><span>Less abnormal mortality</span><span className="tabular-nums">−{money(detail.abnormalMortality)}</span></li>
                  <li className="flex justify-between"><span>Less closure write-off</span><span className="tabular-nums">−{money(detail.closureWriteOff)}</span></li>
                  <li className="flex justify-between border-t border-slate-100 pt-1 font-semibold"><span>Batch profit</span><span className="tabular-nums">{money(detail.profit)}</span></li>
                </ul>
                <p className="mt-2 text-xs text-slate-500">Eggs still in stock from this batch at the period end: {num(detail.closingEggInventory)} (their cost stays in egg inventory).</p>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AttributionDialog open={attrOpen} onOpenChange={setAttrOpen} rows={attr} money={money} />
    </div>
  )
}

function AttributionDialog({ open, onOpenChange, rows, money }: {
  open: boolean; onOpenChange: (o: boolean) => void; rows: EggAttributionRow[] | null
  money: (n: number | null | undefined, dp?: number) => string
}) {
  const pg = usePagination(rows ?? [], 25)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Egg sale attribution</DialogTitle>
          <DialogDescription>
            A sale that names its flock or batch is attributed to it. Sales from the pooled store take the oldest eggs first, so eggs sold today
            may have been laid weeks ago -- this period&apos;s production mix is never used to split this period&apos;s sales.
          </DialogDescription>
        </DialogHeader>
        {!rows ? <Loader2 className="h-4 w-4 animate-spin" /> : rows.length === 0 ? <p className="text-sm text-slate-500">No egg sales in this period.</p> : (
          <>
            <table className="w-full text-xs">
              <thead className="text-left uppercase tracking-wide text-slate-500">
                <tr><th className="py-1 pr-2 font-medium">Sale</th><th className="py-1 pr-2 font-medium">Batch · laid in</th><th className="py-1 pr-2 text-right font-medium">Eggs</th><th className="py-1 pr-2 text-right font-medium">Revenue</th><th className="py-1 font-medium">How known</th></tr>
              </thead>
              <tbody>
                {pg.pageItems.map((r, i) => (
                  <tr key={`${r.salelineid}-${r.batchid}-${r.layermonth}-${i}`} className="border-t border-slate-100">
                    <td className="py-1 pr-2">#{r.saleid} · {r.saledate.slice(0, 10)}</td>
                    <td className="py-1 pr-2">{r.batchCode ?? "—"}{r.layermonth ? ` · ${r.layermonth.slice(0, 7)}` : ""}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{num(r.eggs)}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{money(r.revenue)}</td>
                    <td className={cn("py-1", r.attribution === "EstimatedFIFO" ? "text-violet-700" : r.attribution === "Actual" ? "text-emerald-700" : "text-amber-800")}>{ATTR_LABEL[r.attribution]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <DataPagination {...pg.paginationProps} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
