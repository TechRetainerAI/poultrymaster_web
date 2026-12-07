"use client"

// Farm Summary -- poultry's Poultry Farm Summary: the whole farm for the period
// on one page: profit, cash, animals and output (existing data + 605).
import { useFmt } from "@/lib/currency"
import { getAnimalStock, getCashFlowRows, getDailyReport, getPlStatement } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

interface KV { label: string; value: string }
export default function LivestockFarmSummaryReport() {
  const fmt = useFmt()
  const r = useReportRange(async (f, t) => {
    const [pl, daily, stock, cash] = await Promise.all([getPlStatement(f, t), getDailyReport(f, t), getAnimalStock(f, t), getCashFlowRows({ from: f, to: t })])
    return { pl, daily, stock, cash }
  })
  const d = r.data
  const head = (d?.stock ?? []).reduce((t, x) => t + x.closing, 0)
  const money: KV[] = d ? [
    { label: "Revenue", value: fmt(d.pl.totalRevenue) }, { label: "Direct production costs", value: fmt(d.pl.totalDirect) },
    { label: "Operating expenses", value: fmt(d.pl.totalOperating) }, { label: "Depreciation & financing", value: fmt(d.pl.totalFinancing) },
    { label: "Gross profit", value: fmt(d.pl.grossProfit) }, { label: "Net profit", value: fmt(d.pl.netProfit) },
    { label: "Cash at start", value: fmt(d.cash.summary.opening) }, { label: "Money in", value: fmt(d.cash.summary.moneyIn) },
    { label: "Money out", value: fmt(d.cash.summary.moneyOut) }, { label: "Cash at end", value: fmt(d.cash.summary.closing) },
    { label: "Customers owe", value: fmt(d.cash.summary.customerBalances) }, { label: "Owed to suppliers", value: fmt(d.cash.summary.supplierBalances) },
  ] : []
  const farm: KV[] = d ? [
    { label: "Animals now", value: head.toLocaleString() }, { label: "Eggs", value: d.daily.totals.eggs.toLocaleString() },
    { label: "Milk (L)", value: d.daily.totals.milk.toLocaleString() }, { label: "Died", value: d.daily.totals.deaths.toLocaleString() },
    { label: "Culled", value: d.daily.totals.culls.toLocaleString() }, { label: "Feed used (kg)", value: d.daily.totals.feedKg.toLocaleString() },
    { label: "Stock bought", value: fmt(d.daily.totals.purchases) }, { label: "Stock lost", value: fmt(d.daily.totals.losses) },
  ] : []
  const kv = (title: string, rows: KV[]) => ({ title, rows, rowKey: (x: KV) => x.label, cols: [
    { label: "", value: (x: KV) => x.label }, { label: "Amount", value: (x: KV) => x.value, kind: "num" as const, cell: (x: KV) => x.value },
  ] } as RSection<KV>)
  return (
    <LivestockReport title="Farm Summary" description="The whole farm for the period: profit, cash, animals and output." range={r}
      tiles={d ? [
        { label: "Revenue", value: fmt(d.pl.totalRevenue), accent: "green" },
        { label: "Expenses", value: fmt(d.pl.totalExpenses), accent: "rose" },
        { label: "Net profit", value: fmt(d.pl.netProfit), accent: d.pl.netProfit < 0 ? "rose" : "green" },
        { label: "Cash at end", value: fmt(d.cash.summary.closing), accent: "indigo" },
        { label: "Animals now", value: head.toLocaleString() },
      ] : []}
      sections={[kv("Money", money), kv("Animals and output", farm)]} />
  )
}
