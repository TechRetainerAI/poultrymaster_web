import { describe, expect, it } from "vitest"
import type { ProjectBudgetOverview } from "@/lib/api/generic-projects"
import { budgetWarnings, cashRunway, forecastAtCompletion } from "./budget-intelligence"

const fmt = (n: number) => n.toFixed(0)

type Line = { category: string; planned: number | null; committed?: number; cash?: number }
function overview(p: {
  lines: Line[]
  spreadBy?: "None" | "Milestone" | "Month"
  spread?: Record<string, { milestoneId?: number; month?: string; amount: number }[]>
  milestones?: ProjectBudgetOverview["milestones"]
  start?: string; end?: string
  cash?: ProjectBudgetOverview["cash"]
  recent?: ProjectBudgetOverview["recentCommitted"]
}): ProjectBudgetOverview {
  return {
    version: 1, lines: p.lines.map((l) => ({
      category: l.category as any, planned: l.planned, committed: l.committed ?? 0, cash: l.cash ?? 0, recognised: 0,
      varianceCommitted: null, varianceCash: null, varianceRecognised: null,
    })),
    alerts: [], versions: [], isApproved: true, status: "Approved",
    basis: {
      version: 1, status: "Approved", spreadBy: p.spreadBy ?? "None",
      lines: p.lines.map((l) => ({ category: l.category as any, planned: l.planned ?? 0, items: [], spread: (p.spread?.[l.category] ?? []) as any })),
    },
    open: null, canApprove: false,
    project: { startDate: p.start ?? null, expectedEndDate: p.end ?? null, kind: "Contract" },
    milestones: p.milestones ?? [], cash: p.cash, recentCommitted: p.recent ?? [],
  }
}

describe("forecastAtCompletion", () => {
  it("uses milestones: half the planned work done and 60k spent forecasts 120k", () => {
    const o = overview({
      lines: [{ category: "Materials", planned: 100000, committed: 60000 }],
      spreadBy: "Milestone",
      spread: { Materials: [{ milestoneId: 1, amount: 50000 }, { milestoneId: 2, amount: 50000 }] },
      milestones: [
        { milestoneId: 1, name: "Foundation", status: "Completed", plannedDate: "2026-11-01" },
        { milestoneId: 2, name: "Roof", status: "Planned", plannedDate: "2027-01-01" },
      ],
    })
    const f = forecastAtCompletion(o, "2026-12-15")
    expect(f.kind).toBe("forecast")
    if (f.kind !== "forecast") return
    expect(f.method).toBe("milestones")
    expect(f.complete).toBe(0.5)
    expect(f.atCompletion).toBe(120000)
    expect(f.overBy).toBe(20000)
  })

  it("counts an in-progress milestone as half done", () => {
    const o = overview({
      lines: [{ category: "Labor", planned: 1000, committed: 250 }],
      spreadBy: "Milestone",
      spread: { Labor: [{ milestoneId: 1, amount: 1000 }] },
      milestones: [{ milestoneId: 1, name: "All", status: "InProgress", plannedDate: "2027-01-01" }],
    })
    const f = forecastAtCompletion(o, "2026-12-15")
    expect(f.kind === "forecast" && f.atCompletion).toBe(500)
  })

  it("falls back to time passed when no milestone is done", () => {
    const o = overview({ lines: [{ category: "Materials", planned: 1000, committed: 300 }], start: "2026-01-01", end: "2026-12-31" })
    const f = forecastAtCompletion(o, "2026-07-02") // half the year
    expect(f.kind).toBe("forecast")
    if (f.kind !== "forecast") return
    expect(f.method).toBe("time")
    expect(f.atCompletion).toBeGreaterThan(590)
    expect(f.atCompletion).toBeLessThan(610)
  })

  it("is too early under 10% of the time with nothing done", () => {
    const o = overview({ lines: [{ category: "Materials", planned: 1000, committed: 50 }], start: "2026-01-01", end: "2026-12-31" })
    expect(forecastAtCompletion(o, "2026-01-20").kind).toBe("none")
  })

  it("needs a cost budget and some spending", () => {
    expect(forecastAtCompletion(overview({ lines: [{ category: "Revenue", planned: 5000 }] }), "2026-12-15").kind).toBe("none")
    expect(forecastAtCompletion(overview({ lines: [{ category: "Materials", planned: 5000 }] }), "2026-12-15").kind).toBe("none")
  })

  it("after the expected end the forecast is what was spent", () => {
    const o = overview({ lines: [{ category: "Materials", planned: 1000, committed: 900 }], start: "2026-01-01", end: "2026-06-30" })
    const f = forecastAtCompletion(o, "2026-12-15")
    expect(f.kind === "forecast" && f.atCompletion).toBe(900)
  })
})

