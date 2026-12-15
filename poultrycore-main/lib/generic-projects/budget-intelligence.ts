// Project budget phase 3: forecast at completion, early warnings and cash
// runway. Pure functions over the Budget tab's overview (663-666), so every
// rule is unit tested (budget-intelligence.test.ts) and shows its working.
// Nothing here blocks anything: these are warnings (customer decision).

import type { BudgetCategory, ProjectBudgetOverview } from "@/lib/api/generic-projects"

export const COSTS: BudgetCategory[] = ["Materials", "Labor", "Transport", "OtherDirect", "Overhead", "Contingency"]

const LABEL: Record<string, string> = {
  Materials: "Materials", Labor: "Labour", Transport: "Transport", OtherDirect: "Other direct costs",
  Overhead: "Shared overhead", Contingency: "Contingency", Revenue: "Revenue",
}
export const lineLabel = (c: string) => LABEL[c] ?? c

const DAY = 86_400_000
const toTime = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`)
const monthOf = (d: string) => d.slice(0, 7)
const round2 = (n: number) => Math.round(n * 100) / 100

function plannedOf(o: ProjectBudgetOverview, c: string): number | null {
  const v = o.lines.find((l) => l.category === c)?.planned
  return v == null ? null : Number(v)
}
const committedOf = (o: ProjectBudgetOverview, c: string) => Number(o.lines.find((l) => l.category === c)?.committed ?? 0)
const cashOf = (o: ProjectBudgetOverview, c: string) => Number(o.lines.find((l) => l.category === c)?.cash ?? 0)
const costBudget = (o: ProjectBudgetOverview) => COSTS.reduce((s, c) => s + (plannedOf(o, c) ?? 0), 0)
const costCommitted = (o: ProjectBudgetOverview) => COSTS.reduce((s, c) => s + committedOf(o, c), 0)

/** Month a spread entry falls in: its own month, or its milestone's (completion, else planned) date. */
function spreadMonth(o: ProjectBudgetOverview, s: { milestoneId?: number | null; month?: string | null }): string | null {
  if (s.month) return s.month
  const m = o.milestones.find((x) => x.milestoneId === s.milestoneId)
  const d = m?.completedDate ?? m?.plannedDate
  return d ? monthOf(d) : null
}

/** Planned cost per month from the compared version's spread. */
export function plannedCostByMonth(o: ProjectBudgetOverview): Map<string, number> {
  const out = new Map<string, number>()
  for (const l of o.basis?.lines ?? []) {
    if (l.category === "Revenue") continue
    for (const s of l.spread) {
      const m = spreadMonth(o, s)
      if (m) out.set(m, (out.get(m) ?? 0) + Number(s.amount))
    }
  }
  return out
}

// ---------------------------------------------------------------- forecast

export type Forecast =
  | {
      kind: "forecast"
      /** Estimate at completion: what the whole project is likely to cost. */
      atCompletion: number
      budget: number
      spent: number
      /** atCompletion - budget; positive = over budget. */
      overBy: number
      /** 0..1 */
      complete: number
      method: "milestones" | "time"
      explanation: string
    }
  | { kind: "none"; reason: string }

/**
 * Estimate at completion, earned-value style: spent so far divided by how far
 * through the project it is. "How far" comes from the milestones the budget is
 * spread over (completed = all of its planned cost, in progress = half), or,
 * without that, from the time passed between start and expected end.
 */
export function forecastAtCompletion(o: ProjectBudgetOverview, today: string): Forecast {
  const budget = costBudget(o)
  const spent = costCommitted(o)
  if (budget <= 0) return { kind: "none", reason: "Set a cost budget to get a forecast." }
  if (spent <= 0) return { kind: "none", reason: "Nothing has been spent yet, so there is no rate to project." }

  const result = (complete: number, method: "milestones" | "time", explanation: string): Forecast => {
    const atCompletion = round2(complete >= 1 ? spent : spent / complete)
    return { kind: "forecast", atCompletion, budget, spent, overBy: round2(atCompletion - budget), complete, method, explanation }
  }

  const v = o.basis
  if (v?.spreadBy === "Milestone") {
    let total = 0, earned = 0
    for (const l of v.lines) {
      if (l.category === "Revenue") continue
      for (const s of l.spread) {
        const m = o.milestones.find((x) => x.milestoneId === s.milestoneId)
        if (!m || m.status === "Cancelled") continue
        total += Number(s.amount)
        earned += Number(s.amount) * (m.status === "Completed" ? 1 : m.status === "InProgress" ? 0.5 : 0)
      }
    }
    if (total > 0 && earned / total >= 0.05) {
      const pct = earned / total
      return result(pct, "milestones",
        `${Math.round(pct * 100)}% of the planned work is done, judged by milestones (completed count in full, in progress count half). ` +
        `Spending so far divided by that gives the likely final cost.`)
    }
  }

  const { startDate, expectedEndDate } = o.project
  if (startDate && expectedEndDate) {
    const start = toTime(startDate), end = toTime(expectedEndDate), now = toTime(today)
    if (end > start) {
      const elapsed = Math.min(1, Math.max(0, (now - start) / (end - start)))
      if (elapsed >= 0.1) {
        if (elapsed >= 1) {
          return result(1, "time", "The expected end date has passed, so the forecast is what has been spent. Update the end date if work continues.")
        }
        return result(elapsed, "time",
          `${Math.round(elapsed * 100)}% of the time from start to expected end has passed (${Math.round((now - start) / DAY)} of ` +
          `${Math.round((end - start) / DAY)} days). Spending at the same rate to the end gives the likely final cost.`)
      }
    }
  }
  return {
    kind: "none",
    reason: v?.spreadBy === "Milestone"
      ? "Too early to forecast: no milestone is done yet and less than 10% of the time has passed."
      : "Too early to forecast: less than 10% of the time has passed. Spreading the budget across milestones gives an earlier forecast.",
  }
}

// ---------------------------------------------------------------- warnings

export interface BudgetWarning {
  key: string
  level: "warning" | "serious"
  title: string
  detail: string
}

export function budgetWarnings(o: ProjectBudgetOverview, f: Forecast, today: string, fmt: (n: number) => string): BudgetWarning[] {
  const out: BudgetWarning[] = []
  const budget = costBudget(o)

  // Forecast over budget.
  if (f.kind === "forecast" && f.overBy > 0.005) {
    out.push({
      key: "forecast", level: f.overBy > budget * 0.05 ? "serious" : "warning",
      title: `Likely to finish ${fmt(f.overBy)} over budget`,
      detail: `At the current rate the project will cost about ${fmt(f.atCompletion)} against a budget of ${fmt(f.budget)}.`,
    })
  }

  // A line mostly spent while the project is less than half done.
  if (f.kind === "forecast" && f.complete < 0.5) {
    for (const c of COSTS) {
      const p = plannedOf(o, c)
      if (!p || p <= 0) continue
      const used = committedOf(o, c) / p
      if (used >= 0.8 && used <= 1) {
        out.push({
          key: `early-${c}`, level: "warning",
          title: `${lineLabel(c)} is ${Math.round(used * 100)}% spent, with the project ${Math.round(f.complete * 100)}% done`,
          detail: `Only ${fmt(p - committedOf(o, c))} is left on this line for the rest of the work.`,
        })
      }
    }
  }

  // Contingency being used up by over-running lines.
  const contingency = plannedOf(o, "Contingency") ?? 0
  if (contingency > 0) {
    const overspend = COSTS.filter((c) => c !== "Contingency").reduce((s, c) => {
      const p = plannedOf(o, c)
      return p == null ? s : s + Math.max(0, committedOf(o, c) - p)
    }, 0)
    if (overspend >= contingency * 0.75) {
      out.push({
        key: "contingency", level: overspend > contingency ? "serious" : "warning",
        title: overspend > contingency ? "Contingency is used up" : `Contingency is ${Math.round((overspend / contingency) * 100)}% used`,
        detail: `Lines running over their budgets have taken ${fmt(overspend)} of the ${fmt(contingency)} set aside.`,
      })
    }
  }

  // Money out ahead of money in.
  if (o.cash && o.cash.moneyOut > o.cash.moneyIn + 0.005 && (plannedOf(o, "Revenue") ?? 0) > 0) {
    out.push({
      key: "cash", level: "serious",
      title: "More money has gone out than has come in",
      detail: `Paid out ${fmt(o.cash.moneyOut)}, received ${fmt(o.cash.moneyIn)}. Bill the client or put funding in before the gap grows.`,
    })
  }

  // One recent transaction taking a big part of what was left on its line.
  const since = toTime(today) - 30 * DAY
  const rows = o.recentCommitted ?? []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (toTime(r.day) < since) continue
    const p = plannedOf(o, r.category)
    if (!p || p <= 0) continue
    // Committed on this line before this transaction = total less this and everything after it.
    const after = rows.slice(i).filter((x) => x.category === r.category).reduce((s, x) => s + Number(x.amount), 0)
    const leftBefore = p - (committedOf(o, r.category) - after)
    if (leftBefore > 0 && Number(r.amount) > leftBefore * 0.3) {
      out.push({
        key: `big-${r.sourceType}-${r.sourceId}`, level: "warning",
        title: `One ${r.sourceType === "purchase" ? "purchase" : r.sourceType === "payroll" ? "payroll" : "expense"} took ${Math.round((Number(r.amount) / leftBefore) * 100)}% of what was left for ${lineLabel(r.category)}`,
        detail: `${r.description || `#${r.sourceId}`} on ${r.day.slice(0, 10)}: ${fmt(Number(r.amount))} of the ${fmt(leftBefore)} left.`,
      })
    }
  }

  // Spending running ahead of the plan to date.
  const plan = plannedCostByMonth(o)
  if (plan.size) {
    const nowMonth = monthOf(today)
    const plannedToDate = [...plan].filter(([m]) => m <= nowMonth).reduce((s, [, v]) => s + v, 0)
    const spentToDate = costCommitted(o)
    if (plannedToDate > 0 && spentToDate > plannedToDate * 1.1) {
      out.push({
        key: "ahead", level: "warning",
        title: `Spending is ${Math.round((spentToDate / plannedToDate - 1) * 100)}% ahead of plan`,
        detail: `${fmt(spentToDate)} committed against ${fmt(plannedToDate)} planned up to this month.`,
      })
    }
  }

  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "serious" ? -1 : 1))
}

// ---------------------------------------------------------------- cash runway

export type Runway =
  | {
      kind: "runway"
      start: number
      months: { month: string; out: number; in: number; balance: number }[]
      /** Extra money needed to never go below zero (0 = enough). */
      shortfall: number
      /** First month the balance goes below zero. */
      shortfallMonth: string | null
      endBalance: number
    }
  | { kind: "none"; reason: string }

/**
 * Month-by-month cash from now: the project's cash today, plus billing still to
 * come from milestones, less the budget still to be paid as spread over time.
 * Planned spending from past months that is not paid yet falls in this month.
 */
export function cashRunway(o: ProjectBudgetOverview, today: string): Runway {
  if (!o.cash) return { kind: "none", reason: "No cash figures for this project yet." }
  if (!o.basis || o.basis.spreadBy === "None") return { kind: "none", reason: "Spread the budget over milestones or months to see when money will be needed." }
  const budget = costBudget(o)
  if (budget <= 0) return { kind: "none", reason: "Set a cost budget to see when money will be needed." }

  const nowMonth = monthOf(today)
  const paid = COSTS.reduce((s, c) => s + cashOf(o, c), 0)
  const plan = plannedCostByMonth(o)
  const future = new Map([...plan].filter(([m]) => m >= nowMonth))
  const futureTotal = [...future.values()].reduce((s, v) => s + v, 0)
  const stillToPay = Math.max(0, budget - paid)
  // What the plan says should already have been paid, and has not been.
  const catchUp = Math.max(0, stillToPay - futureTotal)
  future.set(nowMonth, (future.get(nowMonth) ?? 0) + catchUp)

  const inflow = new Map<string, number>()
  for (const m of o.milestones) {
    if (!m.amount || m.status === "Completed" || m.status === "Cancelled") continue
    const d = m.plannedDate
    const month = d && monthOf(d) > nowMonth ? monthOf(d) : nowMonth
    inflow.set(month, (inflow.get(month) ?? 0) + Number(m.amount))
  }

  const keys = [...new Set([...future.keys(), ...inflow.keys()])].sort()
  let balance = Number(o.cash.balance)
  let low = balance
  const months = keys.map((k) => {
    const out = round2(future.get(k) ?? 0), inn = round2(inflow.get(k) ?? 0)
    balance = round2(balance + inn - out)
    if (balance < low) low = balance
    return { month: k, out, in: inn, balance }
  })
  const firstNegative = months.find((m) => m.balance < 0)?.month ?? null
  return {
    kind: "runway", start: Number(o.cash.balance), months,
    shortfall: low < 0 ? round2(-low) : 0, shortfallMonth: firstNegative, endBalance: balance,
  }
}

// ---------------------------------------------------------------- phase 4 (667)

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym.slice(5, 7)} ${ym.slice(0, 4)}`

