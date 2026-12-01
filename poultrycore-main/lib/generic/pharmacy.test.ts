import { describe, expect, it } from "vitest"
import { describeQty, expiryState, packProblems, sellBlockReason, sellUnits, sellableStock } from "./pharmacy"

const amox = {
  baseUnit: "tablet",
  sellingPrice: 1,
  packs: [
    { packName: "Box", unitsPerPack: 100, sellingPrice: 70 },
    { packName: "Strip", unitsPerPack: 10, sellingPrice: 8 },
  ],
}

describe("sellUnits", () => {
  it("lists the base unit first, then packs smallest first, each with its own price", () => {
    expect(sellUnits(amox)).toEqual([
      { unit: "tablet", factor: 1, price: 1 },
      { unit: "Strip", factor: 10, price: 8 },
      { unit: "Box", factor: 100, price: 70 },
    ])
  })
  it("skips a pack without a size and a pack named like the base unit", () => {
    const u = sellUnits({ baseUnit: "tablet", sellingPrice: 1, packs: [
      { packName: "Tablet", unitsPerPack: 1, sellingPrice: 1 },
      { packName: "Card", unitsPerPack: 0, sellingPrice: 5 },
    ] })
    expect(u.map((x) => x.unit)).toEqual(["tablet"])
  })
})

describe("sellBlockReason", () => {
  it("lets a pharmacy sell every class", () => {
    expect(sellBlockReason("Pharmacy", "A")).toBeNull()
    expect(sellBlockReason("Pharmacy", "B")).toBeNull()
    expect(sellBlockReason("Pharmacy", "C")).toBeNull()
  })
  it("lets a chemical shop sell Class C only", () => {
    expect(sellBlockReason("ChemicalShop", "C")).toBeNull()
    expect(sellBlockReason("ChemicalShop", "A")).toMatch(/Class A/)
    expect(sellBlockReason("ChemicalShop", "B")).toMatch(/Class B/)
  })
})

describe("sellableStock", () => {
  it("leaves out stock in expired batches", () => {
    expect(sellableStock({ currentStock: 300, expiredQty: 50 })).toBe(250)
    expect(sellableStock({ currentStock: 10, expiredQty: 50 })).toBe(0)
  })
})

describe("packProblems", () => {
  it("accepts a good list", () => {
    expect(packProblems("tablet", amox.packs)).toEqual([])
  })
  it("names each problem", () => {
    const p = packProblems("tablet", [
      { packName: "tablet", unitsPerPack: 1, sellingPrice: 1 },
      { packName: "Strip", unitsPerPack: 10, sellingPrice: 8 },
      { packName: "strip", unitsPerPack: 0, sellingPrice: -1 },
    ])
    expect(p.join(" | ")).toMatch(/base unit/)
    expect(p.join(" | ")).toMatch(/twice/)
    expect(p.join(" | ")).toMatch(/how many tablet/)
    expect(p.join(" | ")).toMatch(/below zero/)
  })
})

describe("expiryState", () => {
  const today = new Date(2026, 10, 27)
  it("classifies dates against the warning window", () => {
    expect(expiryState("2026-11-26", 90, today)).toBe("expired")
    expect(expiryState("2026-11-27", 90, today)).toBe("soon")
    expect(expiryState("2027-02-25", 90, today)).toBe("soon")
    expect(expiryState("2027-03-01", 90, today)).toBe("ok")
    expect(expiryState(null, 90, today)).toBe("none")
  })
})

describe("describeQty", () => {
  it("breaks base units into packs", () => {
    expect(describeQty(234, sellUnits(amox))).toBe("2 Box + 3 Strip + 4 tablet")
    expect(describeQty(7, sellUnits(amox))).toBe("7 tablet")
    expect(describeQty(0, sellUnits(amox))).toBe("0 tablet")
  })
})

// 538: one expiry per batch number on purchases.
import { batchKey, purchaseBatchProblem, shelfBatches } from "./pharmacy"

describe("shelf batches and purchase batch checks (538)", () => {
  const today = new Date(2026, 10, 30)
  const rows = [
    { genericProductId: 1, batchNumber: "A1", expiryDate: "2031-11-30T00:00:00", quantityRemaining: 60 },
    { genericProductId: 1, batchNumber: "a1 ", expiryDate: "2031-11-30", quantityRemaining: 10 },
    { genericProductId: 1, batchNumber: "B1", expiryDate: "2028-11-30", quantityRemaining: 40 },
    { genericProductId: 1, batchNumber: "OLD", expiryDate: "2026-01-01", quantityRemaining: 3 },
    { genericProductId: 2, batchNumber: "A1", expiryDate: "2030-01-01", quantityRemaining: 9 },
  ]
  const bs = shelfBatches(rows, 1, today)
  it("groups rows of the same batch no. + expiry, latest expiry first", () => {
    expect(bs.map((b) => [b.batchNumber, b.left, b.expired])).toEqual([["A1", 70, false], ["B1", 40, false], ["OLD", 3, true]])
    expect(bs[0].key).toBe(batchKey("A1", "2031-11-30"))
  })
  it("refuses a known batch no. with another expiry", () => {
    expect(purchaseBatchProblem("A1", "2029-01-01", bs, today)).toMatch(/already recorded with expiry 2031-11-30/)
    expect(purchaseBatchProblem("a1", "2031-11-30", bs, today)).toBeNull()
  })
  it("refuses a past or missing date, accepts a new batch", () => {
    expect(purchaseBatchProblem("N1", "2026-11-29", bs, today)).toMatch(/already passed/)
    expect(purchaseBatchProblem("N1", "", bs, today)).toMatch(/expiry date/)
    expect(purchaseBatchProblem("N1", "2027-06-30", bs, today)).toBeNull()
    expect(purchaseBatchProblem("", "2027-06-30", bs, today)).toBeNull()
  })
})

import { safetyNotes } from "./pharmacy"
describe("safety notes for the till (539)", () => {
  it("lists only what was set, with a tone", () => {
    expect(safetyNotes({})).toEqual([])
    expect(safetyNotes({ ageGroup: "AdultsOnly", pregnancy: "Avoid", breastfeeding: "Caution" })).toEqual([
      { text: "Adults only", tone: "warn" },
      { text: "Not in pregnancy", tone: "stop" },
      { text: "Breastfeeding: doctor's advice", tone: "warn" },
    ])
    expect(safetyNotes({ ageGroup: "Everyone", pregnancy: "Safe" })).toEqual([
      { text: "Adults & children", tone: "ok" }, { text: "OK in pregnancy", tone: "ok" },
    ])
  })
})
