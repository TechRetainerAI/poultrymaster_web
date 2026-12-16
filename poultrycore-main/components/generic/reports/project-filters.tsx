"use client"

// Filters and labels shared by the Projects & contracts reports.

import { FilterSelect } from "@/components/generic/reports/report-parts"
import { PROJECT_STATUSES } from "@/lib/api/generic-projects"

export const projectLabel = (r: { projectNumber?: string | null; name: string }) => (r.projectNumber ? `${r.projectNumber} ${r.name}` : r.name)
export const isOpenStatus = (s?: string | null) => s !== "Cancelled" && s !== "Archived"

/** Whole life of each project (no dates), or the chosen period. */
export function WholeLifeToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-1.5 text-sm text-slate-700">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
      Whole life of each project
    </label>
  )
}

export function StatusFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <FilterSelect id="project-status" label="Status" value={value} onChange={onChange}>
      <option value="open">Open (not cancelled or archived)</option>
      {PROJECT_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      <option value="Archived">Archived</option>
      <option value="all">All</option>
    </FilterSelect>
  )
}

export function KindFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <FilterSelect id="project-kind" label="Kind" value={value} onChange={onChange}>
      <option value="all">Projects and contracts</option>
      <option value="Project">Projects only</option>
      <option value="Contract">Contracts only</option>
    </FilterSelect>
  )
}

export const statusMatches = (status: string, s?: string | null) =>
  status === "all" ? true : status === "open" ? isOpenStatus(s) : s === status

