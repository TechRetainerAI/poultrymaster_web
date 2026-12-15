"use client"

// Advanced Flock Costing -- "Where this flock's costs come from" (Flock cost tab).
// Totals first, then each stage's costs grouped by category; a category opens
// to its entries. One vertical layout at every width (house read-modal pattern).

import { useMemo, useState } from "react"
import { ChevronDown, ListTree, Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT, FormDialogFooter, FormDialogTitle } from "@/components/ui/form-dialog"
import { cn } from "@/lib/utils"
import { categoryLabel, type FlockCostLine } from "@/lib/api/advanced-costing"

type Money = (n: number | null | undefined, dp?: number) => string

const STAGES: { key: string; title: string; help: string; tone: string }[] = [
  { key: "Establishment", title: "Establishment cost", help: "Builds the flock's cost before laying; spread over the laying life.", tone: "border-sky-200 bg-sky-50 text-sky-800" },
  { key: "Production", title: "Running costs while laying", help: "Charged to the eggs of the month they are used in.", tone: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  { key: "RearingNotEligible", title: "Rearing costs not counted", help: "Before laying, but unticked under Settings → Flock cost, so they stay ordinary costs.", tone: "border-slate-200 bg-slate-50 text-slate-700" },
]

const SOURCE: Record<string, string> = {
  BirdAcquisition: "Batch purchase", ProductionFeed: "Production record", ProductionMedication: "Production record",
  HistoricalCost: "Historical cost entry", Expense: "Expense",
}

const fmtDate = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })

export function CostLinesDialog({ flockName, layingStartDate, lines, money, onClose }: {
  flockName: string | null
  layingStartDate: string | null
  lines: FlockCostLine[] | null
  money: Money
  onClose: () => void
}) {
  const groups = useMemo(() => {
    const all = lines ?? []
    const known = new Set(STAGES.map((s) => s.key))
    const stages = [...STAGES, ...Array.from(new Set(all.map((l) => l.stage).filter((s) => !known.has(s))))
      .map((k) => ({ key: k, title: k, help: "", tone: "border-slate-200 bg-slate-50 text-slate-700" }))]
    return stages.map((s) => {
      const mine = all.filter((l) => l.stage === s.key)
      const cats = new Map<string, FlockCostLine[]>()
      for (const l of mine) cats.set(l.costcategory, [...(cats.get(l.costcategory) ?? []), l])
      return {
        ...s,
        total: mine.reduce((t, l) => t + l.amount, 0),
        categories: [...cats.entries()]
          .map(([cat, ls]) => ({ cat, total: ls.reduce((t, l) => t + l.amount, 0), lines: [...ls].sort((a, b) => a.sourcedate.localeCompare(b.sourcedate)) }))
          .sort((a, b) => b.total - a.total),
      }
    }).filter((s) => s.categories.length)
  }, [lines])

  const total = groups.reduce((t, g) => t + g.total, 0)

  return (
    <Dialog open={flockName != null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className={cn(FORM_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <FormDialogTitle icon={ListTree} color="slate">{flockName}: where the costs come from</FormDialogTitle>
          <DialogDescription>
            Every cost on this flock, the stage it belongs to and how it reached the flock.
            {layingStartDate ? ` Laying started ${fmtDate(layingStartDate)}.` : " Not laying yet."}
          </DialogDescription>
        </DialogHeader>

        {!lines ? (
          <p className="flex items-center gap-2 py-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading the costs…</p>
        ) : lines.length === 0 ? (
          <p className="py-6 text-sm text-slate-500">No costs have reached this flock yet.</p>
        ) : (
          <div className="space-y-4 pb-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Figure label="All costs" value={money(total)} />
              {STAGES.map((s) => {
                const g = groups.find((x) => x.key === s.key)
                return <Figure key={s.key} label={s.title} value={money(g?.total ?? 0)} muted={!g} />
              })}
            </div>

            {groups.map((g) => (
              <section key={g.key} className="space-y-2">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{g.title}</p>
                    {g.help && <p className="text-xs text-slate-500">{g.help}</p>}
                  </div>
                  <span className={cn("shrink-0 rounded-md border px-2 py-0.5 text-sm font-semibold tabular-nums", g.tone)}>{money(g.total)}</span>
                </div>
                <div className="space-y-1.5">
                  {g.categories.map((c) => <CategoryRow key={c.cat} cat={c.cat} total={c.total} lines={c.lines} money={money} />)}
                </div>
              </section>
            ))}
          </div>
        )}

        <FormDialogFooter onCancel={onClose} cancelLabel="Close" />
      </DialogContent>
    </Dialog>
  )
}

function CategoryRow({ cat, total, lines, money }: { cat: string; total: number; lines: FlockCostLine[]; money: Money }) {
  const [open, setOpen] = useState(lines.length === 1)
  const estimates = lines.filter((l) => l.isestimate).length
  const first = lines[0]?.sourcedate, last = lines[lines.length - 1]?.sourcedate
  return (
    <div className="rounded-md border border-slate-200 bg-white">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900">
            {categoryLabel(cat)}
            {estimates > 0 && <span className="ml-2 rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-medium text-violet-700">{estimates === lines.length ? "estimate" : `${estimates} estimated`}</span>}
          </p>
          <p className="text-xs text-slate-500">
            {lines.length} {lines.length === 1 ? "entry" : "entries"} · {first === last ? fmtDate(first) : `${fmtDate(first)} – ${fmtDate(last)}`}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-2 text-sm font-semibold tabular-nums text-slate-900">
          {money(total)}<ChevronDown className={cn("h-4 w-4 text-slate-400 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {lines.map((l, i) => (
            <li key={`${l.sourcetype}-${l.sourceid}-${i}`} className="flex items-start justify-between gap-3 px-3 py-1.5 text-xs">
              <div className="min-w-0">
                <p className="text-slate-700">{fmtDate(l.sourcedate)} · {SOURCE[l.sourcetype] ?? l.sourcetype}</p>
                {l.splitbasis && <p className="text-slate-500">{l.splitbasis}</p>}
              </div>
              <span className="shrink-0 tabular-nums text-slate-900">{money(l.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Figure({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={cn("rounded-md border border-slate-200 bg-white p-2.5", muted && "opacity-50")}>
      <p className="text-[11px] leading-tight text-slate-500">{label}</p>
      <p className="text-base font-semibold leading-snug tabular-nums">{value}</p>
    </div>
  )
}
