import { describe, expect, it } from "vitest"
import { heldInScope } from "./generic-inventory-visibility"
import type { StockByScope } from "./generic-stock-movements"

// Spec 7: 17 laptops -- A 5, B 8, C 3, General 1.
const row: StockByScope = {
  productId: 1, productName: "Laptops", unit: "units", companyStock: 17, onLayers: 17, notOnLayers: 0,
  acquisitionValue: 76500, deferredValue: 40500, unassigned: 0,
  scopes: [
    { scopeKind: "Project", projectId: 1, scope: "Contract A", quantity: 5, acquisitionValue: 22500, deferredValue: 22500, alreadyExpensed: 0, layers: 1 },
    { scopeKind: "Project", projectId: 2, scope: "Contract B", quantity: 8, acquisitionValue: 36000, deferredValue: 0, alreadyExpensed: 36000, layers: 1 },
    { scopeKind: "Project", projectId: 3, scope: "Contract C", quantity: 3, acquisitionValue: 13500, deferredValue: 13500, alreadyExpensed: 0, layers: 1 },
    { scopeKind: "General", projectId: null, scope: "General", quantity: 1, acquisitionValue: 4500, deferredValue: 4500, alreadyExpensed: 0, layers: 1 },
  ],
} as StockByScope

describe("heldInScope (spec 7)", () => {
  it("All projects = the company", () => expect(heldInScope(row, { kind: "all" })).toEqual({ quantity: 17, value: 76500, deferred: 40500 }))
  it("one contract", () => expect(heldInScope(row, { kind: "projects", ids: [2] })).toEqual({ quantity: 8, value: 36000, deferred: 0 }))
  it("General", () => expect(heldInScope(row, { kind: "general" })).toEqual({ quantity: 1, value: 4500, deferred: 4500 }))
  it("an unrelated contract holds nothing", () => expect(heldInScope(row, { kind: "projects", ids: [4] })).toEqual({ quantity: 0, value: 0, deferred: 0 }))
  it("several contracts add up", () => expect(heldInScope(row, { kind: "projects", ids: [1, 3] }).quantity).toBe(8))
  it("an item with no stock records", () => expect(heldInScope(undefined, { kind: "projects", ids: [1] }).quantity).toBe(0))
})
