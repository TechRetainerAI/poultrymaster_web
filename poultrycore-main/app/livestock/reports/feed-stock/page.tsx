"use client"

// Feed Stock Balance -- poultry's Feed Inventory Balance: feed on hand, its
// value, how fast it is used and how many days it will last (existing data).
import { useFmt } from "@/lib/currency"
import { getFeedSupply, listItems, type FeedSupply } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

type Row = FeedSupply & { value: number }
export default function LivestockFeedStockReport() {
  const fmt = useFmt()
  const r = useReportNow(async () => {
    const [supply, items] = await Promise.all([getFeedSupply(14), listItems("Feed")])
    const value = new Map(items.map((i) => [i.itemId, i.value]))
    return supply.filter((s) => s.category === "Feed").map((s) => ({ ...s, value: value.get(s.itemId) ?? 0 })) as Row[]
  })
  const rows = r.data ?? []
  return (
    <LivestockReport title="Feed Stock Balance" description="Feed on hand now, its value, and days remaining at the last 14 days' use." now={r}
      tiles={[
        { label: "Feed value", value: fmt(rows.reduce((t, x) => t + x.value, 0)), accent: "indigo" },
        { label: "Feeds", value: String(rows.length) },
        { label: "Under 14 days left", value: String(rows.filter((x) => x.daysLeft != null && x.daysLeft < 14).length), accent: "rose" },
        { label: "Out of stock", value: String(rows.filter((x) => x.stock <= 0).length), accent: "rose" },
      ]}
      sections={[{ rows, rowKey: (x) => x.itemId, empty: "No feed items yet.", cols: [
        { label: "Feed", value: (x) => x.name },
        { label: "Unit", value: (x) => x.unit },
        { label: "On hand", value: (x) => x.stock, kind: "num" },
        { label: "Used a day", value: (x) => x.usedPerDay, kind: "num" },
        { label: "Days left", value: (x) => x.daysLeft, kind: "num" },
        { label: "Runs out on", value: (x) => x.runsOutOn, kind: "date" },
        { label: "Value", value: (x) => x.value, kind: "money", total: true },
      ] } as RSection<Row>]} />
  )
}
