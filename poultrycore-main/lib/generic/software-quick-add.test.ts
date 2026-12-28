import { describe, expect, it, vi } from "vitest"
import { customerGaps, hostingGaps, outageProblem, productGaps, QUICK_FORMS, quickProblem, quickStart, resellerGaps, type AddKind } from "./software-quick-add"
import { listsChanged, onListsChanged } from "./software-lists"

const kinds = Object.keys(QUICK_FORMS) as AddKind[]
const start = (k: AddKind) => quickStart(k, "2026-12-28", "2027-01-10")

describe("quick add forms", () => {
  it("asks something needed in every form, and a chosen start is one of the choices", () => {
    for (const k of kinds) {
      const f = QUICK_FORMS[k]
      expect(f.fields.some((x) => x.needed), k).toBe(true)
      for (const x of f.fields) if (x.start) expect(x.options?.map(([o]) => o), `${k}.${x.key}`).toContain(x.start)
      expect(new Set(f.fields.map((x) => x.key)).size, k).toBe(f.fields.length)
    }
  })
  it("has a page to finish the record, except for one-word lists", () => {
    expect(kinds.filter((k) => !QUICK_FORMS[k].complete).sort()).toEqual(["industry", "leadSource", "module", "ticketType"])
    for (const k of kinds.filter((x) => !QUICK_FORMS[x].complete)) expect(QUICK_FORMS[k].fields).toHaveLength(1)
    expect(QUICK_FORMS.contact.complete!("7", { customerId: 3 })).toBe("/generic-software/clients/3?contact=7")
  })
  it("says what is missing, then lets it be saved", () => {
    expect(quickProblem("customer", start("customer"))).toBe("Fill in “Company or customer name”.")
    expect(quickProblem("customer", { ...start("customer"), name: "Ama Ltd" })).toBeNull()
    expect(quickProblem("customer", { ...start("customer"), name: "Ama Ltd", email: "ama@" })).toContain("email")
    expect(quickProblem("staff", { ...start("staff"), firstName: "Ama" })).toContain("Last name")
    expect(quickProblem("plan", { ...start("plan"), name: "Gold" })).toContain("Price")
    expect(quickProblem("plan", { ...start("plan"), name: "Gold", price: "0" })).toBeNull()
    expect(quickProblem("reseller", { ...start("reseller"), name: "Kofi", percent: "120" })).toContain("0 to 100")
    expect(quickProblem("account", { ...start("account"), name: "Till", openingBalance: "-5" })).toContain("0 or more")
  })
  it("gives a sprint two weeks and keeps its dates in order", () => {
    const s = { ...start("sprint"), name: "Sprint 4" }
    expect([s.startDate, s.endDate]).toEqual(["2026-12-28", "2027-01-10"])
    expect(quickProblem("sprint", s)).toBeNull()
    expect(quickProblem("sprint", { ...s, endDate: "2026-12-01" })).toContain("before it starts")
  })
})

describe("details not complete", () => {
  it("names what is missing and is empty when all is there", () => {
    expect(customerGaps({ phone: null, email: null, industry: null, managerStaffId: null })).toEqual(["phone or email", "industry", "account manager"])
    expect(customerGaps({ phone: "024", email: null, industry: "Health", managerStaffId: 1 })).toEqual([])
    expect(productGaps({ description: "", currentVersion: "1", ownerStaffId: 2 })).toEqual(["description"])
    expect(resellerGaps({ phone: null, email: null, percent: 0, isActive: true })).toEqual(["phone or email"])
  })
  it("does not ask a renewal date for something bought once, or anything of a service that ended", () => {
    const h = { provider: "Hetzner", price: 5, per: "OneTime", renewalDate: null, staffId: 1, endedOn: null }
    expect(hostingGaps(h)).toEqual([])
    expect(hostingGaps({ ...h, per: "Monthly" })).toEqual(["next renewal"])
    expect(hostingGaps({ ...h, provider: null, endedOn: "2026-01-01" })).toEqual([])
  })
})

describe("outage form", () => {
  const ok = { title: "Down", hostingId: "", productIds: [1], startDate: "2026-12-28", startTime: "10:00", over: false, endDate: "", endTime: "", allClients: true, customerIds: [] as number[] }
  it("says why it cannot be saved yet", () => {
    expect(outageProblem(ok)).toBeNull()
    expect(outageProblem({ ...ok, title: " " })).toContain("what is wrong")
    expect(outageProblem({ ...ok, productIds: [] })).toContain("server or service")
    expect(outageProblem({ ...ok, over: true })).toContain("ended")
    expect(outageProblem({ ...ok, allClients: false })).toContain("Tick at least one customer")
  })
})

it("tells every open list, until it is closed", () => {
  const a = vi.fn(), b = vi.fn(), off = onListsChanged(a)
  onListsChanged(b)
  listsChanged(); off(); listsChanged()
  expect(a).toHaveBeenCalledTimes(1)
  expect(b).toHaveBeenCalledTimes(2)
})
