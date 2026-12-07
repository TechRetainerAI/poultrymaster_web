"use client"

// Animals on Hand -- poultry's Birds on Hand: every group's count, how it got
// there in the period, and the herd by kind (605; existing data).
import { getAnimalStock, getHerdReport, type AnimalStockRow, type HerdRow } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockAnimalsOnHand() {
  const r = useReportRange(async (f, t) => ({ stock: await getAnimalStock(f, t), herd: await getHerdReport() }))
  const rows = r.data?.stock ?? []
  const s = (k: keyof AnimalStockRow) => rows.reduce((t, x) => t + (Number(x[k]) || 0), 0)
  return (
    <LivestockReport title="Animals on Hand" description="Current animal count by group, and how each count was reached." range={r}
      tiles={[
        { label: "Animals now", value: s("closing").toLocaleString(), accent: "indigo" },
        { label: "Came in", value: (s("cameIn") + s("born") + s("movedIn")).toLocaleString(), accent: "green" },
        { label: "Died / culled", value: (s("died") + s("culled")).toLocaleString(), accent: "rose" },
        { label: "Sold", value: s("sold").toLocaleString() },
      ]}
      sections={[
        { title: "By group", rows, rowKey: (x) => x.groupId, cols: [
          { label: "Group", value: (x) => x.groupName },
          { label: "Kind", value: (x) => x.speciesName },
          { label: "Status", value: (x) => x.status },
          { label: "Opening", value: (x) => x.opening, kind: "num", total: true },
          { label: "Bought in", value: (x) => x.cameIn, kind: "num", total: true },
          { label: "Born", value: (x) => x.born, kind: "num", total: true },
          { label: "Moved in", value: (x) => x.movedIn, kind: "num", total: true },
          { label: "Moved out", value: (x) => x.movedOut, kind: "num", total: true },
          { label: "Died", value: (x) => x.died, kind: "num", total: true },
          { label: "Culled", value: (x) => x.culled, kind: "num", total: true },
          { label: "Sold", value: (x) => x.sold, kind: "num", total: true },
          { label: "Corrections", value: (x) => x.corrections, kind: "num", total: true },
          { label: "Closing", value: (x) => x.closing, kind: "num", total: true },
        ] } as RSection<AnimalStockRow>,
        { title: "By kind of animal (now)", rows: r.data?.herd ?? [], rowKey: (x) => x.speciesCode, cols: [
          { label: "Kind", value: (x) => x.name },
          { label: "Animals", value: (x) => x.head, kind: "num", total: true },
          { label: "Groups", value: (x) => x.groups, kind: "num" },
          { label: "Tagged", value: (x) => x.tagged, kind: "num" },
          { label: "Female", value: (x) => x.females, kind: "num" },
          { label: "Male", value: (x) => x.males, kind: "num" },
        ] } as RSection<HerdRow>,
      ]} />
  )
}
