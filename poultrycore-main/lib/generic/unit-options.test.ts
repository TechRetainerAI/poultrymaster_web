import { describe, expect, it } from "vitest"
import { unitNameOptions } from "./unit-options"

const saved = (unitName: string, isActive = true) => ({ unitName, isActive })

describe("unitNameOptions", () => {
  it("offers the general list when the company has saved no units", () => {
    expect(unitNameOptions([])).toContain("Piece")
  })

  it("lists saved units first and does not repeat them in another case", () => {
    const o = unitNameOptions([saved("piece"), saved("tin")])
    expect(o.slice(0, 2)).toEqual(["piece", "tin"])
    expect(o.filter((u) => u.toLowerCase() === "piece")).toHaveLength(1)
  })

  it("keeps the current value exactly as saved, even when it is not listed", () => {
    expect(unitNameOptions([saved("piece")], "PIECE")[0]).toBe("PIECE")
    expect(unitNameOptions([], "barrel")[0]).toBe("barrel")
  })

  it("leaves out switched-off units", () => {
    expect(unitNameOptions([saved("tin", false)])).not.toContain("tin")
  })
})
