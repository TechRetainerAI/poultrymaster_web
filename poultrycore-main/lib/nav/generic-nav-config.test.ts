import { describe, it, expect } from "vitest"
import { existsSync } from "node:fs"
import { join } from "node:path"
import type { FeatureAccessPermissions, UserPermissions } from "@/hooks/use-permissions"
import type { GenericModulesResult } from "@/hooks/use-generic-modules"
import type { GenericModuleSettings } from "@/lib/api/generic-subscriptions"
import { templateLabels } from "@/lib/generic/template-labels"
import { buildGenericNavConfig } from "./generic-nav-config"
import type { MegaMenuGroup } from "./nav-model"

function modules(settings: Partial<GenericModuleSettings> | null): GenericModulesResult {
  const s = settings as GenericModuleSettings | null
  return {
    settings: s, industry: null, business: "RetailBusiness", isSubscriptionBusiness: false,
    businessSettings: null, labels: templateLabels(null), isLoading: false,
    showNew: (k) => Boolean(s?.[k]),
    showExisting: (k) => (s?.[k] === undefined || s?.[k] === null ? true : Boolean(s?.[k])),
    showCard: () => true,
  }
}

const perms = (isAdmin: boolean, f: Partial<FeatureAccessPermissions> = {}) =>
  ({ isAdmin, featureAccess: f as FeatureAccessPermissions, can: () => true }) as unknown as UserPermissions

function hrefs(nav: Record<string, MegaMenuGroup[]>): string[] {
  return Object.values(nav).flatMap((groups) => groups.flatMap((g) => g.items.filter((i) => i.visible !== false).map((i) => i.href!)))
}

const BASE: Partial<GenericModuleSettings> = {
  enableProducts: true, enableInventory: true, enablePurchases: true, enableCashAccounts: true,
}

describe("generic nav — Projects & Contracts", () => {
  it("is hidden for a company that has not switched it on, and while settings load", () => {
    expect(buildGenericNavConfig(modules(BASE)).catalog.map((g) => g.key)).not.toContain("catalog-projects")
    expect(buildGenericNavConfig(modules(null)).catalog.map((g) => g.key)).not.toContain("catalog-projects")
  })

  it("appears under Operations when switched on", () => {
    const nav = buildGenericNavConfig(modules({ ...BASE, enableProjects: true }))
    const g = nav.catalog.find((x) => x.key === "catalog-projects")
    expect(g?.label).toBe("Projects & Contracts")
    expect(g?.items.map((i) => i.href)).toEqual([
      "/generic-projects", "/generic-projects/new", "/generic-projects/compare", "/generic-projects/link",
    ])
  })

  it("links only to pages that exist", () => {
    const nav = buildGenericNavConfig(modules({ ...BASE, enableProjects: true }))
    const projectLinks = hrefs(nav as unknown as Record<string, MegaMenuGroup[]>)
      .map((h) => h.split("?")[0]).filter((h) => h.startsWith("/generic-projects"))
    // Compare projects is also listed under Reports: count each page once.
    expect(new Set(projectLinks).size).toBe(4)
    for (const h of projectLinks) {
      expect(existsSync(join(process.cwd(), "app", ...h.slice(1).split("/"), "page.tsx")), h).toBe(true)
    }
  })

  it("shows staff the register only with a financial or reports flag; never the setup rows without Financial", () => {
    const on = modules({ ...BASE, enableProjects: true })
    const none = hrefs(buildGenericNavConfig(on, perms(false)) as any)
    expect(none.filter((h) => h.startsWith("/generic-projects"))).toEqual([])
    const reports = hrefs(buildGenericNavConfig(on, perms(false, { canViewReports: true })) as any)
    expect(reports).toContain("/generic-projects")
    expect(reports).toContain("/generic-projects/compare")
    expect(reports).not.toContain("/generic-projects/new")
    expect(reports).not.toContain("/generic-projects/link")
  })
})

describe("generic nav — Partners & Capital (545)", () => {
  const partnerHrefs = (nav: unknown) =>
    hrefs(nav as Record<string, MegaMenuGroup[]>).filter((h) => h.startsWith("/generic-partners") || h.startsWith("/generic-reports/partnership"))

  it("is hidden for a company that has not switched it on, and while settings load", () => {
    expect(partnerHrefs(buildGenericNavConfig(modules(BASE)))).toEqual([])
    expect(partnerHrefs(buildGenericNavConfig(modules(null)))).toEqual([])
  })

  it("appears under Money (its own Partnership & Capital group) and Reports when switched on, linking to pages that exist", () => {
    const nav = buildGenericNavConfig(modules({ ...BASE, enablePartnerships: true }))
    const group = nav.money.find((g) => g.key === "money-partners")
    expect(group?.label).toBe("Partnership & Capital")
    expect(group?.items.map((i) => i.href)).toEqual(expect.arrayContaining([
      "/generic-partners", "/generic-partners?tab=accounts", "/generic-partners?tab=agreements", "/generic-partners?tab=sharing",
      "/generic-partners?tab=distributions", "/generic-partners/compare", "/generic-partners/link",
    ]))
    const links = partnerHrefs(nav)
    expect(links).toContain("/generic-reports/partnership")
    // every row opens a real page (a tab or an action on it is a query string)
    for (const h of links) {
      const path = h.split("?")[0]
      expect(existsSync(join(process.cwd(), "app", ...path.slice(1).split("/"), "page.tsx")), h).toBe(true)
    }
  })

  it("is never opened by a legacy staff flag (Owner Money access does not reveal partner balances)", () => {
    const on = modules({ ...BASE, enablePartnerships: true })
    const staff = perms(false, { canViewCashLedger: true, canViewFinancial: true, canViewReports: true })
    expect(partnerHrefs(buildGenericNavConfig(on, staff))).toEqual([])
    // 586: Automatic sharing (the default) has no Profit allocations row
    expect(partnerHrefs(buildGenericNavConfig(on, perms(true))).length).toBe(12)   // 11 in the group + Partnership Reports
  })

  it("shows Profit allocations only under Formal profit sharing (586)", () => {
    const on = modules({ ...BASE, enablePartnerships: true })
    expect(partnerHrefs(buildGenericNavConfig(on, perms(true)))).not.toContain("/generic-partners?tab=allocations")
    expect(partnerHrefs(buildGenericNavConfig({ ...on, partnerSharingMode: "AUTOMATIC" }, perms(true)))).not.toContain("/generic-partners?tab=allocations")
    const formal = partnerHrefs(buildGenericNavConfig({ ...on, partnerSharingMode: "FORMAL" }, perms(true)))
    expect(formal).toContain("/generic-partners?tab=allocations")
    expect(formal.length).toBe(13)
  })
})
