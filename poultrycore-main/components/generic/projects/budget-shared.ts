// Small helpers shared by the Budget tab, its editor and the version compare
// dialog (663). No figures are computed here except sums of what the user typed.

import type { BudgetStatus, BudgetVersionDetail, ProjectBudgetOverview } from "@/lib/api/generic-projects"

export const COST_CATEGORIES = ["Materials", "Labor", "Transport", "OtherDirect", "Overhead", "Contingency"] as const

export const STATUS_LABEL: Record<BudgetStatus, string> = {
  Draft: "Draft",
  Submitted: "Waiting for approval",
  Approved: "Approved",
  Returned: "Returned for changes",
}

export const STATUS_CLASS: Record<BudgetStatus, string> = {
  Draft: "border-slate-300 bg-slate-50 text-slate-700",
  Submitted: "border-blue-200 bg-blue-50 text-blue-700",
  Approved: "border-emerald-200 bg-emerald-50 text-emerald-700",
  Returned: "border-amber-200 bg-amber-50 text-amber-800",
}

/** "2026-12" -> "Dec 2026" */
export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number)
  if (!y || !m) return ym
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" })
}

const ym = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`

/**
 * The months a project's budget can be spread over: start to expected end,
 * or twelve months from the start (or this month) when the end is not set.
 * Months already used in a saved spread are always included. At most 60.
 */
export function projectMonths(project: ProjectBudgetOverview["project"], extra: string[] = []): string[] {
  const parse = (s?: string | null) => (s ? new Date(`${s.slice(0, 10)}T00:00:00Z`) : null)
  const now = new Date()
  const start = parse(project.startDate) ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  let end = parse(project.expectedEndDate)
  if (!end || end < start) end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 11, 1))
  const out = new Set<string>()
  const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1))
  while (cur <= end && out.size < 60) {
    out.add(ym(cur))
    cur.setUTCMonth(cur.getUTCMonth() + 1)
  }
  for (const e of extra) out.add(e)
  return [...out].sort()
}

/** Spread key: "m:<milestoneId>" or "YYYY-MM". */
export const spreadKey = (s: { milestoneId?: number | null; month?: string | null }) =>
  s.milestoneId != null ? `m:${s.milestoneId}` : (s.month ?? "")

export function spreadLabel(key: string, milestones: ProjectBudgetOverview["milestones"]): string {
  if (key.startsWith("m:")) {
    const id = Number(key.slice(2))
    return milestones.find((m) => m.milestoneId === id)?.name ?? "Removed milestone"
  }
  return monthLabel(key)
}

export const versionCostTotal = (v: BudgetVersionDetail) =>
  v.lines.filter((l) => l.category !== "Revenue").reduce((s, l) => s + Number(l.planned || 0), 0)

export const versionRevenue = (v: BudgetVersionDetail) =>
  Number(v.lines.find((l) => l.category === "Revenue")?.planned ?? 0)
