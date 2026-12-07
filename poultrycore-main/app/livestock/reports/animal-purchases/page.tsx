"use client"

// Animal Purchase Reconciliation -- poultry's Batch Bird Reconciliation: every
// animal bought, placed in groups or still waiting, and what became of the
// groups it went into (605).
import { useFmt } from "@/lib/currency"
import { getAnimalPurchasesReport, type AnimalPurchaseRow } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockAnimalPurchasesReport() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getAnimalPurchasesReport(f, t))
  const t = r.data?.totals
  return (
    <LivestockReport title="Animal Purchase Reconciliation" description="Every animal bought: in groups, waiting to be placed, sold or lost." range={r}
      tiles={t ? [
        { label: "Bought", value: t.bought.toLocaleString(), accent: "indigo" },
        { label: "Placed in groups", value: t.placed.toLocaleString(), accent: "green" },
        { label: "Waiting to be placed", value: t.waiting.toLocaleString(), accent: t.waiting ? "rose" : undefined },
        { label: "Cost", value: fmt(t.cost) },
      ] : []}
      sections={[{ title: "By purchase", rows: r.data?.rows ?? [], rowKey: (x) => x.batchId, empty: "No animals bought in these dates.",
        note: "Died, culled, sold and alive are for the groups each purchase went into. A group that also holds other purchases shows them all.",
        cols: [
        { label: "Batch", value: (x) => x.batchCode },
        { label: "Kind", value: (x) => [x.species, x.breed].filter(Boolean).join(" · ") },
        { label: "Bought on", value: (x) => x.intakeDate, kind: "date" },
        { label: "Supplier", value: (x) => x.supplier },
        { label: "Bought", value: (x) => x.bought, kind: "num", total: true },
        { label: "Placed", value: (x) => x.placed, kind: "num", total: true },
        { label: "Waiting", value: (x) => x.waiting, kind: "num", total: true },
        { label: "Groups", value: (x) => x.groups },
        { label: "Died", value: (x) => x.died, kind: "num" },
        { label: "Culled", value: (x) => x.culled, kind: "num" },
        { label: "Sold", value: (x) => x.sold, kind: "num" },
        { label: "Alive in groups", value: (x) => x.aliveInGroups, kind: "num" },
        { label: "Cost", value: (x) => x.totalCost, kind: "money", total: true },
      ] } as RSection<AnimalPurchaseRow>]} />
  )
}
