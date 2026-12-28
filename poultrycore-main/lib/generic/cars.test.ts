import { describe, expect, it } from "vitest"
import {
  buildInstalments, commissionFor, consignPayoutFor, ghanaCardProblem, importWarnings, instalmentState,
  cleanVin, distinctText, lineTax, localBuyWarnings, nextStage, paidAtSale, productNameFor, sameText, splitCost, toCedis, vinProblem,
} from "./cars"

describe("tester fixes (735)", () => {
  it("reads the same chassis number however it was written", () => {
    for (const s of ["VIN JTDBR32E720012345", "vin: jtdbr32e720012345", "Chassis No. JTDBR32E720012345", " JTDBR32E720012345 "]) expect(cleanVin(s)).toBe("JTDBR32E720012345")
    expect(cleanVin("sv30-0169266")).toBe("SV30-0169266")
    expect(cleanVin("VIN12345")).toBe("VIN12345")
    expect(vinProblem("VIN JTDBR32E720012345")).toBeNull()
  })
  it("rounds the tax on each car's line, inside or on top of the price", () => {
    expect(lineTax(30000, 15, true) + lineTax(30000, 15, true)).toBeCloseTo(7826.08, 6)
    expect(lineTax(30000, 15, false)).toBe(4500)
    expect(lineTax(30000, 0, false)).toBe(0)
  })
  it("does not count the money paid at the sale as an instalment", () => {
    const rows = buildInstalments(20000, 6, "2027-01-24")
    expect(rows[0].amount).toBe(3333.33)
    expect(instalmentState(rows, 10000, paidAtSale({ upfrontPaid: 10000, deposit: 0 }), "2026-12-24").every((r) => r.state === "Due")).toBe(true)
    expect(paidAtSale({ deposit: 500 })).toBe(500)
  })
  it("moves a car one stage on", () => {
    expect(nextStage("InTransit")).toBe("AtPort")
    expect(nextStage("Clearing")).toBe("Received")
    expect(nextStage("Available")).toBe("Available")
  })
})

describe("splitCost", () => {
  it("splits equally and the cents add up", () => {
    const s = splitCost(100, [1, 1, 1])
    expect(s).toEqual([33.34, 33.33, 33.33])
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 10)
  })
  it("splits by weight", () => {
    expect(splitCost(1000, [100000, 300000])).toEqual([250, 750])
  })
  it("falls back to equal when no weights", () => {
    expect(splitCost(10, [0, 0])).toEqual([5, 5])
  })
})

describe("instalments", () => {
  it("builds monthly rows that add up, clamping the day to the month", () => {
    const r = buildInstalments(1000, 3, "2027-01-31")
    expect(r.map((x) => x.dueDate)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"])
    expect(r.reduce((a, b) => a + b.amount, 0)).toBeCloseTo(1000, 10)
    expect(r[2].amount).toBe(333.34)
  })
  it("marks paid / part paid / overdue after the upfront money", () => {
    const rows = [
      { dueNo: 1, dueDate: "2027-01-01", amount: 100 },
      { dueNo: 2, dueDate: "2027-02-01", amount: 100 },
      { dueNo: 3, dueDate: "2027-03-01", amount: 100 },
    ]
    const s = instalmentState(rows, 650, 500, "2027-02-15")
    expect(s.map((x) => x.state)).toEqual(["Paid", "Overdue", "Due"])
    expect(s[1].paid).toBe(50)
  })
})

describe("warnings", () => {
  const today = new Date("2026-12-02")
  it("flags over-age and the 15-year bar for imports only", () => {
    expect(importWarnings({ yearMade: 2014, acquisition: "Import", condition: "ForeignUsed" }, today)[0]).toMatch(/over-age/)
    expect(importWarnings({ yearMade: 2009, acquisition: "Import", condition: "ForeignUsed" }, today)[0]).toMatch(/over 15/)
    expect(importWarnings({ yearMade: 2009, acquisition: "LocalPurchase", condition: "GhanaUsed" }, today)).toEqual([])
    expect(importWarnings({ yearMade: 2022, steering: "RHD", acquisition: "Import", condition: "ForeignUsed" }, today)[0]).toMatch(/Right-hand/)
  })
  it("asks for papers and duty check on a local buy", () => {
    const w = localBuyWarnings({ acquisition: "LocalPurchase", condition: "GhanaUsed" })
    expect(w.length).toBe(4)
    expect(localBuyWarnings({ acquisition: "LocalPurchase", condition: "GhanaUsed", customsVerified: true, hasVrc: true, hasTitle: true, ownerGhanaCard: "GHA-1" })).toEqual([])
  })
})

describe("small rules", () => {
  it("checks VINs", () => {
    expect(vinProblem("JTDBR32E330012345")).toBeNull()
    expect(vinProblem("JTDBR32E33O012345")).toMatch(/I, O or Q/)
    expect(vinProblem("ab")).toMatch(/Enter/)
  })
  it("checks Ghana Card PINs", () => {
    expect(ghanaCardProblem("GHA-123456789-0")).toBeNull()
    expect(ghanaCardProblem("gha1234567890")).toBeNull()
    expect(ghanaCardProblem("123")).toMatch(/GHA-/)
    expect(ghanaCardProblem("")).toBeNull()
  })
  it("computes commission, payout and cedis", () => {
    expect(commissionFor("Percent", 2, 150000)).toBe(3000)
    expect(commissionFor("Flat", 1500, 150000)).toBe(1500)
    expect(commissionFor(null, 5, 1)).toBe(0)
    expect(consignPayoutFor({ consignCommissionPct: 10 }, 80000)).toBe(72000)
    expect(consignPayoutFor({ consignOwnerPrice: 70000, consignCommissionPct: 10 }, 80000)).toBe(70000)
    expect(toCedis(8500, 15.25)).toBe(129625)
  })
  it("names the product with the VIN tail", () => {
    expect(productNameFor({ yearMade: 2018, make: "Toyota", model: "Corolla", vin: "jtd br32e3 30012345" })).toBe("2018 Toyota Corolla · 012345")
  })
})

describe("distinctText", () => {
  it("lists KIA, Kia and \"kia \" once, in the spelling used most", () => {
    expect(distinctText(["Kia", "KIA", "Kia", "kia ", null, "", "Ford"])).toEqual(["Ford", "Kia"])
    expect(sameText(" LE", "le")).toBe(true)
  })
})
