import { describe, expect, it } from "vitest"
import { adjustmentGroup, movementLabel, runningBalances, signedValue } from "./stock-report-math"

describe("adjustmentGroup", () => {
  it("groups the reasons people actually type", () => {
    expect(adjustmentGroup("Theft")).toBe("Theft")
    expect(adjustmentGroup("[Damage] Spoiled")).toBe("Damage & expiry")
    expect(adjustmentGroup("[Damage] Batch 23A116 (expiry 2029-04-06)")).toBe("Damage & expiry")
    expect(adjustmentGroup("Stocktake correction")).toBe("Stock count difference")
    expect(adjustmentGroup("Physical stock count surplus")).toBe("Stock count difference")
    expect(adjustmentGroup("Found inventory")).toBe("Found stock")
    expect(adjustmentGroup("Opening stock")).toBe("Opening stock")
    expect(adjustmentGroup("Restocking")).toBe("Restocking")
    expect(adjustmentGroup("TEST")).toBe("Other")
    expect(adjustmentGroup(null)).toBe("Other")
  })
  it("treats a reversal as an undone entry, whatever the original said", () => {
    expect(adjustmentGroup("Reversal of ADJ-00342: Entered by mistake")).toBe("Entry undone")
    expect(adjustmentGroup("Reversal of ADJ-00127: Testing")).toBe("Entry undone")
  })
})

describe("signedValue", () => {
  it("takes the sign from the quantity (the ledger stores cost positive)", () => {
    expect(signedValue({ quantity: -6, unitCost: 2000, totalCostValue: 12000 })).toBe(-12000)
    expect(signedValue({ quantity: 5, unitCost: 10, totalCostValue: 50 })).toBe(50)
    expect(signedValue({ quantity: -2, unitCost: 10, totalCostValue: null })).toBe(-20)
  })
})

describe("runningBalances", () => {
  const m = (id: number, productId: number, date: string, quantity: number) => ({ id, productId, date, quantity })
  it("opens each product with everything before the period and runs on from there", () => {
    const r = runningBalances([
      m(3, 1, "2026-02-01T10:00:00", -4),
      m(1, 1, "2026-01-05T09:00:00", 10),
      m(2, 2, "2026-01-10T09:00:00", 7),
      m(4, 1, "2026-02-01T10:00:00", 1),
    ], "2026-02-01")
    expect(r.opening.get(1)).toBe(10)
    expect(r.opening.get(2)).toBe(7)          // no movement in the period, still opens
    expect(r.inPeriod.map((x) => x.id)).toEqual([3, 4])  // same time: older id first
    expect(r.balances.get(3)).toBe(6)
    expect(r.balances.get(4)).toBe(7)
  })
  it("labels movement types in plain words", () => {
    expect(movementLabel("SaleOut")).toBe("Sold")
    expect(movementLabel("SomethingNew")).toBe("Something New")
  })
})
