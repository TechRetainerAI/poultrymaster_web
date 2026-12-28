import { beforeEach, describe, expect, it, vi } from "vitest"

// These run without a browser, so the little of it that is used is made here.
class Box { m = new Map<string, string>(); full = false
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { if (this.full) throw new Error("full"); this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) } }
let session: Box, place: { pathname: string; search: string; assign: ReturnType<typeof vi.fn> }
const load = async () => { vi.resetModules(); return import("./form-return") }
const KEPT = { farm: "f1", path: "/tickets?x=1", label: "ticket", parts: { "page:adding": true, ticket: { subject: "Down" } } }

beforeEach(() => {
  session = new Box(); const local = new Box(); local.setItem("farmId", "f1")
  place = { pathname: "/customers", search: "", assign: vi.fn() }
  vi.stubGlobal("sessionStorage", session); vi.stubGlobal("localStorage", local); vi.stubGlobal("window", { location: place })
})

describe("back to the form", () => {
  it("is named after the form, not after the page that opened it", async () => {
    const { formLabel } = await load()
    expect(formLabel(["page:adding", "note", "ticket"])).toBe("ticket")
    expect(formLabel(["page:adding"])).toBe("form")
  })
  it("goes back to the page and gives each part out once, only there", async () => {
    session.setItem("kept-forms", JSON.stringify([KEPT]))
    const { returnToForm, takeBack } = await load(), push = vi.fn()
    returnToForm(push)
    expect(push).toHaveBeenCalledWith("/tickets?x=1")
    expect(takeBack("ticket")).toBeNull()
    Object.assign(place, { pathname: "/tickets", search: "?x=1" })
    expect(takeBack("ticket")).toEqual({ value: { subject: "Down" } })
    expect(takeBack("ticket")).toBeNull()
    expect(takeBack("page:adding")).toEqual({ value: true })
    expect(session.m.size).toBe(0)
  })
  it("still has it after a refresh on the way", async () => {
    session.setItem("kept-forms", JSON.stringify([KEPT]))
    const a = await load(); a.returnToForm(vi.fn())
    const b = await load(); Object.assign(place, { pathname: "/tickets", search: "?x=1" })
    expect(b.takeBack("ticket")).toEqual({ value: { subject: "Down" } })
  })
  it("never shows a form of another company", async () => {
    session.setItem("kept-forms", JSON.stringify([{ ...KEPT, farm: "f2" }]))
    const { returnToForm } = await load(), push = vi.fn()
    returnToForm(push)
    expect(push).not.toHaveBeenCalled()
    expect(session.getItem("kept-forms")).toContain("f2")
  })
  it("loads the page again when it is the page we are on", async () => {
    const { leaveFor } = await load(), push = vi.fn()
    expect(leaveFor("/customers?edit=3", push)).toBe(true)
    expect(place.assign).toHaveBeenCalledWith("/customers?edit=3")
    expect(push).not.toHaveBeenCalled()
  })
})
