"use client"

// Herd make-up: the animals on the farm now, per kind, with the tagged ones
// split by sex and age (465).
import { getHerdReport, type HerdRow } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockHerdReportPage() {
  const r = useReportNow(() => getHerdReport())
  const rows = r.data ?? []
  return (
    <LivestockReport title="Herd Make-up" description="Animals of each kind now. Sex and age come from tagged animals." now={r}
      tiles={[
        { label: "Animals", value: rows.reduce((s, x) => s + x.head, 0).toLocaleString(), accent: "indigo" },
        { label: "Tagged", value: rows.reduce((s, x) => s + x.tagged, 0).toLocaleString() },
      ]}
      sections={[{ rows, rowKey: (x) => x.speciesCode, empty: "No kinds of animal chosen yet.", cols: [
        { label: "Kind", value: (x) => x.name },
        { label: "Animals", value: (x) => x.head, kind: "num", total: true },
        { label: "Groups", value: (x) => x.groups, kind: "num" },
        { label: "Tagged", value: (x) => x.tagged, kind: "num", total: true },
        { label: "Female", value: (x) => x.females, kind: "num" },
        { label: "Male", value: (x) => x.males, kind: "num" },
        { label: "Under 6 months", value: (x) => x.ageBands.under6Months, kind: "num" },
        { label: "6–12 months", value: (x) => x.ageBands.sixTo12Months, kind: "num" },
        { label: "1–2 years", value: (x) => x.ageBands.oneTo2Years, kind: "num" },
        { label: "Over 2 years", value: (x) => x.ageBands.over2Years, kind: "num" },
        { label: "Age not known", value: (x) => x.ageBands.unknown, kind: "num" },
      ] } as RSection<HerdRow>]} />
  )
}
