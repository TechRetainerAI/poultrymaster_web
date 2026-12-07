"use client"

// Daily Production -- poultry's Daily Egg Production: eggs, milk, deaths and
// feed for every group, day by day (605).
import { useState } from "react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getDailyReport, type DailyReport } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockDailyProductionReport() {
  const [gid, setGid] = useState("all")
  const r = useReportRange((f, t) => getDailyReport(f, t, gid === "all" ? undefined : Number(gid)), [gid])
  const d: DailyReport | null = r.data
  const t = d?.totals
  return (
    <LivestockReport title="Daily Production" description="Eggs, milk, deaths and feed by day and group." range={r}
      filters={
        <Select value={gid} onValueChange={setGid}>
          <SelectTrigger className="w-52 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All groups</SelectItem>{(d?.groups ?? []).map((g) => <SelectItem key={g.groupId} value={String(g.groupId)}>{g.name}</SelectItem>)}</SelectContent>
        </Select>}
      filterSummary={{ Group: gid === "all" ? "All groups" : d?.groups.find((g) => String(g.groupId) === gid)?.name }}
      onClearFilters={() => setGid("all")}
      tiles={t ? [
        { label: "Eggs", value: t.eggs.toLocaleString(), accent: "green" },
        { label: "Milk (L)", value: t.milk.toLocaleString(), accent: "green" },
        { label: "Died", value: t.deaths.toLocaleString(), accent: t.deaths ? "rose" : undefined },
        { label: "Culled", value: t.culls.toLocaleString() },
        { label: "Feed used (kg)", value: t.feedKg.toLocaleString() },
        { label: "Animals now", value: t.headNow.toLocaleString(), accent: "indigo" },
      ] : []}
      sections={[
        { title: "By day and group", rows: (d?.rows ?? []).filter((x) => x.eggs + x.milk + x.deaths + x.culls + x.feedKg + x.broken !== 0), rowKey: (x) => `${x.date}-${x.groupId}`,
          empty: "Nothing recorded in these dates.", cols: [
          { label: "Date", value: (x) => x.date, kind: "date" },
          { label: "Group", value: (x) => x.groupName },
          { label: "Animals", value: (x) => x.head, kind: "num" },
          { label: "Eggs", value: (x) => x.eggs, kind: "num", total: true },
          { label: "Broken", value: (x) => x.broken, kind: "num", total: true },
          { label: "Milk (L)", value: (x) => x.milk, kind: "num", total: true },
          { label: "Died", value: (x) => x.deaths, kind: "num", total: true },
          { label: "Culled", value: (x) => x.culls, kind: "num", total: true },
          { label: "Feed (kg)", value: (x) => x.feedKg, kind: "num", total: true },
        ] } as RSection<DailyReport["rows"][number]>,
        { title: "Farm totals by day", rows: d?.byDay ?? [], rowKey: (x) => x.date, cols: [
          { label: "Date", value: (x) => x.date, kind: "date" },
          { label: "Animals", value: (x) => x.head, kind: "num" },
          { label: "Eggs", value: (x) => x.eggs, kind: "num", total: true },
          { label: "Milk (L)", value: (x) => x.milk, kind: "num", total: true },
          { label: "Died", value: (x) => x.deaths, kind: "num", total: true },
          { label: "Feed (kg)", value: (x) => x.feedKg, kind: "num", total: true },
        ] } as RSection<DailyReport["byDay"][number]>,
      ]} />
  )
}
