"use client"

// Feed Cost per Output -- poultry's Feed Cost Per Egg: what the feed cost for
// each egg, litre of milk and kg of growth, by group (605).
import { useFmt } from "@/lib/currency"
import { getCostOutputReport, type CostOutputRow } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockFeedCostReport() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getCostOutputReport(f, t))
  const farm = r.data?.farm
  return (
    <LivestockReport title="Feed Cost per Output" description="Feed cost per egg, per litre of milk and per kg of growth." range={r}
      tiles={farm ? [
        { label: "Feed cost", value: fmt(farm.feedCost), accent: "rose" },
        { label: "Feed used (kg)", value: farm.feedKg.toLocaleString() },
        { label: "Feed cost per egg", value: farm.feedCostPerEgg != null ? fmt(farm.feedCostPerEgg) : "—", accent: "indigo" },
        { label: "Feed cost per litre", value: farm.feedCostPerLitre != null ? fmt(farm.feedCostPerLitre) : "—", accent: "indigo" },
        { label: "Feed per kg gained", value: farm.feedPerKgGain != null ? `${farm.feedPerKgGain} kg` : "—" },
      ] : []}
      sections={[{ title: "By group", rows: r.data?.groups ?? [], rowKey: (x) => x.groupId,
        note: "Growth is worked out from the group's weigh-ins in the dates: the last average weight less the first, times the animals now.",
        cols: [
        { label: "Group", value: (x) => x.groupName },
        { label: "Kind", value: (x) => x.species },
        { label: "Animals", value: (x) => x.head, kind: "num" },
        { label: "Feed (kg)", value: (x) => x.feedKg, kind: "num", total: true },
        { label: "Feed cost", value: (x) => x.feedCost, kind: "money", total: true },
        { label: "Eggs", value: (x) => x.eggs, kind: "num", total: true },
        { label: "Feed cost / egg", value: (x) => x.feedCostPerEgg, kind: "money" },
        { label: "Milk (L)", value: (x) => x.milk, kind: "num", total: true },
        { label: "Feed cost / L", value: (x) => x.feedCostPerLitre, kind: "money" },
        { label: "Kg gained", value: (x) => x.kgGained, kind: "num" },
        { label: "Feed per kg gained", value: (x) => x.feedPerKgGain, kind: "num" },
      ] } as RSection<CostOutputRow>]} />
  )
}
