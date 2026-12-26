import { beforeEach, describe, expect, it, vi } from "vitest"

// The company type must never be remembered wrongly: that hides the type's own menu.
const api = vi.hoisted(() => ({ farm: "a", settings: vi.fn(), template: vi.fn() }))
vi.mock("@/lib/api/config", () => ({ getUserContext: () => ({ farmId: api.farm, userId: "u" }) }))
vi.mock("@/lib/store/auth-store", () => ({ useAuthStore: () => null }))
vi.mock("@/lib/api/generic-partners", () => ({ getSharingMode: vi.fn() }))
vi.mock("@/lib/api/generic-subscriptions", () => ({
  getModuleSettings: api.settings, getBusinessTemplate: api.template, getBusinessSettings: async () => null,
}))
import { invalidateGenericModules, loadGenericModules } from "@/hooks/use-generic-modules"

const type = (t: string | null) => ({ genericIndustryTemplate: t, genericBusinessTemplate: null })

beforeEach(() => {
  invalidateGenericModules()
  api.farm = "a"
  api.settings.mockReset().mockResolvedValue({})
  api.template.mockReset().mockResolvedValue(type("SaaS"))
})

describe("reading a Generic company's type", () => {
  it("keeps a good answer", async () => {
    await loadGenericModules("a")
    expect((await loadGenericModules("a")).industry).toBe("SaaS")
    expect(api.template).toHaveBeenCalledTimes(1)
  })
  it("tries again after one failure, and does not remember a failed read", async () => {
    api.template.mockRejectedValueOnce(new Error("x"))
    expect((await loadGenericModules("a")).industry).toBe("SaaS")
    invalidateGenericModules()
    api.template.mockRejectedValueOnce(new Error("x")).mockRejectedValueOnce(new Error("x"))
    expect((await loadGenericModules("a")).industry).toBeNull()
    expect((await loadGenericModules("a")).industry).toBe("SaaS")
  })
  it("throws away an answer that was asked for before the type was saved", async () => {
    let answer!: (v: unknown) => void
    api.template.mockReturnValueOnce(new Promise((r) => { answer = r }))
    const early = loadGenericModules("a")
    invalidateGenericModules("a")
    answer(type(null))
    expect((await early).industry).toBe("SaaS")
    expect((await loadGenericModules("a")).industry).toBe("SaaS")
  })
  it("does not hang when another company's settings change meanwhile", async () => {
    const p = loadGenericModules("a")
    invalidateGenericModules("b")
    expect((await p).industry).toBe("SaaS")
  })
  it("never keeps one company's answer under another's id after a switch", async () => {
    let answer!: (v: unknown) => void
    api.template.mockReturnValueOnce(new Promise((r) => { answer = r }))
    const p = loadGenericModules("a")
    api.farm = "b"
    answer(type("Pharmacy"))
    await p
    api.farm = "a"
    expect((await loadGenericModules("a")).industry).toBe("SaaS")
  })
})
