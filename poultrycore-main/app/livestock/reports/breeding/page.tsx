"use client"

// Births & litters: matings, births, litter sizes and survival per kind of
// animal, and each mother's record (465).
import { getBreedingReport, type BreedingReport } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockBreedingReportPage() {
  const r = useReportRange((f, t) => getBreedingReport(f, t))
  const d = r.data
  return (
    <LivestockReport title="Births & Litters" description="Births, litter sizes and the best mothers." range={r}
      tiles={d ? [
        { label: "Births", value: d.bySpecies.reduce((t, s) => t + s.births, 0).toLocaleString(), accent: "indigo" },
        { label: "Born alive", value: d.bySpecies.reduce((t, s) => t + s.bornAlive, 0).toLocaleString(), accent: "green" },
        { label: "Born dead", value: d.bySpecies.reduce((t, s) => t + s.bornDead, 0).toLocaleString(), accent: "rose" },
      ] : []}
      sections={[
        { title: "By kind of animal", rows: d?.bySpecies ?? [], rowKey: (s) => s.speciesName, empty: "No breeding recorded in these dates.", cols: [
          { label: "Kind", value: (s) => s.speciesName },
          { label: "Matings", value: (s) => s.matings, kind: "num" },
          { label: "Births", value: (s) => s.births, kind: "num" },
          { label: "Born alive", value: (s) => s.bornAlive, kind: "num" },
          { label: "Born dead", value: (s) => s.bornDead, kind: "num" },
          { label: "Average litter", value: (s) => s.averageLitter, kind: "num" },
          { label: "Born alive %", value: (s) => s.survivalPct, kind: "pct" },
          { label: "Weaned", value: (s) => s.weaned, kind: "num" },
          { label: "Pregnancies lost", value: (s) => s.lost, kind: "num" },
        ] } as RSection<BreedingReport["bySpecies"][number]>,
        { title: "Mothers", rows: d?.byMother ?? [], rowKey: (m) => m.animalId, empty: "No births by a tagged mother in these dates.", cols: [
          { label: "Mother", value: (m) => m.tagNumber },
          { label: "Births", value: (m) => m.births, kind: "num" },
          { label: "Born alive", value: (m) => m.bornAlive, kind: "num" },
          { label: "Average litter", value: (m) => m.averageLitter, kind: "num" },
        ] } as RSection<BreedingReport["byMother"][number]>,
      ]} />
  )
}