describe("budgetWarnings", () => {
  const today = "2026-12-15"

  it("flags a forecast over budget, serious above 5%", () => {
    const o = overview({ lines: [{ category: "Materials", planned: 100, committed: 60 }], start: "2026-01-01", end: "2026-12-31" })
    const f = forecastAtCompletion(o, "2026-07-02")
    const w = budgetWarnings(o, f, "2026-07-02", fmt)
    expect(w.find((x) => x.key === "forecast")?.level).toBe("serious")
  })

  it("flags a line 80%+ spent while the project is under half done", () => {
    const o = overview({ lines: [{ category: "Transport", planned: 100, committed: 85 }, { category: "Materials", planned: 1000, committed: 100 }],
      start: "2026-01-01", end: "2026-12-31" })
    const w = budgetWarnings(o, forecastAtCompletion(o, "2026-04-01"), "2026-04-01", fmt)
    expect(w.some((x) => x.key === "early-Transport")).toBe(true)
    expect(w.some((x) => x.key === "early-Materials")).toBe(false)
  })

  it("flags contingency being used by overspend", () => {
    const o = overview({ lines: [{ category: "Materials", planned: 100, committed: 180 }, { category: "Contingency", planned: 100 }] })
    const w = budgetWarnings(o, { kind: "none", reason: "" }, today, fmt)
    expect(w.find((x) => x.key === "contingency")?.title).toMatch(/80% used/)
  })

  it("flags money out ahead of money in when revenue is planned", () => {
    const o = overview({ lines: [{ category: "Revenue", planned: 500 }, { category: "Materials", planned: 100 }],
      cash: { balance: -50, moneyIn: 0, moneyOut: 50 } })
    expect(budgetWarnings(o, { kind: "none", reason: "" }, today, fmt).some((x) => x.key === "cash")).toBe(true)
  })

  it("flags one recent transaction taking over 30% of what was left", () => {
    // Budget 1000; 400 committed before; then a 250 purchase = 41% of the 600 left.
    const o = overview({
      lines: [{ category: "Materials", planned: 1000, committed: 650 }],
      recent: [{ day: "2026-12-10", category: "Materials", amount: 250, sourceType: "purchase", sourceId: 9, description: "Cement" }],
    })
    const w = budgetWarnings(o, { kind: "none", reason: "" }, today, fmt)
    expect(w.find((x) => x.key === "big-purchase-9")?.title).toMatch(/42% of what was left for Materials/)
  })

  it("ignores old transactions and small ones", () => {
    const o = overview({
      lines: [{ category: "Materials", planned: 1000, committed: 650 }],
      recent: [
        { day: "2026-10-01", category: "Materials", amount: 250, sourceType: "purchase", sourceId: 1 },
        { day: "2026-12-10", category: "Materials", amount: 50, sourceType: "purchase", sourceId: 2 },
      ],
    })
    expect(budgetWarnings(o, { kind: "none", reason: "" }, today, fmt).filter((x) => x.key.startsWith("big"))).toHaveLength(0)
  })

  it("flags spending more than 10% ahead of the plan to date", () => {
    const o = overview({
      lines: [{ category: "Materials", planned: 1000, committed: 600 }],
      spreadBy: "Month", spread: { Materials: [{ month: "2026-11", amount: 300 }, { month: "2027-01", amount: 700 }] },
    })
    expect(budgetWarnings(o, { kind: "none", reason: "" }, today, fmt).find((x) => x.key === "ahead")?.title).toMatch(/100% ahead/)
  })
})

