"use client"

// Deaths & culls -- poultry's Mortality: by group, with the share of the group
// lost, and the causes (465).
import { getMortalityReport, type MortalityReport } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockMortalityReportPage() {
  const r = useReportRange((f, t) => getMortalityReport(f, t))
  const d = r.data
  return (
    <LivestockReport title="Deaths & Culls" description="Deaths and mortality percentages by group, and what caused them." range={r}
      tiles={d ? [
        { label: "Died", value: d.deaths.toLocaleString(), accent: d.deaths ? "rose" : undefined },
        { label: "Culled", value: d.culls.toLocaleString() },
      ] : []}
      sections={[
        { title: "By group", rows: d?.byGroup ?? [], rowKey: (g) => g.groupId, empty: "No deaths or culls in these dates.", cols: [
          { label: "Group", value: (g) => g.name },
          { label: "Kind", value: (g) => g.speciesName },
          { label: "At start", value: (g) => g.headStart, kind: "num" },
          { label: "Died", value: (g) => g.deaths, kind: "num", total: true },
          { label: "Deaths %", value: (g) => g.mortalityPct, kind: "pct" },
          { label: "Culled", value: (g) => g.culls, kind: "num", total: true },
        ] } as RSection<MortalityReport["byGroup"][number]>,
        { title: "Causes", rows: d?.causes ?? [], rowKey: (c) => c.cause, empty: "No deaths in these dates.", cols: [
          { label: "Cause", value: (c) => c.cause },
          { label: "Died", value: (c) => c.deaths, kind: "num", total: true },
          { label: "Share", value: (c) => (d?.deaths ? Math.round((c.deaths * 100) / d.deaths) : null), kind: "pct" },
        ] } as RSection<MortalityReport["causes"][number]>,
      ]} />
  )
}
