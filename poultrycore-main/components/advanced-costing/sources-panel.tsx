"use client"

// Advanced Flock Costing -- where every cost in the period stands: recorded
// against a batch, allocated, excluded, or still unallocated. The base every
// later advanced figure is built on.

import { useMemo, useState } from "react"
import { AlertTriangle, ListTree, Scale } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { Kpi, Section, useMoney } from "@/components/egg-cost/bits"
import { cn } from "@/lib/utils"
import {
  categoryLabel, STATUS_LABELS,
  type AttributionStatus, type SourceCostRow, type SourceCosts,
} from "@/lib/api/advanced-costing"

const STATUS_TONE: Record<AttributionStatus, string> = {
  Direct: "border-emerald-200 bg-emerald-50 text-emerald-800",
  Allocated: "border-sky-200 bg-sky-50 text-sky-800",
  PartlyAllocated: "border-amber-200 bg-amber-50 text-amber-900",
  Suggested: "border-violet-200 bg-violet-50 text-violet-800",
  Excluded: "border-slate-200 bg-slate-50 text-slate-600",
  LeftUnallocated: "border-slate-200 bg-slate-50 text-slate-700",
  Unallocated: "border-amber-200 bg-amber-50 text-amber-900",
  NeedsReview: "border-rose-200 bg-rose-50 text-rose-800",
  NotEligible: "border-slate-200 bg-white text-slate-500",
}

export function StatusBadge({ status }: { status: AttributionStatus }) {
  return <Badge variant="outline" className={cn("whitespace-nowrap text-[11px] font-medium", STATUS_TONE[status])}>{STATUS_LABELS[status]}</Badge>
}