describe("cashRunway", () => {
  it("finds the first month the money runs out and how much is needed", () => {
    const o = overview({
      lines: [{ category: "Materials", planned: 1000, cash: 0 }],
      spreadBy: "Month", spread: { Materials: [{ month: "2026-12", amount: 300 }, { month: "2027-01", amount: 700 }] },
      milestones: [{ milestoneId: 1, name: "Bill 1", status: "Planned", plannedDate: "2027-02-10", amount: 900 }],
      cash: { balance: 500, moneyIn: 500, moneyOut: 0 },
    })
    const r = cashRunway(o, "2026-12-15")
    expect(r.kind).toBe("runway")
    if (r.kind !== "runway") return
    expect(r.months.map((m) => m.balance)).toEqual([200, -500, 400])
    expect(r.shortfall).toBe(500)
    expect(r.shortfallMonth).toBe("2027-01")
    expect(r.endBalance).toBe(400)
  })

  it("puts planned spending from past months that is not paid yet into this month", () => {
    const o = overview({
      lines: [{ category: "Materials", planned: 1000, cash: 100 }],
      spreadBy: "Month", spread: { Materials: [{ month: "2026-10", amount: 600 }, { month: "2027-01", amount: 400 }] },
      cash: { balance: 1000, moneyIn: 1100, moneyOut: 100 },
    })
    const r = cashRunway(o, "2026-12-15")
    expect(r.kind === "runway" && r.months[0]).toEqual({ month: "2026-12", out: 500, in: 0, balance: 500 })
    expect(r.kind === "runway" && r.shortfall).toBe(0)
  })

  it("needs a spread budget", () => {
    const o = overview({ lines: [{ category: "Materials", planned: 1000 }], cash: { balance: 0, moneyIn: 0, moneyOut: 0 } })
    expect(cashRunway(o, "2026-12-15").kind).toBe("none")
  })
})

import { historyAdvice, scaleBudgetLines, summarizeBudget, type Runway } from "./budget-intelligence"

describe("summarizeBudget", () => {
  const none = { kind: "none", reason: "" } as const

  it("says on track with the share committed", () => {
    const o = overview({ lines: [{ category: "Materials", planned: 1000, committed: 400 }] })
    expect(summarizeBudget(o, none, [], none, fmt)).toEqual(["On track overall: 400 of 1000 committed (40%)."])
  })

  it("leads with the forecast when heading over, then names the riskiest line and the cash gap", () => {
    const o = overview({
      lines: [{ category: "Materials", planned: 1000, committed: 500 }, { category: "Transport", planned: 100, committed: 92 }],
      milestones: [
        { milestoneId: 1, name: "A", status: "Completed" }, { milestoneId: 2, name: "B", status: "Planned" },
        { milestoneId: 3, name: "C", status: "InProgress" },
      ],
    })
    const f = { kind: "forecast", atCompletion: 1300, budget: 1100, spent: 592, overBy: 200, complete: 0.45, method: "time", explanation: "" } as const
    const runway: Runway = { kind: "runway", start: 0, months: [], shortfall: 60, shortfallMonth: "2027-03", endBalance: -60 }
    expect(summarizeBudget(o, f, [], runway, fmt)).toEqual([
      "Heading over budget: likely to finish at 1300, 200 more than planned.",
      "Transport is the risk: 92% spent with 2 milestones left.",
      "Cash runs short by 60 in Mar 2027.",
    ])
  })

  it("names a line already over, and notes an unapproved budget", () => {
    const o = { ...overview({ lines: [{ category: "Labor", planned: 100, committed: 130 }] }), isApproved: false }
    const s = summarizeBudget(o, none, [], none, fmt)
    expect(s).toContain("Labour is already 30 over its budget.")
    expect(s[s.length - 1]).toBe("This budget is not approved yet.")
  })

  it("is empty without a cost budget", () => {
    expect(summarizeBudget(overview({ lines: [{ category: "Revenue", planned: 10 }] }), none, [], none, fmt)).toEqual([])
  })
})

describe("scaleBudgetLines", () => {
  it("scales quantities, keeps unit prices, and re-totals", () => {
    const [l] = scaleBudgetLines([{ category: "Materials", planned: 1900, items: [
      { quantity: 10, unitPrice: 95, amount: 950 }, { amount: 950 },
    ] }], 1.2)
    expect(l.items[0]).toEqual({ quantity: 12, unitPrice: 95, amount: 1140 })
    expect(l.items[1].amount).toBe(1140)
    expect(l.planned).toBe(2280)
  })
  it("scales a line with no items", () => {
    expect(scaleBudgetLines([{ category: "Labor", planned: 500, items: [] }], 0.5)[0].planned).toBe(250)
  })
})

describe("historyAdvice", () => {
  it("words over, under and on budget", () => {
    expect(historyAdvice({ category: "Labor", projects: 3, ratio: 1.18 }).text).toBe("Labour usually runs 18% over budget on your 3 finished projects.")
    expect(historyAdvice({ category: "Materials", projects: 1, ratio: 0.9 }).text).toBe("Materials usually runs 10% under budget on your 1 finished project.")
    expect(historyAdvice({ category: "Transport", projects: 2, ratio: 1.01 }).factor).toBe(1)
  })
})
