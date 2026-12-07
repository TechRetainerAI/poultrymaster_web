"use client"

// Daily Business Summary -- poultry's: a full snapshot of each day: income,
// production, purchases, expenses, losses and cash (605).
import { useFmt } from "@/lib/currency"
import { getDailyReport, type DailyReportDay } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockDailyBusinessSummary() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getDailyReport(f, t))
  const t = r.data?.totals
  return (
    <LivestockReport title="Daily Business Summary" description="Each day: income, production, purchases, expenses, losses and cash." range={r}
      tiles={t ? [
        { label: "Sales", value: fmt(t.sales), accent: "green" },
        { label: "Stock bought", value: fmt(t.purchases) },
        { label: "Expenses", value: fmt(t.costs), accent: "rose" },
        { label: "Feed used", value: fmt(t.feedCost) },
        { label: "Stock lost", value: fmt(t.losses), accent: t.losses ? "rose" : undefined },
        { label: "Cash in", value: fmt(t.cashIn), accent: "green" },
        { label: "Cash out", value: fmt(t.cashOut), accent: "rose" },
        { label: "Eggs · milk (L)", value: `${t.eggs.toLocaleString()} · ${t.milk.toLocaleString()}`, accent: "indigo" },
      ] : []}
      sections={[{ title: "Day by day", rows: r.data?.byDay ?? [], rowKey: (d) => d.date, cols: [
        { label: "Date", value: (d) => d.date, kind: "date" },
        { label: "Sales", value: (d) => d.sales, kind: "money", total: true },
        { label: "Stock bought", value: (d) => d.purchases, kind: "money", total: true },
        { label: "Expenses", value: (d) => d.costs, kind: "money", total: true },
        { label: "Feed used", value: (d) => d.feedCost, kind: "money", total: true },
        { label: "Stock lost", value: (d) => d.losses, kind: "money", total: true },
        { label: "Cash in", value: (d) => d.cashIn, kind: "money", total: true },
        { label: "Cash out", value: (d) => d.cashOut, kind: "money", total: true },
        { label: "Eggs", value: (d) => d.eggs, kind: "num", total: true },
        { label: "Milk (L)", value: (d) => d.milk, kind: "num", total: true },
        { label: "Died", value: (d) => d.deaths, kind: "num", total: true },
      ] } as RSection<DailyReportDay>]} />
  )
}
