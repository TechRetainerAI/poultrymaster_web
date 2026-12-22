import { describe, expect, it } from "vitest"
import { getReadOnlySnapshot, isChangeKey, isWriteRoute, publishReadOnly, subscribeReadOnly, withReadOnly } from "./read-only"

describe("read-only (734_Enock)", () => {
  it("treats only view keys as looking", () => {
    expect(isChangeKey("generic.sales.view")).toBe(false)
    expect(isChangeKey("poultry.dashboard-financials.view")).toBe(false)
    for (const a of ["create", "edit", "delete", "approve", "reverse", "export"]) {
      expect(isChangeKey(`generic.sales.${a}`)).toBe(true)
    }
    expect(isChangeKey("nodots")).toBe(false)
  })

  it("leaves can untouched when not read-only", () => {
    const can = (k: string) => k === "generic.sales.create"
    expect(withReadOnly(can, false)).toBe(can)
  })

  it("keeps views the person holds and drops every change and export", () => {
    const held = new Set(["generic.sales.view", "generic.sales.create", "generic.sales.export", "generic.cash.approve"])
    const can = withReadOnly((k: string) => held.has(k), true)
    expect(can("generic.sales.view")).toBe(true)
    expect(can("generic.sales.create")).toBe(false)
    expect(can("generic.sales.export")).toBe(false)
    expect(can("generic.cash.approve")).toBe(false)
    // read-only never ADDS a page
    expect(can("generic.expenses.view")).toBe(false)
  })

  it("knows the add and change forms by their route", () => {
    expect(isWriteRoute("/generic-sales/new")).toBe(true)
    expect(isWriteRoute("/generic-expenses/123/edit")).toBe(true)
    expect(isWriteRoute("/generic-projects/create?x=1")).toBe(true)
    expect(isWriteRoute("/generic-sales")).toBe(false)
    expect(isWriteRoute("/generic-expenses/123")).toBe(false)
    expect(isWriteRoute("/newsletter")).toBe(false)
  })

  it("shares the answer with light readers", () => {
    let calls = 0
    const off = subscribeReadOnly(() => { calls++ })
    publishReadOnly(true)
    publishReadOnly(true) // unchanged: no second call
    expect(getReadOnlySnapshot()).toBe(true)
    publishReadOnly(false)
    off()
    publishReadOnly(true)
    expect(calls).toBe(2)
    publishReadOnly(false)
  })
})
