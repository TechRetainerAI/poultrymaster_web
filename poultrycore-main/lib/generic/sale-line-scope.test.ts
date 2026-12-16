import { describe, expect, it } from "vitest"
import { available, heldElsewhere, lineScope, shortages } from "./sale-line-scope"

const H = [
  { scopeKind: "General", projectId: null, quantity: 5 },
  { scopeKind: "Unassigned", projectId: null, quantity: 2 },
  { scopeKind: "Project", projectId: 1, quantity: 6 },
  { scopeKind: "Project", projectId: 2, quantity: 10 },
]

describe("608 sale line scope", () => {
  it("reads a line's scope", () => {
    expect(lineScope(null, 1)).toEqual({ kind: "Project", projectId: 1 })
    expect(lineScope(null, null)).toEqual({ kind: "General" })
    expect(lineScope([], 1)).toEqual({ kind: "General" })
    expect(lineScope([{ projectId: 2, share: 1 }], 1)).toEqual({ kind: "Project", projectId: 2 })
    expect(lineScope([{ projectId: 2, share: 0.5 }, { projectId: 1, share: 0.5 }], null)).toEqual({ kind: "Split" })
  })
  it("General can use Unassigned but never a project's stock", () => {
    expect(available(H, { kind: "General" })).toBe(7)
    expect(available(H, { kind: "Project", projectId: 1 })).toBe(6)
  })
  it("adds lines of the same item and project together (4 + 4 against 6)", () => {
    const s = shortages([
      { index: 0, productId: 9, scope: { kind: "Project", projectId: 1 }, baseQuantity: 4 },
      { index: 1, productId: 9, scope: { kind: "Project", projectId: 1 }, baseQuantity: 4 },
      { index: 2, productId: 9, scope: { kind: "Project", projectId: 2 }, baseQuantity: 4 },
    ], () => H)
    expect(s).toEqual([{ productId: 9, scope: { kind: "Project", projectId: 1 }, needed: 8, available: 6, lines: [0, 1] }])
  })
})

describe("heldElsewhere (678)", () => {
  it("a General line with no General stock points at the projects holding it, most first", () => {
    const h = [
      { scopeKind: "Project", projectId: 3, quantity: 5, scope: "Contract 3" },
      { scopeKind: "Project", projectId: 1, quantity: 1, scope: "First Contract" },
    ]
    expect(heldElsewhere(h, { kind: "General" })).toEqual([
      { scope: { kind: "Project", projectId: 3 }, quantity: 5, label: "Contract 3" },
      { scope: { kind: "Project", projectId: 1 }, quantity: 1, label: "First Contract" },
    ])
  })
  it("a project line lists General (with Unassigned) and other projects, never itself", () => {
    const got = heldElsewhere(H, { kind: "Project", projectId: 1 })
    expect(got.map((g) => [g.scope, g.quantity])).toEqual([
      [{ kind: "Project", projectId: 2 }, 10],
      [{ kind: "General" }, 7],
    ])
  })
})
