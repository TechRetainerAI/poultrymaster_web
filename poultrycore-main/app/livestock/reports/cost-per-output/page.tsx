"use client"

// Cost per Output -- poultry's Cost Per Egg: each group's whole cost against
// what it produced, and what the farm-wide costs add (605).
import { useFmt } from "@/lib/currency"
import { getCostOutputReport, type CostOutputRow } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockCostPerOutputReport() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getCostOutputReport(f, t))
  const farm = r.data?.farm
  const groupCost = (r.data?.groups ?? []).reduce((t, g) => t + g.groupCost, 0)
  return (
    <LivestockReport title="Cost per Output" description="Each group's total cost per egg, per litre and per kg of growth." range={r}
      tiles={farm ? [
        { label: "Total cost (farm)", value: fmt(farm.totalCost), accent: "rose" },
        { label: "In groups", value: fmt(groupCost) },
        { label: "Farm-wide (staff, interest…)", value: fmt(farm.totalCost - groupCost) },
        { label: "Revenue", value: fmt(farm.revenue), accent: "green" },
        { label: "Farm cost per egg", value: farm.eggs ? fmt(farm.totalCost / farm.eggs) : "—", accent: "indigo" },
        { label: "Farm cost per litre", value: farm.milk ? fmt(farm.totalCost / farm.milk) : "—", accent: "indigo" },
      ] : []}
      sections={[{ title: "By group", rows: r.data?.groups ?? [], rowKey: (x) => x.groupId,
        note: "A group's cost is what is tagged to it on Profit & Loss: animals bought, feed, medicine, stock and expenses. Staff pay, interest and other farm-wide costs are in the farm figures above.",
        cols: [
        { label: "Group", value: (x) => x.groupName },
        { label: "Kind", value: (x) => x.species },
        { label: "Group cost", value: (x) => x.groupCost, kind: "money", total: true },
        { label: "Revenue", value: (x) => x.revenue, kind: "money", total: true },
        { label: "Profit", value: (x) => x.profit, kind: "money", total: true },
        { label: "Eggs", value: (x) => x.eggs, kind: "num" },
        { label: "Cost / egg", value: (x) => x.costPerEgg, kind: "money" },
        { label: "Milk (L)", value: (x) => x.milk, kind: "num" },
        { label: "Cost / L", value: (x) => x.costPerLitre, kind: "money" },
        { label: "Kg gained", value: (x) => x.kgGained, kind: "num" },
        { label: "Cost / kg gained", value: (x) => x.costPerKgGain, kind: "money" },
      ] } as RSection<CostOutputRow>]} />
  )
}
