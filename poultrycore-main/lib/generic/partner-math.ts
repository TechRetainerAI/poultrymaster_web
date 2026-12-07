// =============================================================================
// Partners & Capital — pure helpers for the forms (no fetching).
//
// The database is the authority for every posted figure. These helpers only
// help people type agreements and preview splits before saving; the server
// recomputes and validates everything again (546/547).
// =============================================================================

import type { ProjectFilterValue } from "@/lib/generic/project-math"

/** "all" | "general" | "<projectId>" — the `project` query value of the partner API. */
export function scopeFromFilter(v: ProjectFilterValue): string {
  if (v.kind === "general") return "general"
  if (v.kind === "projects" && v.ids.length > 0) return String(v.ids[0])
  return "all"
}

export function filterFromScope(s: string | null | undefined): ProjectFilterValue {
  const t = (s ?? "").trim().toLowerCase()
  if (t === "general") return { kind: "general" }
  const n = Number(t)
  return Number.isInteger(n) && n > 0 ? { kind: "projects", ids: [n] } : { kind: "all" }
}

/** Units (percent, ratio numbers or capital) -> percent of the total, 4 dp. */
export function unitsToPercents(units: number[]): number[] {
  const clean = units.map((u) => (Number.isFinite(u) && u > 0 ? u : 0))
  const total = clean.reduce((s, u) => s + u, 0)
  if (total <= 0) return clean.map(() => 0)
  return clean.map((u) => Math.round((u * 100 * 10000) / total) / 10000)
}

/** "3:2" or "2:1:1" -> [3, 2] / [2, 1, 1]; null if it is not a ratio. */
export function parseRatio(text: string): number[] | null {
  const parts = text.split(":").map((p) => p.trim())
  if (parts.length < 2 || parts.some((p) => p === "")) return null
  const nums = parts.map(Number)
  return nums.every((n) => Number.isFinite(n) && n >= 0) && nums.some((n) => n > 0) ? nums : null
}

export type AgreementMethod = "Fixed" | "Ratio" | "Contribution"

export interface AgreementDraftLine {
  partnerId: number
  ownershipPct?: number | null
  profitUnits?: number | null
  lossUnits?: number | null
  agreedCapital?: number | null
}

/**
 * Problems the server would refuse, in plain words, so the form can say so
 * before saving. Same rules as spgenericpartner_approveagreement.
 */
export function agreementProblems(
  method: AgreementMethod, scope: "Company" | "Project", lines: AgreementDraftLine[], contributionBasis?: string | null,
): string[] {
  const out: string[] = []
  if (lines.length === 0) out.push("Add at least one partner.")
  const ids = lines.map((l) => l.partnerId)
  if (new Set(ids).size !== ids.length) out.push("A partner appears twice.")
  const sum = (xs: (number | null | undefined)[]) => xs.reduce<number>((s, x) => s + (Number(x) || 0), 0)
  if (method === "Fixed") {
    const p = sum(lines.map((l) => l.profitUnits)), l = sum(lines.map((x) => x.lossUnits ?? x.profitUnits))
    if (Math.abs(p - 100) > 0.0001) out.push(`Profit shares add up to ${round4(p)}%. They must total exactly 100%.`)
    if (Math.abs(l - 100) > 0.0001) out.push(`Loss shares add up to ${round4(l)}%. They must total exactly 100%.`)
  } else if (method === "Ratio") {
    if (sum(lines.map((l) => l.profitUnits)) <= 0) out.push("Enter the profit ratio.")
  } else if (method === "Contribution") {
    if (!contributionBasis) out.push("Choose what the ratio is calculated from.")
    if (contributionBasis === "AgreedCapital" && lines.some((l) => l.agreedCapital == null))
      out.push("Enter the agreed capital for every partner.")
  }
  if (scope === "Company") {
    const given = lines.filter((l) => l.ownershipPct != null && String(l.ownershipPct) !== "")
    if (given.length > 0) {
      const o = sum(given.map((l) => l.ownershipPct))
      if (Math.abs(o - 100) > 0.0001) out.push(`Ownership adds up to ${round4(o)}%. It must total exactly 100% (or be left blank).`)
    }
  }
  return out
}

const round4 = (n: number) => Math.round(n * 10000) / 10000

/**
 * Split an amount by units, cent-exact: each share rounded to the cent and the
 * remainder given to the largest share (lowest partner id on a tie). Mirrors
 * fngenericpartner_split, so a preview typed in the browser matches the server.
 */
export function splitByUnits(amount: number, parts: { partnerId: number; units: number }[]): { partnerId: number; amount: number }[] {
  const live = parts.filter((p) => p.units > 0)
  const total = live.reduce((s, p) => s + p.units, 0)
  if (total <= 0) return []
  const cents = Math.round(amount * 100)
  const base = live.map((p) => ({ partnerId: p.partnerId, units: p.units, c: Math.round((cents * p.units) / total) }))
  const diff = cents - base.reduce((s, b) => s + b.c, 0)
  const top = [...base].sort((a, b) => b.units - a.units || a.partnerId - b.partnerId)[0]
  top.c += diff
  return base.map((b) => ({ partnerId: b.partnerId, amount: b.c / 100 }))
}

/** Plain-English names for ledger kinds and movements. */
export const KIND_LABELS: Record<string, string> = {
  Opening: "Opening balance",
  Contribution: "Capital contribution",
  CapitalWithdrawal: "Capital withdrawal",
  ProfitDistribution: "Profit distribution",
  Drawing: "Drawing (advance)",
  Settlement: "Settlement payment",
  ProfitAllocation: "Profit allocated",
  LossAllocation: "Loss allocated",
  Adjustment: "Adjustment",
  Transfer: "Transfer between partners",
  LoanToPartner: "Loan to partner",
  LoanRepayment: "Loan repaid by partner",
  // 581/582
  DistributionRepayment: "Profit distribution repayment",
  RecoveryOffset: "Offset between scopes",
}

/** The explanations shown beside each figure (spec §35). */
export const GLOSSARY: Record<string, string> = {
  capitalContributed: "Money a partner has invested in the business (opening capital plus contributions).",
  netCapital: "Capital contributed less capital withdrawn and settlements paid.",
  profitAllocated: "The partner's share of approved business profit. Allocating profit does not move any money.",
  lossAllocated: "The partner's share of an approved loss. It reduces the account; it is not a bill to pay.",
  profitDistributed: "Money actually paid to the partner out of allocated profit (including drawings taken in advance).",
  undistributedProfit: "Allocated profit not yet paid to the partner.",
  drawnAhead: "Paid to the partner beyond their allocated profit — shown, never turned into a debt automatically.",
  balance: "The partner's recorded interest in the business: capital + allocated profit − losses − withdrawals − distributions. It is NOT cash available to withdraw.",
  loans: "Loans are kept apart from capital: they never change ownership or profit shares.",
  approvedUnpaid: "Distributions approved (declared) but not paid yet.",
  retained: "Profit kept in the company and not allocated to anyone yet.",
  projectProfitShare: "The partner's share of a project's eligible profit under the agreement that applies to that project.",
}

export const BALANCE_NOT_CASH =
  "A partner's account balance is their recorded financial interest in the business. It is not necessarily money available to withdraw: the business's funds may be tied up in stock, customer debts, equipment or projects."
