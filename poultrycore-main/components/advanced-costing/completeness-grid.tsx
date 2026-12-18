"use client"

// Advanced Flock Costing -- "Data completeness by batch": one row per batch,
// one icon per input, grouped so the eye finds the gaps quickly.

import { useMemo, useState } from "react"
import { AlertTriangle, Check, Minus, UserCheck, Waves } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import type { Completeness, CompletenessItem, CompletenessStatus } from "@/lib/api/advanced-costing"

const STATUS: Record<CompletenessStatus, { label: string; icon: typeof Check; tone: string }> = {
  Actual: { label: "From records", icon: Check, tone: "bg-emerald-100 text-emerald-700" },
  UserAllocated: { label: "Split by a person", icon: UserCheck, tone: "bg-sky-100 text-sky-700" },
  Estimated: { label: "Estimated", icon: Waves, tone: "bg-violet-100 text-violet-700" },
  Missing: { label: "Missing", icon: AlertTriangle, tone: "bg-amber-100 text-amber-700 ring-1 ring-amber-300" },
  NotApplicable: { label: "Not applicable", icon: Minus, tone: "bg-slate-50 text-slate-300" },
}
const LEGEND: CompletenessStatus[] = ["Actual", "UserAllocated", "Estimated", "Missing", "NotApplicable"]

// column groups and short headings; an input the server adds later lands in "Other"
const GROUPS: { title: string; keys: string[] }[] = [
  { title: "Flock cost", keys: ["BirdAcquisition", "PreLayFeed", "PreLayMedication", "ProductiveLife", "Residual"] },
  { title: "Shared costs", keys: ["Labour", "Overhead"] },
  { title: "Laying", keys: ["LayingStart", "EggRecords", "ProductionCost"] },
  { title: "Sales", keys: ["EggSales", "SpentLayers"] },
]
const SHORT: Record<string, string> = {
  BirdAcquisition: "Birds", PreLayFeed: "Feed", PreLayMedication: "Meds", ProductiveLife: "Life", Residual: "Spent value",
  Labour: "Labour", Overhead: "Overhead", LayingStart: "Start date", EggRecords: "Egg records", ProductionCost: "Costs",
  EggSales: "Egg sales", SpentLayers: "Bird sales",
}

type Batch = Completeness["batches"][number]

function summary(items: CompletenessItem[]) {
  const missing = items.filter((i) => i.status === "Missing").length
  const estimated = items.filter((i) => i.status === "Estimated").length
  return { missing, estimated, gaps: missing + estimated }
}

export function CompletenessGrid({ batches }: { batches: Batch[] }) {
  const [gapsOnly, setGapsOnly] = useState(false)

  const columns = useMemo(() => {
    const all = batches[0]?.items ?? []
    const known = new Set(GROUPS.flatMap((g) => g.keys))
    const groups = GROUPS.map((g) => ({ title: g.title, items: g.keys.map((k) => all.find((i) => i.key === k)).filter((i): i is CompletenessItem => !!i) }))
    const other = all.filter((i) => !known.has(i.key))
    if (other.length) groups.push({ title: "Other", items: other })
    return groups.filter((g) => g.items.length)
  }, [batches])

  if (batches.length === 0) return <p className="text-sm text-slate-500">No batch had flocks in this period.</p>

  const shown = gapsOnly ? batches.filter((b) => summary(b.items).gaps > 0) : batches
  const withNotes = shown.map((b) => ({ b, notes: b.items.filter((i) => i.note && (i.status === "Missing" || i.status === "Estimated")) })).filter((x) => x.notes.length)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {LEGEND.map((s) => <span key={s} className="flex items-center gap-1.5 text-xs text-slate-600"><Dot status={s} />{STATUS[s].label}</span>)}
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <Switch checked={gapsOnly} onCheckedChange={setGapsOnly} />Only batches with gaps
        </label>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Every batch is complete for this period.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr className="text-[11px] uppercase tracking-wide text-slate-500">
                <th rowSpan={2} className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left font-semibold">Batch</th>
                {columns.map((g) => <th key={g.title} colSpan={g.items.length} className="border-l border-slate-200 px-2 pt-2 text-center font-semibold">{g.title}</th>)}
              </tr>
              <tr className="text-xs text-slate-600">
                {columns.flatMap((g) => g.items.map((i, n) => (
                  <th key={i.key} title={i.label} className={cn("px-2 pb-2 pt-1 text-center font-medium", n === 0 && "border-l border-slate-200")}>{SHORT[i.key] ?? i.label}</th>
                )))}
              </tr>
            </thead>
            <tbody>
              {shown.map((b) => {
                const s = summary(b.items)
                const byKey = new Map(b.items.map((i) => [i.key, i]))
                return (
                  <tr key={b.batchId} className={cn("border-t border-slate-100", !b.participates && "opacity-50")}>
                    <td className="sticky left-0 z-10 bg-white px-3 py-2">
                      <p className="font-medium text-slate-900">{b.batchCode}</p>
                      <p className={cn("text-[11px]", !b.participates ? "text-slate-400" : s.gaps === 0 ? "text-emerald-700" : s.missing ? "text-amber-700" : "text-violet-700")}>
                        {!b.participates ? "Not analysed" : s.gaps === 0 ? "Complete"
                          : [s.missing && `${s.missing} missing`, s.estimated && `${s.estimated} estimated`].filter(Boolean).join(" · ")}
                      </p>
                    </td>
                    {columns.flatMap((g) => g.items.map((col, n) => {
                      const item = byKey.get(col.key)
                      return (
                        <td key={col.key} className={cn("px-2 py-2 text-center", n === 0 && "border-l border-slate-100")}>
                          {item && <Dot status={item.status} title={`${item.label}: ${STATUS[item.status].label}${item.note ? ` -- ${item.note}` : ""}`} />}
                        </td>
                      )
                    }))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {withNotes.length > 0 && (
        <div className="grid gap-2 md:grid-cols-2">
          {withNotes.map(({ b, notes }) => (
            <div key={b.batchId} className="rounded-md border border-slate-200 px-3 py-2">
              <p className="text-xs font-semibold text-slate-900">{b.batchCode}</p>
              <ul className="mt-1 space-y-1">
                {notes.map((i) => (
                  <li key={i.key} className="flex items-start gap-1.5 text-xs text-slate-600">
                    <Dot status={i.status} small /><span><span className="font-medium text-slate-800">{i.label}:</span> {i.note}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Dot({ status, title, small }: { status: CompletenessStatus; title?: string; small?: boolean }) {
  const { icon: Icon, tone, label } = STATUS[status]
  return (
    <span title={title ?? label} aria-label={title ?? label}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full", tone, small ? "mt-px h-4 w-4" : "h-6 w-6")}>
      <Icon className={small ? "h-2.5 w-2.5" : "h-3.5 w-3.5"} />
    </span>
  )
}