/**
 * Two or three plain sentences for the top of the Budget tab, built from the
 * same figures as the cards, forecast and runway, so it never says anything
 * the page does not show.
 */
export function summarizeBudget(
  o: ProjectBudgetOverview, f: Forecast, warnings: BudgetWarning[], runway: Runway, fmt: (n: number) => string,
): string[] {
  const budget = costBudget(o)
  if (budget <= 0) return []
  const spent = costCommitted(o)
  const out: string[] = []

  const serious = warnings.find((w) => w.level === "serious" && w.key !== "forecast")
  if (f.kind === "forecast" && f.overBy > 0.005) {
    out.push(`Heading over budget: likely to finish at ${fmt(f.atCompletion)}, ${fmt(f.overBy)} more than planned.`)
  } else if (serious) {
    out.push(`Needs attention: ${serious.title.charAt(0).toLowerCase()}${serious.title.slice(1)}.`)
  } else {
    out.push(`On track overall: ${fmt(spent)} of ${fmt(budget)} committed (${Math.round((spent / budget) * 100)}%)` +
      (f.kind === "forecast" ? `, likely to finish at ${fmt(f.atCompletion)}.` : "."))
  }

  // The line closest to (or furthest past) its budget.
  let worst: { c: BudgetCategory; ratio: number; p: number } | null = null
  for (const c of COSTS) {
    const p = plannedOf(o, c)
    if (!p || p <= 0) continue
    const ratio = committedOf(o, c) / p
    if (ratio >= 0.8 && (!worst || ratio > worst.ratio)) worst = { c, ratio, p }
  }
  if (worst) {
    if (worst.ratio > 1) {
      out.push(`${lineLabel(worst.c)} is already ${fmt(committedOf(o, worst.c) - worst.p)} over its budget.`)
    } else {
      const left = o.milestones.filter((m) => m.status !== "Completed" && m.status !== "Cancelled").length
      out.push(`${lineLabel(worst.c)} is the risk: ${Math.round(worst.ratio * 100)}% spent` +
        (left > 0 ? ` with ${left} milestone${left === 1 ? "" : "s"} left.` : "."))
    }
  }

  if (runway.kind === "runway" && runway.shortfall > 0 && runway.shortfallMonth) {
    out.push(`Cash runs short by ${fmt(runway.shortfall)} in ${monthName(runway.shortfallMonth)}.`)
  }
  if (!o.isApproved) out.push("This budget is not approved yet.")
  return out
}

