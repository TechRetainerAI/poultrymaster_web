import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { GenericModulesResult } from "@/hooks/use-generic-modules"
import { templateLabels } from "@/lib/generic/template-labels"
import { buildGenericNavConfig } from "@/lib/nav/generic-nav-config"
import { SOFTWARE_PAGES } from "@/lib/nav/software-pages"
import { setupSteps, type SetupFacts } from "./software-setup"

const EMPTY: SetupFacts = { settingsSaved: false, products: [], staff: 0, clients: 0, agreementStages: [], onboardings: 0, licences: 0, tickets: 0 }
const doneKeys = (f: Partial<SetupFacts>) => setupSteps({ ...EMPTY, ...f }).filter((s) => s.done).map((s) => s.key)
const pageFile = (href: string) => join(process.cwd(), "app", ...href.slice(1).split("/"), "page.tsx")

// What the server saves for a new SaaS company: the stock pages are switched off.
const saas = (industry: string | null) => {
  const s: Record<string, boolean> = { enableProducts: false, enableInventory: false, enablePurchases: false, enableStockAdjustments: false, enableSubscriptions: true }
  return {
    settings: s, industry, business: null, isSubscriptionBusiness: true, businessSettings: null, labels: templateLabels(industry as never), isLoading: false,
    showNew: (k: string) => !!s[k], showExisting: (k: string) => s[k] ?? true, showCard: () => true,
  } as unknown as GenericModulesResult
}

describe("software company setup steps", () => {
  it("starts with nothing done and ticks each step from its own records", () => {
    expect(doneKeys({})).toEqual([])
    expect(doneKeys({ settingsSaved: true })).toEqual(["settings"])
    expect(doneKeys({ products: [{ plans: 0 }] })).toEqual(["product"])
    expect(doneKeys({ products: [{ plans: 0 }, { plans: 2 }] })).toEqual(["product", "plan"])
    expect(doneKeys({ staff: 1, clients: 1, onboardings: 1, licences: 1, tickets: 1 })).toEqual(["team", "client", "onboarding", "licence", "ticket"])
  })
  it("counts an agreement only once it was signed", () => {
    expect(doneKeys({ agreementStages: ["Draft", "Sent", "Cancelled"] })).toEqual([])
    expect(doneKeys({ agreementStages: ["Draft", "Active"] })).toEqual(["agreement"])
  })
  it("links only to pages that exist", () => {
    for (const s of setupSteps(EMPTY)) expect(existsSync(pageFile(s.href)), s.href).toBe(true)
  })
})

describe("software company menu", () => {
  it("is one section, first in Operations, followed by the Generic groups", () => {
    expect(buildGenericNavConfig(saas("SaaS")).catalog.map((g) => g.label)).toEqual(["SaaS / Software", "Catalog & Stock", "Logistics"])
  })
  it("has the same Catalog & Stock and Logistics as a pharmacy, though its template switches stock off", () => {
    const on = { ...saas("Pharmacy"), showExisting: () => true } as GenericModulesResult
    const rows = (m: GenericModulesResult, key: string) => buildGenericNavConfig(m).catalog.find((g) => g.key === key)!.items.map((i) => i.title)
    for (const key of ["catalog-stock", "catalog-logistics"]) expect(rows(saas("SaaS"), key)).toEqual(rows(on, key))
    expect(rows(saas("SaaS"), "catalog-stock")).toEqual([
      "Products & Services", "Inventory & Purchases", "Stock adjustments", "Stock Movements", "Batches & Individual Items",
      "Product Tracker", "Purchases", "Record Purchase", "Loss & Damage",
    ])
  })
  it("holds all 20 pages once, and each exists", () => {
    const hrefs = buildGenericNavConfig(saas("SaaS")).catalog.flatMap((g) => g.items.map((i) => i.href!)).filter((h) => h.startsWith("/generic-software"))
    expect(hrefs).toHaveLength(20)
    expect(hrefs).toEqual(SOFTWARE_PAGES.map((p) => p.href))
    expect(new Set(hrefs).size).toBe(20)
    for (const h of hrefs) expect(existsSync(pageFile(h)), h).toBe(true)
  })
  it("is not shown to another business type", () => {
    expect(buildGenericNavConfig(saas("Pharmacy")).catalog.flatMap((g) => g.items).some((i) => i.href?.startsWith("/generic-software"))).toBe(false)
  })
})
