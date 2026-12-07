"use client"

// Produce Stock Balance -- poultry's Egg Stock Balance: eggs, milk and other
// produce on hand now, and their value (existing data).
import { useFmt } from "@/lib/currency"
import { listItems, type LivestockItem } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockProduceStockReport() {
  const fmt = useFmt()
  const r = useReportNow(() => listItems("Produce"))
  const rows = r.data ?? []
  return (
    <LivestockReport title="Produce Stock Balance" description="Eggs, milk and other produce on hand now." now={r}
      tiles={[
        { label: "Produce value", value: fmt(rows.reduce((t, x) => t + x.value, 0)), accent: "indigo" },
        { label: "Items", value: String(rows.length) },
        { label: "Out of stock", value: String(rows.filter((x) => x.stock <= 0).length), accent: "rose" },
      ]}
      sections={[{ rows, rowKey: (x) => x.itemId, empty: "No produce items yet. They are made when eggs or milk are recorded.", cols: [
        { label: "Item", value: (x) => x.name },
        { label: "For", value: (x) => x.speciesName },
        { label: "Unit", value: (x) => x.unit },
        { label: "On hand", value: (x) => x.stock, kind: "num" },
        { label: "Value", value: (x) => x.value, kind: "money", total: true },
      ] } as RSection<LivestockItem>]} />
  )
}
