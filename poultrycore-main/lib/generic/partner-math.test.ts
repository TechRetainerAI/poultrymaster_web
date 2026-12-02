import { describe, it, expect } from "vitest"
import {
  agreementProblems, filterFromScope, parseRatio, scopeFromFilter, splitByUnits, unitsToPercents,
} from "./partner-math"

describe("partner scope <-> project filter", () => {
  it("round-trips all / general / one project", () => {
    expect(scopeFromFilter({ kind: "all" })).toBe("all")
    expect(scopeFromFilter({ kind: "general" })).toBe("general")
    expect(scopeFromFilter({ kind: "projects", ids: [7] })).toBe("7")
    expect(filterFromScope("7")).toEqual({ kind: "projects", ids: [7] })
    expect(filterFromScope("general")).toEqual({ kind: "general" })
    expect(filterFromScope(undefined)).toEqual({ kind: "all" })
    expect(filterFromScope("nonsense")).toEqual({ kind: "all" })
  })
})

describe("ratios", () => {
  it("parses custom ratios", () => {
    expect(parseRatio("3:2")).toEqual([3, 2])
    expect(parseRatio("5:3:2")).toEqual([5, 3, 2])
    expect(parseRatio("2:1:1")).toEqual([2, 1, 1])
    expect(parseRatio("3")).toBeNull()
    expect(parseRatio("a:b")).toBeNull()
    expect(parseRatio("0:0")).toBeNull()
  })
  it("converts units to percents", () => {
    expect(unitsToPercents([5, 3, 2])).toEqual([50, 30, 20])
    expect(unitsToPercents([100000, 60000, 40000])).toEqual([50, 30, 20])
    expect(unitsToPercents([1, 1, 1])).toEqual([33.3333, 33.3333, 33.3333])
    expect(unitsToPercents([0, 0])).toEqual([0, 0])
  })
})

describe("agreement validation (mirrors the server)", () => {
  const fixed = (p: number[], o?: number[]) => p.map((u, i) => ({ partnerId: i + 1, profitUnits: u, lossUnits: u, ownershipPct: o?.[i] ?? null }))
  it("fixed shares must total 100", () => {
    expect(agreementProblems("Fixed", "Company", fixed([50, 30, 20]))).toEqual([])
    expect(agreementProblems("Fixed", "Company", fixed([50, 30]))[0]).toMatch(/80%/)
  })
  it("ownership is independent of profit share but must total 100 when given", () => {
    expect(agreementProblems("Fixed", "Company", fixed([50, 30, 20], [60, 30, 10]))).toEqual([])
    expect(agreementProblems("Fixed", "Company", fixed([50, 30, 20], [60, 30, 5]))[0]).toMatch(/Ownership/)
    // a project agreement ignores company ownership
    expect(agreementProblems("Fixed", "Project", fixed([60, 40], [10, 10]))).toEqual([])
  })
  it("rejects a duplicate partner and an empty agreement", () => {
    expect(agreementProblems("Ratio", "Company", [{ partnerId: 1, profitUnits: 1 }, { partnerId: 1, profitUnits: 1 }])).toContain("A partner appears twice.")
    expect(agreementProblems("Ratio", "Company", [])).toContain("Add at least one partner.")
  })
  it("contribution method needs its basis", () => {
    expect(agreementProblems("Contribution", "Company", [{ partnerId: 1 }])).toContain("Choose what the ratio is calculated from.")
    expect(agreementProblems("Contribution", "Company", [{ partnerId: 1 }], "AgreedCapital")).toContain("Enter the agreed capital for every partner.")
  })
})

describe("cent-exact split (same rule as fngenericpartner_split)", () => {
  it("splits the spec example exactly", () => {
    expect(splitByUnits(120000, [{ partnerId: 1, units: 50 }, { partnerId: 2, units: 30 }, { partnerId: 3, units: 20 }]))
      .toEqual([{ partnerId: 1, amount: 60000 }, { partnerId: 2, amount: 36000 }, { partnerId: 3, amount: 24000 }])
  })
  it("gives the rounding remainder to the largest share, lowest id on a tie", () => {
    const r = splitByUnits(100, [{ partnerId: 1, units: 1 }, { partnerId: 2, units: 1 }, { partnerId: 3, units: 1 }])
    expect(r).toEqual([{ partnerId: 1, amount: 33.34 }, { partnerId: 2, amount: 33.33 }, { partnerId: 3, amount: 33.33 }])
    expect(r.reduce((s, x) => s + x.amount, 0)).toBeCloseTo(100, 10)
  })
  it("splits losses the same way and skips zero shares", () => {
    const r = splitByUnits(-30000, [{ partnerId: 1, units: 50 }, { partnerId: 2, units: 30 }, { partnerId: 3, units: 20 }, { partnerId: 4, units: 0 }])
    expect(r).toEqual([{ partnerId: 1, amount: -15000 }, { partnerId: 2, amount: -9000 }, { partnerId: 3, amount: -6000 }])
  })
})
