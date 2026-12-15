// Hotel and Restaurant regional settings (migration 615): which company types
// switch on, that Poultry / Water keep their old money shape, and that each type
// reaches its own endpoint.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const store = new Map<string, string>()
const fakeStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
  clear: () => store.clear(),
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size },
}

beforeEach(() => {
  store.clear()
  vi.stubGlobal("window", { localStorage: fakeStorage, location: { origin: "http://localhost" } })
  vi.stubGlobal("localStorage", fakeStorage)
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const asCompany = (type: string) => { store.set("farmType", type); store.set("farmId", "farm-1") }

describe("regional scope", () => {
  it("is on for Generic, Hotel and Restaurant, with the right kind", async () => {
    const { activeRegionalKind, isRegionalCompanyActive, isGenericCompanyActive } = await import("./scope")
    for (const [type, kind] of [["Generic", "generic"], ["Hotel", "hotel"], ["Restaurant", "restaurant"]] as const) {
      asCompany(type)
      expect(activeRegionalKind()).toBe(kind)
      expect(isRegionalCompanyActive()).toBe(true)
      expect(isGenericCompanyActive()).toBe(type === "Generic")
    }
  })

  it("stays off for Poultry, Water and Livestock", async () => {
    const { activeRegionalKind, isRegionalCompanyActive } = await import("./scope")
    for (const type of ["Poultry", "Water", "Livestock", ""]) {
      asCompany(type)
      expect(activeRegionalKind()).toBeNull()
      expect(isRegionalCompanyActive()).toBe(false)
    }
  })
})

describe("money shape per company type", () => {
  it("Poultry and Water keep the old 'GHC 1,234.50' shape", async () => {
    const { fmtMoney, useFarmSettingsStore } = await import("@/lib/currency")
    useFarmSettingsStore.getState().apply({ farmId: "farm-1", currencyCode: "GHS", currencySymbol: "GHC", showCurrencySymbol: true })
    for (const type of ["Poultry", "Water"]) {
      asCompany(type)
      expect(fmtMoney(1234.5)).toMatch(/^GHC 1,234\.50$/)
    }
  })

  it("Hotel and Restaurant follow the company's currency and its decimals", async () => {
    const { fmtMoney, useFarmSettingsStore } = await import("@/lib/currency")
    for (const type of ["Hotel", "Restaurant"]) {
      asCompany(type)
      useFarmSettingsStore.getState().apply({ farmId: "farm-1", currencyCode: "GHS", currencySymbol: "GH₵", showCurrencySymbol: true })
      expect(fmtMoney(1234.5)).toContain("GH₵")
      expect(fmtMoney(1234.5)).toContain("1,234.50")
      useFarmSettingsStore.getState().apply({ farmId: "farm-1", currencyCode: "JPY", currencySymbol: "¥", showCurrencySymbol: true })
      expect(fmtMoney(1234.5)).not.toContain(".")   // yen has no decimals
    }
  })
})

describe("regional endpoint per company type", () => {
  const sample = {
    farmId: "farm-1", currencyCode: "GHS", currencySymbol: "GH₵", showCurrencySymbol: true, timeZoneId: "Africa/Accra",
    timeZoneConfirmed: true, firstDayOfWeek: 1, businessDate: "2026-12-09", companyLocalNow: "2026-12-09T10:00:00",
    utcOffsetMinutes: 0, currencyLocked: false, hasSetupAmounts: false, activity: [],
  }

  it("Generic keeps its route; Hotel and Restaurant use their setup routes with farmId", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify(sample), { status: 200 }) }))
    const { fetchGenericRegional, fetchGenericRegionalHistory } = await import("./generic-regional")
    await fetchGenericRegional("farm-1")
    await fetchGenericRegional("farm-1", "hotel")
    await fetchGenericRegional("farm-1", "restaurant")
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { urls.push(String(u)); return new Response("[]", { status: 200 }) }))
    await fetchGenericRegionalHistory("farm-1", 20, "hotel")
    await fetchGenericRegionalHistory("farm-1", 20)
    expect(urls[0]).toMatch(/generic-company\/farm-1\/regional-settings$/)
    expect(urls[1]).toMatch(/hotel\/setup\/regional-settings\?farmId=farm-1$/)
    expect(urls[2]).toMatch(/restaurant\/setup\/regional-settings\?farmId=farm-1$/)
    expect(urls[3]).toMatch(/hotel\/setup\/regional-settings\/history\?farmId=farm-1&take=20$/)
    expect(urls[4]).toMatch(/generic-company\/farm-1\/regional-settings\/history\?take=20$/)
  })

  it("the company-switch loader picks the endpoint from the company type, and skips Poultry", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify(sample), { status: 200 }) }))
    const { loadGenericRegional } = await import("./generic-regional")
    asCompany("Restaurant"); await loadGenericRegional()
    asCompany("Hotel"); await loadGenericRegional()
    asCompany("Poultry"); await loadGenericRegional()
    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain("restaurant/setup/regional-settings")
    expect(urls[1]).toContain("hotel/setup/regional-settings")
  })
})