export function SourcesPanel({ data, onOpenRow, toolbar, onApproveShown }: {
  data: SourceCosts
  /** Open the allocation dialog for a row (omitted = read only). */
  onOpenRow?: (row: SourceCostRow) => void
  /** Extra buttons (generate suggestions ...) shown above the table. */
  toolbar?: React.ReactNode
  /** Approve every pending suggestion in the filtered rows (omitted = no right). */
  onApproveShown?: (decisionIds: number[]) => void
}) {
  const { money } = useMoney()
  const [status, setStatus] = useState<string>("attention")
  const [category, setCategory] = useState<string>("all")

  const eligible = data.rows.filter((r) => r.eligible)
  const total = eligible.reduce((s, r) => s + r.amount, 0)
  const direct = eligible.filter((r) => r.status === "Direct").reduce((s, r) => s + r.allocated, 0)
  const allocated = eligible.filter((r) => r.status === "Allocated" || r.status === "PartlyAllocated").reduce((s, r) => s + r.allocated, 0)
  const excluded = eligible.filter((r) => r.status === "Excluded").reduce((s, r) => s + r.amount, 0)
  const unallocated = eligible.reduce((s, r) => s + r.unallocated, 0)
  const review = eligible.filter((r) => r.status === "NeedsReview").length

  const categories = useMemo(() => [...new Set(data.rows.map((r) => r.category))].sort(), [data.rows])
  const rows = useMemo(() => data.rows.filter((r: SourceCostRow) => {
    if (category !== "all" && r.category !== category) return false
    if (status === "attention") return r.eligible && ["Unallocated", "PartlyAllocated", "Suggested", "NeedsReview"].includes(r.status)
    if (status === "eligible") return r.eligible
    if (status === "all") return true
    return r.status === status
  }).sort((a, b) => (b.date < a.date ? -1 : b.date > a.date ? 1 : 0)), [data.rows, status, category])
  const pg = usePagination(rows, 25)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi label="Eligible cost in period" value={money(total)} tone="sky" emphasis hint="Feed and medication consumed, bird acquisition, and running expenses that can belong to a batch." />
        <Kpi label="Recorded against a batch" value={money(direct)} tone="emerald" sub={total ? `${((direct / total) * 100).toFixed(1)}% of eligible` : undefined}
          hint="The record itself names the flock or batch (Priority 1, actual)." />
        <Kpi label="Allocated" value={money(allocated)} tone="sky" hint="Shared costs split between batches by a person or an approved rule." />
        <Kpi label="Unallocated (farm level)" value={money(unallocated)} tone={unallocated > 0 ? "amber" : "slate"}
          hint="No defensible basis yet. Kept visible at farm level -- never guessed onto a batch." />
        <Kpi label="Excluded / needs review" value={money(excluded)} tone={review > 0 ? "rose" : "slate"} sub={review > 0 ? `${review} cost(s) need review` : undefined} />
      </div>

      {data.orphans.length > 0 && (
        <p className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {data.orphans.length} approved allocation(s) point at a cost that no longer exists (a deleted expense, reversed batch or removed production record). They no longer count.
        </p>
      )}

      <Section title="By cost category" icon={Scale}
        description="Every cost in the period once. 'Not a production cost' rows are shown so the total reconciles with the expenses on the P&L.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Category</th>
                <th className="py-1.5 pr-3 text-right font-medium">Entries</th>
                <th className="py-1.5 pr-3 text-right font-medium">Amount</th>
                <th className="py-1.5 pr-3 text-right font-medium">Direct</th>
                <th className="py-1.5 pr-3 text-right font-medium">Allocated</th>
                <th className="py-1.5 pr-3 text-right font-medium">Unallocated</th>
                <th className="py-1.5 text-right font-medium">Excluded</th>
              </tr>
            </thead>
            <tbody>
              {data.summary.map((s) => (
                <tr key={`${s.category}-${s.eligible}`} className={cn("border-t border-slate-100", !s.eligible && "text-slate-400")}>
                  <td className="py-1.5 pr-3">{categoryLabel(s.category)}{!s.eligible && <span className="ml-1 text-xs">(not a production cost)</span>}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{s.count}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{money(s.amount)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{s.eligible ? money(s.direct) : "—"}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{s.eligible ? money(s.allocated) : "—"}</td>
                  <td className={cn("py-1.5 pr-3 text-right tabular-nums", s.eligible && s.unallocated > 0 && "text-amber-800")}>{s.eligible ? money(s.unallocated) : "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{s.eligible ? money(s.excluded) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Cost sources" icon={ListTree}
        description={onOpenRow ? "Each source record and where it stands. Select a row to allocate, exclude or review it." : "Each source record and where it stands."}
        actions={
          <div className="flex flex-wrap gap-2">
            {toolbar}
            {onApproveShown && rows.some((r) => r.pendingDecisionId) && (
              <button type="button" className="h-8 rounded-md border border-violet-200 bg-violet-50 px-3 text-xs font-medium text-violet-800 hover:bg-violet-100"
                onClick={() => onApproveShown(rows.filter((r) => r.pendingDecisionId).map((r) => r.pendingDecisionId!))}>
                Approve {rows.filter((r) => r.pendingDecisionId).length} suggestion(s) shown
              </button>
            )}
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-8 w-48 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="attention">Needs attention</SelectItem>
                <SelectItem value="eligible">All production costs</SelectItem>
                <SelectItem value="all">Everything (incl. not eligible)</SelectItem>
                {(Object.keys(STATUS_LABELS) as AttributionStatus[]).map((s) => <SelectItem key={s} value={s}>{STATUS_LABELS[s]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="h-8 w-48 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {categories.map((c) => <SelectItem key={c} value={c}>{categoryLabel(c)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        }>
        {rows.length === 0 ? <p className="text-sm text-slate-500">Nothing to show for this filter.</p> : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">Date</th>
                    <th className="py-1.5 pr-3 font-medium">Cost</th>
                    <th className="py-1.5 pr-3 font-medium">Category</th>
                    <th className="py-1.5 pr-3 font-medium">Batch / flock</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Amount</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Unallocated</th>
                    <th className="py-1.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {pg.pageItems.map((r) => (
                    <tr key={`${r.sourceType}-${r.sourceId}-${r.sourceLineId}`}
                      className={cn("border-t border-slate-100 align-top", onOpenRow && r.eligible && "cursor-pointer hover:bg-sky-50/50")}
                      onClick={onOpenRow && r.eligible ? () => onOpenRow(r) : undefined}>
                      <td className="py-1.5 pr-3 whitespace-nowrap text-slate-600">{r.date.slice(0, 10)}</td>
                      <td className="py-1.5 pr-3">
                        <span className="text-slate-900">{r.description}</span>
                        {r.reviewReason && <span className="block text-xs text-rose-700">{r.reviewReason}</span>}
                        {!r.eligible && r.exclusionReason && <span className="block text-xs text-slate-400">{r.exclusionReason}</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-slate-600">{categoryLabel(r.category)}</td>
                      <td className="py-1.5 pr-3 text-slate-600">
                        {r.batchCode ?? (r.eligible ? <span className="text-amber-700">Shared</span> : "—")}
                        {r.flockName && <span className="text-slate-400"> · {r.flockName}</span>}
                        {r.batchParticipates === false && <span className="block text-xs text-slate-400">batch not analysed</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{money(r.amount)}</td>
                      <td className={cn("py-1.5 pr-3 text-right tabular-nums", r.unallocated > 0 && "text-amber-800")}>{r.eligible ? money(r.unallocated) : "—"}</td>
                      <td className="py-1.5"><StatusBadge status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <DataPagination {...pg.paginationProps} />
          </>
        )}
      </Section>
    </div>
  )
}
