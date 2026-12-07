"use client"

// Cash Movement -- poultry's: every movement of money in and out of the
// accounts, by category, with the running balance (the Cash Flow ledger, 601).
import { useFmt } from "@/lib/currency"
import { getCashFlowRows, type CashFlowRow } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockCashMovementReport() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getCashFlowRows({ from: f, to: t }))
  const rows = r.data?.rows ?? []
  const s = r.data?.summary
  const byCat = Object.values(rows.reduce<Record<string, { category: string; moneyIn: number; moneyOut: number }>>((m, x) => {
    const c = (m[x.category] ??= { category: x.category, moneyIn: 0, moneyOut: 0 }); c.moneyIn += x.moneyIn; c.moneyOut += x.moneyOut; return m
  }, {})).sort((a, b) => (b.moneyIn + b.moneyOut) - (a.moneyIn + a.moneyOut))
  return (
    <LivestockReport title="Cash Movement" description="Cash inflows and outflows, by category and account." range={r}
      tiles={s ? [
        { label: "Opening", value: fmt(s.opening) },
        { label: "Money in", value: fmt(s.moneyIn), accent: "green" },
        { label: "Money out", value: fmt(s.moneyOut), accent: "rose" },
        { label: "Closing", value: fmt(s.closing), accent: "indigo" },
      ] : []}
      sections={[
        { title: "By category", rows: byCat, rowKey: (x) => x.category, cols: [
          { label: "Category", value: (x) => x.category },
          { label: "Money in", value: (x) => x.moneyIn, kind: "money", total: true },
          { label: "Money out", value: (x) => x.moneyOut, kind: "money", total: true },
          { label: "Net", value: (x) => x.moneyIn - x.moneyOut, kind: "money", total: true },
        ] } as RSection<{ category: string; moneyIn: number; moneyOut: number }>,
        { title: "Every movement", rows, rowKey: (x) => x.txId, cols: [
          { label: "Date", value: (x) => x.date, kind: "date" },
          { label: "Account", value: (x) => x.accountName },
          { label: "Category", value: (x) => x.category },
          { label: "Description", value: (x) => x.description },
          { label: "In", value: (x) => x.moneyIn || null, kind: "money", total: true },
          { label: "Out", value: (x) => x.moneyOut || null, kind: "money", total: true },
          { label: "Balance", value: (x) => x.running, kind: "money" },
        ] } as RSection<CashFlowRow>,
      ]} />
  )
}
