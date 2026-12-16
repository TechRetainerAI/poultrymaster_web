"use client"

/**
 * 608: the Project of a tracked stock line on New sale. A stock line sells ONE
 * scope's stock (its project's, or General), so it gets a plain choice with the
 * stock that scope holds, not the split editor (services and untracked items
 * keep the split button). When the lines of one item and project need more than
 * that project holds, the warning offers "Transfer stock" to move some in.
 * Renders nothing when the company has projects switched off.
 */

import { ArrowRightLeft, Briefcase } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useProjectOptions, useProjectsEnabled } from "@/hooks/use-generic-projects"
import type { ProjectSplit } from "@/lib/api/generic-projects"
import { available, heldElsewhere, lineScope, scopeKey, type ScopeHoldingLite, type Shortage } from "@/lib/generic/sale-line-scope"

const fmtQty = (n: number) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 4 })

export function SaleLineStockScope({
  projects, headerProjectId, onChange, holdings, unit, shortage, onTransfer,
}: {
  projects: ProjectSplit[] | null | undefined
  headerProjectId: number | null
  onChange: (p: ProjectSplit[] | null) => void
  holdings: ScopeHoldingLite[] | undefined
  unit: string
  shortage?: Shortage | null
  onTransfer?: (s: Shortage) => void
}) {
  const { enabled } = useProjectsEnabled()
  const { options } = useProjectOptions()
  if (!enabled) return null
  const scope = lineScope(projects, headerProjectId)
  const value = scope.kind === "Project" ? `p:${scope.projectId}` : scope.kind === "General" ? "general" : "split"
  const followsHeader = !Array.isArray(projects)

  function pick(v: string) {
    if (v === "general") onChange(headerProjectId ? [] : null)
    else {
      const id = Number(v.slice(2))
      onChange(id === headerProjectId ? null : [{ projectId: id, share: 1 }])
    }
  }

  const have = available(holdings, scope)
  return (
    <div className="mt-1 space-y-0.5">
      <label className="flex items-center gap-1 text-[11px] text-slate-500">
        <Briefcase className="h-3 w-3" />
        <select value={value} onChange={(e) => pick(e.target.value)} aria-label="Whose stock this line sells"
          className={cn("max-w-[14rem] truncate rounded border border-transparent bg-transparent px-0.5 hover:border-slate-200",
                        followsHeader ? "text-slate-500" : "text-indigo-700")}>
          {scope.kind === "Split" && <option value="split">Split between projects (not allowed for stock)</option>}
          <option value="general">General stock ({fmtQty(available(holdings, { kind: "General" }))} {unit})</option>
          {options.map((o) => (
            <option key={o.projectId} value={`p:${o.projectId}`}>
              {o.projectNumber} {o.name} ({fmtQty(available(holdings, { kind: "Project", projectId: o.projectId }))} {unit})
            </option>
          ))}
        </select>
      </label>
      {scope.kind === "Split" && (
        <p className="text-[11px] text-amber-700">A stock line sells one project&apos;s stock. Choose one, or add a line per project.</p>
      )}
      {scope.kind !== "Split" && !shortage && holdings && (
        <p className="text-[11px] text-slate-400">{fmtQty(have)} {unit} available</p>
      )}
      {shortage && (
        <div className="flex flex-wrap items-center gap-1 text-[11px] text-amber-700">
          <span>
            Needs {fmtQty(shortage.needed)} {unit}{shortage.lines.length > 1 ? ` (${shortage.lines.length} lines)` : ""}, only {fmtQty(shortage.available)} available
            {scope.kind === "General" ? " in General company activity" : ""}.
          </span>
          {/* 678: say where the item IS, and switch the line there in one click */}
          {heldElsewhere(holdings, shortage.scope).map((h) => {
            const opt = h.scope.kind === "Project" ? options.find((o) => o.projectId === (h.scope as { projectId: number }).projectId) : null
            const label = opt ? `${opt.projectNumber} ${opt.name}` : h.label
            return (
              <Button key={scopeKey(h.scope)} type="button" variant="link" size="sm" className="h-auto px-0 text-[11px] text-indigo-700"
                onClick={() => pick(h.scope.kind === "Project" ? `p:${(h.scope as { projectId: number }).projectId}` : "general")}>
                {label} has {fmtQty(h.quantity)}: sell from it
              </Button>
            )
          })}
          {onTransfer && shortage.scope.kind === "Project" && (
            <Button type="button" variant="link" size="sm" className="h-auto px-0 text-[11px]" onClick={() => onTransfer(shortage)}>
              <ArrowRightLeft className="mr-0.5 h-3 w-3" />Transfer stock
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
