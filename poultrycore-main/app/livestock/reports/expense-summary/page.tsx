"use client"

// Expense Summary -- poultry's: every expense by category, group and month:
// typed expenses, bills, staff pay and loan interest and fees (605).
import { useFmt } from "@/lib/currency"
import { getExpenseSummaryReport, type ExpenseSummaryReport } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockExpenseSummaryReport() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getExpenseSummaryReport(f, t))
  const d = r.data
  return (
    <LivestockReport title="Expense Summary" description="Farm expenses by category, group and month." range={r}
      tiles={d ? [
        { label: "Total expenses", value: fmt(d.total), accent: "rose" },
        { label: "Entries", value: String(d.count) },
        { label: "Biggest category", value: d.byCategory[0] ? `${d.byCategory[0].category} · ${fmt(d.byCategory[0].amount)}` : "—", accent: "indigo" },
      ] : []}
      sections={[
        { title: "By category", rows: d?.byCategory ?? [], rowKey: (x) => x.category, empty: "No expenses in these dates.", cols: [
          { label: "Category", value: (x) => x.category },
          { label: "Entries", value: (x) => x.count, kind: "num", total: true },
          { label: "Amount", value: (x) => x.amount, kind: "money", total: true },
          { label: "Share", value: (x) => (d?.total ? Math.round(x.amount / d.total * 100) : null), kind: "pct" },
        ] } as RSection<ExpenseSummaryReport["byCategory"][number]>,
        { title: "By group", rows: d?.byGroup ?? [], rowKey: (x) => x.group, cols: [
          { label: "Group", value: (x) => x.group },
          { label: "Entries", value: (x) => x.count, kind: "num", total: true },
          { label: "Amount", value: (x) => x.amount, kind: "money", total: true },
        ] } as RSection<ExpenseSummaryReport["byGroup"][number]>,
        { title: "By month", rows: d?.byMonth ?? [], rowKey: (x) => x.month, cols: [
          { label: "Month", value: (x) => x.month },
          { label: "Amount", value: (x) => x.amount, kind: "money", total: true },
        ] } as RSection<ExpenseSummaryReport["byMonth"][number]>,
        { title: "Every expense", rows: d?.rows ?? [], rowKey: (x, i) => `${x.source}-${x.sourceId}-${i}`, cols: [
          { label: "Date", value: (x) => x.date, kind: "date" },
          { label: "Category", value: (x) => x.category },
          { label: "Description", value: (x) => x.description },
          { label: "Group", value: (x) => x.group ?? "Whole farm" },
          { label: "From", value: (x) => x.source },
          { label: "Amount", value: (x) => x.amount, kind: "money", total: true },
        ] } as RSection<ExpenseSummaryReport["rows"][number]>,
      ]} />
  )
}
