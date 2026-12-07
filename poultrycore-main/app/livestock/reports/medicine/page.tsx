"use client"

// Medicine Usage -- poultry's: stock that left the store for daily records,
// treatments and health records, by item and by group (465).
import { useFmt } from "@/lib/currency"
import { getMedicineReport, type UsageReport } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

const SOURCE: Record<string, string> = { ProductionRecord: "Daily records", TreatmentDay: "Treatments", HealthRecord: "Health records" }
export default function LivestockMedicineUsageReport() {
  const fmt = useFmt()
  const r = useReportRange((f, t) => getMedicineReport(f, t))
  const d = r.data
  return (
    <LivestockReport title="Medicine Usage" description="Medicines and vaccines used by item and group, and illnesses seen." range={r}
      tiles={d ? [
        { label: "Cost", value: fmt(d.totalCost), accent: "rose" },
        ...Object.entries(d.bySource).map(([k, v]) => ({ label: SOURCE[k] ?? k, value: fmt(v) })),
        ...(d.treatments != null ? [{ label: 'Treatments', value: String(d.treatments) }] : []), ...(d.healthRecords != null ? [{ label: 'Health records', value: String(d.healthRecords) }] : []),
      ] : []}
      sections={[
        { title: "By item", rows: d?.byItem ?? [], rowKey: (i) => i.itemId, cols: [
          { label: "Item", value: (i) => i.name },
          { label: "Used", value: (i) => `${(Math.round(i.quantity * 100) / 100).toLocaleString()} ${i.unit}` },
          
          { label: "Cost", value: (i) => i.cost, kind: "money", total: true },
        ] } as RSection<UsageReport["byItem"][number]>,
        { title: "By group", rows: d?.byGroup ?? [], rowKey: (g) => g.groupId, cols: [
          { label: "Group", value: (g) => g.name },
          { label: "Animals now", value: (g) => g.head, kind: "num" },
          
          { label: "Cost", value: (g) => g.cost, kind: "money", total: true },
          { label: "Cost per animal", value: (g) => (g.head > 0 ? g.cost / g.head : null), kind: "money" },
        ] } as RSection<UsageReport["byGroup"][number]>,
        { title: 'Illnesses seen', rows: d?.illnesses ?? [], rowKey: (x) => x.diagnosis, empty: 'No illness recorded in these dates.', cols: [ { label: 'Illness', value: (x) => x.diagnosis }, { label: 'Times', value: (x) => x.cases, kind: 'num' }, { label: 'Animals affected', value: (x) => x.affected, kind: 'num' } ] } as RSection<NonNullable<UsageReport['illnesses']>[number]>,
      ]} />
  )
}
