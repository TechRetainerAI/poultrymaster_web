"use client"

// Daily Report -- poultry's: each day's output against what it cost, with the
// best and worst days (605).
import { useFmt } from "@/lib/currency"
import { getDailyReport, type DailyReportDay } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockDailyReport() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getDailyReport(f, t))
  const days = (r.data?.byDay ?? []).filter((d) => d.sales || d.costs || d.feedCost || d.eggs || d.milk || d.deaths)
  const byNet = [...days].sort((a, b) => b.net - a.net)
  const n = Math.max(days.length, 1)
  const cols = [
    { label: "Date", value: (d: DailyReportDay) => d.date, kind: "date" as const },
    { label: "Eggs", value: (d: DailyReportDay) => d.eggs, kind: "num" as const, total: true },
    { label: "Milk (L)", value: (d: DailyReportDay) => d.milk, kind: "num" as const, total: true },
    { label: "Died", value: (d: DailyReportDay) => d.deaths, kind: "num" as const, total: true },
    { label: "Sales", value: (d: DailyReportDay) => d.sales, kind: "money" as const, total: true },
    { label: "Feed used", value: (d: DailyReportDay) => d.feedCost, kind: "money" as const, total: true },
    { label: "Expenses", value: (d: DailyReportDay) => d.costs, kind: "money" as const, total: true },
    { label: "Net", value: (d: DailyReportDay) => d.net, kind: "money" as const, total: true },
  ]
  return (
    <LivestockReport title="Daily Report" description="Daily output against daily costs, with the best and worst days." range={r}
      tiles={[
        { label: "Best day", value: byNet[0] ? `${byNet[0].date} · ${fmt(byNet[0].net)}` : "—", accent: "green" },
        { label: "Worst day", value: byNet.length ? `${byNet[byNet.length - 1].date} · ${fmt(byNet[byNet.length - 1].net)}` : "—", accent: "rose" },
        { label: "Average sales a day", value: fmt(days.reduce((t, d) => t + d.sales, 0) / n) },
        { label: "Average costs a day", value: fmt(days.reduce((t, d) => t + d.costs + d.feedCost, 0) / n) },
      ]}
      sections={[
        { title: "Day by day", rows: days, rowKey: (d) => d.date, empty: "Nothing happened in these dates.", cols } as RSection<DailyReportDay>,
        { title: "Best days", rows: byNet.slice(0, 5), rowKey: (d) => d.date, cols } as RSection<DailyReportDay>,
        { title: "Worst days", rows: [...byNet].reverse().slice(0, 5), rowKey: (d) => d.date, cols } as RSection<DailyReportDay>,
      ]} />
  )
}
