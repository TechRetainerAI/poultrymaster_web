"use client"

// Per-Head Production -- poultry's Hen-Day Production: output for the animals
// actually there that day (eggs per 100 head, milk and feed per head) (605).
import { getDailyReport, type DailyReport } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockPerHeadReport() {
  const r = useReportRange((f, t) => getDailyReport(f, t))
  const rows = (r.data?.rows ?? []).filter((x) => x.head > 0 && (x.eggsPerHead != null || x.milkPerHead != null || x.feedKg > 0))
  const sum = (f: (x: DailyReport["rows"][number]) => number, only: (x: DailyReport["rows"][number]) => boolean) => rows.filter(only).reduce((t, x) => t + f(x), 0)
  const eggHead = sum((x) => x.head, (x) => x.eggsPerHead != null), eggs = sum((x) => x.eggs, (x) => x.eggsPerHead != null)
  const milkHead = sum((x) => x.head, (x) => x.milkPerHead != null), milk = sum((x) => x.milk, (x) => x.milkPerHead != null)
  const feedHead = sum((x) => x.head, () => true), feed = sum((x) => x.feedKg, () => true)
  return (
    <LivestockReport title="Per-Head Production" description="Output relative to the animals there each day." range={r}
      tiles={[
        { label: "Lay rate (eggs per 100 a day)", value: eggHead ? (eggs / eggHead * 100).toFixed(1) : "—", accent: "green" },
        { label: "Milk per animal a day (L)", value: milkHead ? (milk / milkHead).toFixed(2) : "—", accent: "green" },
        { label: "Feed per animal a day (kg)", value: feedHead ? (feed / feedHead).toFixed(3) : "—" },
        { label: "Animal-days", value: feedHead.toLocaleString(), accent: "indigo" },
      ]}
      sections={[{ title: "By day and group", rows, rowKey: (x) => `${x.date}-${x.groupId}`, empty: "No eggs, milk or feed recorded in these dates.", cols: [
        { label: "Date", value: (x) => x.date, kind: "date" },
        { label: "Group", value: (x) => x.groupName },
        { label: "Kind", value: (x) => x.species },
        { label: "Animals", value: (x) => x.head, kind: "num" },
        { label: "Eggs", value: (x) => x.eggs, kind: "num" },
        { label: "Lay rate", value: (x) => x.eggsPerHead, kind: "pct" },
        { label: "Milk (L)", value: (x) => x.milk, kind: "num" },
        { label: "L per animal", value: (x) => x.milkPerHead, kind: "num" },
        { label: "Feed kg per animal", value: (x) => x.feedPerHead, kind: "num" },
      ] } as RSection<DailyReport["rows"][number]>]} />
  )
}
