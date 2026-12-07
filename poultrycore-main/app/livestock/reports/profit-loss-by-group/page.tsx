"use client"

// Profit & Loss by Group -- poultry's P&L by Flock: income, costs and profit for
// each group. Farm-wide costs are on the company Profit & Loss.
import Link from "next/link"
import { useFmt } from "@/lib/currency"
import { getProfitByGroup, type GroupProfit } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockProfitByGroupReport() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getProfitByGroup(f, t))
  const rows = r.data ?? []
  const s = (f: (x: GroupProfit) => number) => rows.reduce((t, x) => t + f(x), 0)
  return (
    <LivestockReport title="Profit & Loss by Group" description="Revenue, costs and profit per group." range={r}
      tiles={[
        { label: "Income", value: fmt(s((x) => x.income)), accent: "green" },
        { label: "Costs", value: fmt(s((x) => x.costs)), accent: "rose" },
        { label: "Profit", value: fmt(s((x) => x.profit)), accent: s((x) => x.profit) < 0 ? "rose" : "green" },
      ]}
      sections={[{ rows, rowKey: (x) => x.groupId,
        note: <>Staff pay, interest, depreciation and other farm-wide costs are not split by group; see the <Link className="text-amber-800 underline" href="/livestock-profit-loss">company Profit &amp; Loss</Link>.</>,
        cols: [
        { label: "Group", value: (x) => x.name },
        { label: "Kind", value: (x) => x.speciesName },
        { label: "Status", value: (x) => x.status },
        { label: "Animals", value: (x) => x.head, kind: "num" },
        { label: "Income", value: (x) => x.income, kind: "money", total: true },
        { label: "Animals bought", value: (x) => x.animalsBought, kind: "money", total: true },
        { label: "Feed", value: (x) => x.feed, kind: "money", total: true },
        { label: "All costs", value: (x) => x.costs, kind: "money", total: true },
        { label: "Profit", value: (x) => x.profit, kind: "money", total: true },
      ] } as RSection<GroupProfit>]} />
  )
}