/** A budget's lines scaled for a bigger or smaller job: quantities scale, unit prices stay. */
export function scaleBudgetLines<L extends { category: BudgetCategory; planned: number; items: { quantity?: number | null; unitPrice?: number | null; amount: number }[] }>(
  lines: L[], factor: number,
): L[] {
  if (factor === 1) return lines
  return lines.map((l) => {
    const items = l.items.map((i) => {
      if (i.quantity != null && i.unitPrice != null) {
        const quantity = round2(Number(i.quantity) * factor)
        return { ...i, quantity, amount: round2(quantity * Number(i.unitPrice)) }
      }
      return { ...i, amount: round2(Number(i.amount) * factor) }
    })
    const planned = items.length ? round2(items.reduce((s, i) => s + i.amount, 0)) : round2(Number(l.planned) * factor)
    return { ...l, items, planned }
  })
}

/** "Labour usually runs 18% over on your finished projects (3 projects)." */
export function historyAdvice(h: { category: BudgetCategory; projects: number; ratio: number }): { text: string; factor: number } {
  const pct = Math.round(Math.abs(h.ratio - 1) * 100)
  const n = `${h.projects} finished project${h.projects === 1 ? "" : "s"}`
  if (pct < 2) return { text: `${lineLabel(h.category)} usually comes in on budget (${n}).`, factor: 1 }
  return {
    text: `${lineLabel(h.category)} usually runs ${pct}% ${h.ratio > 1 ? "over" : "under"} budget on your ${n}.`,
    factor: h.ratio,
  }
}
