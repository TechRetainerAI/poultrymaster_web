// 608: which stock a sale line takes, and whether there is enough of it.
// A tracked product line sells ONE scope's stock: its project's, or General
// (General lines may also use Unassigned stock, never another project's).
// The database checks the same thing on approve (fngenericsale_scopecheck);
// this only lets the form warn before the user gets there.
import type { ProjectSplit } from "@/lib/api/generic-projects"

export type LineScope = { kind: "General" } | { kind: "Project"; projectId: number } | { kind: "Split" }

/** null/undefined = follows the header; [] = General chosen; one 100% project = that project. */
export function lineScope(projects: ProjectSplit[] | null | undefined, headerProjectId: number | null): LineScope {
  if (Array.isArray(projects)) {
    if (projects.length === 0) return { kind: "General" }
    if (projects.length === 1 && (projects[0].share == null || projects[0].share >= 0.999999)
        && projects[0].quantity == null && projects[0].amount == null) return { kind: "Project", projectId: projects[0].projectId }
    return { kind: "Split" }
  }
  return headerProjectId ? { kind: "Project", projectId: headerProjectId } : { kind: "General" }
}

export const scopeKey = (s: LineScope) => (s.kind === "Project" ? `p:${s.projectId}` : s.kind === "General" ? "general" : "split")

export interface ScopeHoldingLite { scopeKind: string; projectId: number | null; quantity: number }

/** What a scope can sell of one product: a project its own; General = General + Unassigned. */
export function available(holdings: ScopeHoldingLite[] | undefined, s: LineScope): number {
  if (!holdings || s.kind === "Split") return 0
  return holdings
    .filter((h) => s.kind === "Project" ? h.scopeKind === "Project" && h.projectId === s.projectId
                                        : h.scopeKind === "General" || h.scopeKind === "Unassigned")
    .reduce((a, h) => a + Number(h.quantity || 0), 0)
}

export interface LineNeed { index: number; productId: number; scope: LineScope; baseQuantity: number }
export interface Shortage { productId: number; scope: LineScope; needed: number; available: number; lines: number[] }

/** Per product + scope: total base quantity the lines need against what that scope holds. */
export function shortages(needs: LineNeed[], holdingsOf: (productId: number) => ScopeHoldingLite[] | undefined): Shortage[] {
  const groups = new Map<string, Shortage>()
  for (const n of needs) {
    if (n.scope.kind === "Split" || !(n.baseQuantity > 0)) continue
    const k = `${n.productId}|${scopeKey(n.scope)}`
    const g = groups.get(k) ?? { productId: n.productId, scope: n.scope, needed: 0, available: available(holdingsOf(n.productId), n.scope), lines: [] }
    g.needed += n.baseQuantity
    g.lines.push(n.index)
    groups.set(k, g)
  }
  return [...groups.values()].filter((g) => g.needed > g.available + 0.0005)
}
