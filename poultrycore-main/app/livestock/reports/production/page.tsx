"use client"

// Production -- poultry's Flock Production Summary: per group, head, deaths,
// eggs and lay rate, milk per animal, feed per animal; and day by day (465).
import { useState } from "react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getProductionReport, type ProductionReport } from "@/lib/api/livestock"
import { useLivestockSpecies } from "@/hooks/use-livestock-species"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

const ALL = "__all"
type G = ProductionReport["groups"][number]
type D = ProductionReport["daily"][number]
export default function LivestockProductionReportPage() {
  const { kept } = useLivestockSpecies()
  const [species, setSpecies] = useState(ALL)
  const r = useReportRange((f, t) => getProductionReport(f, t, species === ALL ? undefined : species), [species])
  const groups = r.data?.groups ?? []
  const eggs = groups.some((g) => g.producesEggs), milk = groups.some((g) => g.producesMilk)
  const sum = (k: "eggs" | "milk" | "deaths") => groups.reduce((s, g) => s + (Number(g[k]) || 0), 0)
  return (
    <LivestockReport title="Production" description="Eggs, milk, deaths and feed for each group." range={r}
      filters={
        <Select value={species} onValueChange={setSpecies}>
          <SelectTrigger className="w-44 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={ALL}>All animals</SelectItem>{kept.map((s) => <SelectItem key={s.speciesCode} value={s.speciesCode}>{s.name}</SelectItem>)}</SelectContent>
        </Select>}
      filterSummary={{ Animals: species === ALL ? "All" : kept.find((s) => s.speciesCode === species)?.name }}
      onClearFilters={() => setSpecies(ALL)}
      tiles={[
        { label: "Died", value: sum("deaths").toLocaleString(), accent: sum("deaths") ? "rose" : undefined },
        ...(eggs ? [{ label: "Eggs", value: sum("eggs").toLocaleString(), accent: "green" as const }] : []),
        ...(milk ? [{ label: "Milk (L)", value: sum("milk").toLocaleString(), accent: "green" as const }] : []),
        { label: "Daily records", value: groups.reduce((s, g) => s + g.records, 0).toLocaleString(), accent: "indigo" },
      ]}
      sections={[
        { title: "By group", rows: groups, rowKey: (g) => g.groupId, cols: [
          { label: "Group", value: (g) => g.name },
          { label: "Kind", value: (g) => g.speciesName },
          { label: "Start", value: (g) => g.headStart, kind: "num" },
          { label: "End", value: (g) => g.headEnd, kind: "num" },
          { label: "Died", value: (g) => g.deaths, kind: "num", total: true },
          { label: "Deaths %", value: (g) => g.mortalityPct, kind: "pct" },
          ...(eggs ? [{ label: "Eggs", value: (g: G) => g.producesEggs ? g.eggs : null, kind: "num" as const, total: true },
                      { label: "Lay rate", value: (g: G) => g.producesEggs ? g.layRatePct : null, kind: "pct" as const }] : []),
          ...(milk ? [{ label: "Milk (L)", value: (g: G) => g.producesMilk ? g.milk : null, kind: "num" as const, total: true },
                      { label: "L per animal a day", value: (g: G) => g.producesMilk ? g.milkPerAnimalDay : null, kind: "num" as const }] : []),
          { label: "Feed (kg)", value: (g) => g.feedKg, kind: "num", total: true },
          { label: "kg per animal a day", value: (g) => g.feedPerAnimalDayKg, kind: "num" },
        ] } as RSection<G>,
        { title: "Day by day", rows: r.data?.daily ?? [], rowKey: (d) => d.date, cols: [
          { label: "Date", value: (d) => d.date, kind: "date" },
          { label: "Died", value: (d) => d.deaths, kind: "num", total: true },
          ...(eggs ? [{ label: "Eggs", value: (d: D) => d.eggs, kind: "num" as const, total: true }] : []),
          ...(milk ? [{ label: "Milk (L)", value: (d: D) => d.milk, kind: "num" as const, total: true }] : []),
        ] } as RSection<D>,
      ]} />
  )
}
