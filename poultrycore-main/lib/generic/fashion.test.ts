import { describe, expect, it } from "vitest"
import { addDays, missingFor, nextStages, preview, yardsOf } from "./fashion"
import type { FashionCatalog } from "@/lib/api/generic-fashion"

const cat: FashionCatalog = {
  fabrics: [{
    productId: 1, name: "Kente", kind: "Kente", colour: null, widthInches: null, notes: null, imageUrl: null,
    pricePerYard: 100, costPerYard: 60, yardsInStock: 24, minYards: 0, isActive: true,
    units: [{ unit: "Half piece", yards: 6, price: 580 }, { unit: "Piece", yards: 12, price: 1100 }],
  }],
  trims: [{ productId: 2, name: "Zip", unit: "piece", price: 5, inStock: 10, trackInventory: true }],
  styles: [{ serviceId: 3, name: "Kaba & Slit", price: 250, unit: null }],
}

describe("fashion order sums", () => {
  it("prices fabric by its unit, else by the yard", () => {
    const p = preview([
      { lineType: "Fabric", productId: 1, quantity: 1, unit: "Half piece" },
      { lineType: "Fabric", productId: 1, quantity: 2.5 },
      { lineType: "Sewing", serviceId: 3, quantity: 1 },
      { lineType: "Extra", description: "Beading", quantity: 1, unitPrice: 50 },
    ], cat, 30)
    expect(p.subtotal).toBe(580 + 250 + 250 + 50)
    expect(p.total).toBe(1100)
  })

  it("counts the yards a line takes off the roll", () => {
    expect(yardsOf({ lineType: "Fabric", productId: 1, quantity: 2, unit: "Half piece" }, cat)).toBe(12)
    expect(yardsOf({ lineType: "Fabric", productId: 1, quantity: 3.5 }, cat)).toBe(3.5)
  })

  it("never lets the discount go past the total", () => {
    expect(preview([{ lineType: "Sewing", serviceId: 3, quantity: 1 }], cat, 999).total).toBe(0)
  })
})

describe("fashion order rules (same as the server)", () => {
  it("knows what each kind needs", () => {
    expect(missingFor("Sewing", [{ lineType: "Sewing", serviceId: 3, quantity: 1 }], false)).toMatch(/client/)
    expect(missingFor("Sewing", [{ lineType: "Fabric", productId: 1, quantity: 1 }, { lineType: "Sewing", serviceId: 3, quantity: 1 }], true)).toMatch(/own cloth/)
    expect(missingFor("Fabric", [{ lineType: "Fabric", productId: 1, quantity: 1 }], false)).toBeNull()
    expect(missingFor("Combo", [{ lineType: "Sewing", serviceId: 3, quantity: 1 }], true)).toMatch(/fabric/)
  })

  it("moves through the workshop in order", () => {
    expect(nextStages("PendingCut")).toEqual(["Cutting"])
    expect(nextStages("ReadyForFitting")).toContain("Alterations")
    expect(nextStages("Delivered")).toEqual([])
  })

  it("adds days across months", () => {
    expect(addDays("2026-12-25", 14)).toBe("2027-01-08")
  })
})
