"use client"

// Vaccination Schedule -- poultry's: vaccinations given in the period, and what
// is due in the next 60 days from each group's plan (existing data).
import { listDueSteps, listHealth, type DueStep, type HealthRecord } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

export default function LivestockVaccinationScheduleReport() {
  const r = useReportRange(async (from, to) => {
    const [given, due] = await Promise.all([listHealth({ kind: "Vaccination", from, to }), listDueSteps(60)])
    return { given, due }
  })
  const today = new Date().toISOString().slice(0, 10)
  const due = r.data?.due ?? []
  return (
    <LivestockReport title="Vaccination Schedule" description="Vaccinations recorded, and those coming up." range={r}
      tiles={[
        { label: "Given in these dates", value: String(r.data?.given.length ?? 0), accent: "green" },
        { label: "Due in 60 days", value: String(due.length), accent: "indigo" },
        { label: "Overdue", value: String(due.filter((x) => x.due < today).length), accent: "rose" },
      ]}
      sections={[
        { title: "Coming up", rows: due, rowKey: (x) => `${x.groupId}-${x.stepId}-${x.due}`, empty: "Nothing due. Choose a vaccination plan for each kind of animal.", cols: [
          { label: "Due", value: (x) => x.due, kind: "date" },
          { label: "Group", value: (x) => x.groupName },
          { label: "What", value: (x) => x.name },
          { label: "Kind", value: (x) => x.kind },
          { label: "How", value: (x) => x.method },
          { label: "Age on the day", value: (x) => x.ageOnDue, kind: "num" },
          { label: "Last given", value: (x) => x.lastGiven, kind: "date" },
        ] } as RSection<DueStep>,
        { title: "Given", rows: r.data?.given ?? [], rowKey: (x) => x.healthId, empty: "No vaccinations recorded in these dates.", cols: [
          { label: "Date", value: (x) => x.date, kind: "date" },
          { label: "Group", value: (x) => x.groupName },
          { label: "Animal", value: (x) => x.tagNumber },
          { label: "Vaccine", value: (x) => x.itemName ?? x.action },
          { label: "Animals", value: (x) => x.affected, kind: "num" },
          { label: "Vet", value: (x) => x.vetName },
        ] } as RSection<HealthRecord>,
      ]} />
  )
}
