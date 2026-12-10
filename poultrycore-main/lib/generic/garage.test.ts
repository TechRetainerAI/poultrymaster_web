import { describe, it, expect } from "vitest"
import type { FeatureAccessPermissions, UserPermissions } from "@/hooks/use-permissions"
import type { GenericModulesResult } from "@/hooks/use-generic-modules"
import type { GenericModuleSettings } from "@/lib/api/generic-subscriptions"
import { templateLabels } from "@/lib/generic/template-labels"
import { buildGenericNavConfig } from "@/lib/nav/generic-nav-config"
import type { MegaMenuGroup } from "@/lib/nav/nav-model"
import { JOB_STEPS, OPEN_STAGES, STAGES, daysSince, isLate, jobStepOf, nextStages, tasksLeft, vehicleTitle } from "./garage"

function modules(industry: string | null): GenericModulesResult {
  const s = { enableProducts: true, enableInventory: true, enablePurchases: true, enableCashAccounts: true } as GenericModuleSettings
  return {
    settings: s, industry, business: "RetailBusiness", isSubscriptionBusiness: false,
    businessSettings: null, labels: templateLabels(null), isLoading: false,
    showNew: (k) => Boolean(s?.[k]), showExisting: () => true, showCard: () => true,
  }
}
const admin = { isAdmin: true, featureAccess: {} as FeatureAccessPermissions, can: () => true } as unknown as UserPermissions

describe("garage stages", () => {
  it("runs in workshop order and the board leaves out the closed stages", () => {
    expect(STAGES.map((s) => s.value)).toEqual([
      "CheckedIn", "Diagnosing", "AwaitingApproval", "InRepair", "WaitingParts", "QualityCheck", "Ready", "Delivered", "Cancelled",
    ])
    expect(OPEN_STAGES.map((s) => s.value)).not.toContain("Delivered")
    expect(OPEN_STAGES.map((s) => s.value)).not.toContain("Cancelled")
  })

  it("counts days in the workshop and spots late jobs", () => {
    expect(daysSince("2026-12-01", "2026-12-09")).toBe(8)
    expect(daysSince("2026-12-09T10:30:00", "2026-12-09")).toBe(0)
    expect(daysSince(null, "2026-12-09")).toBe(0)
    expect(isLate({ promisedDate: "2026-12-08", status: "InRepair" }, "2026-12-09")).toBe(true)
    expect(isLate({ promisedDate: "2026-12-09", status: "InRepair" }, "2026-12-09")).toBe(false)
    expect(isLate({ promisedDate: "2026-12-01", status: "Delivered" }, "2026-12-09")).toBe(false)
    expect(isLate({ promisedDate: null, status: "Ready" }, "2026-12-09")).toBe(false)
  })

  it("names a vehicle, falling back to the plate", () => {
    expect(vehicleTitle({ make: "Toyota", model: "Corolla", year: 2012 })).toBe("Toyota Corolla 2012")
    expect(vehicleTitle({ plateNumber: "GR 1234-20" })).toBe("GR 1234-20")
  })
})

describe("board drag and drop rules (same as fngenericgarage_nextstatuses in 616)", () => {
  it("a checked-in job may go to diagnosis or approval, not straight to repair when approval is required", () => {
    expect(nextStages("CheckedIn", true, false)).toEqual(["Diagnosing", "AwaitingApproval", "Cancelled"])
    expect(nextStages("CheckedIn", false, false)).toContain("InRepair")
  })
  it("follows the workshop loop and stops once billed", () => {
    expect(nextStages("AwaitingApproval", true, false)).toEqual(["InRepair", "Diagnosing", "Cancelled"])
    expect(nextStages("InRepair", true, false)).toEqual(["WaitingParts", "QualityCheck", "Cancelled"])
    expect(nextStages("WaitingParts", true, false)).toEqual(["InRepair", "Cancelled"])
    expect(nextStages("QualityCheck", true, false)).toEqual(["Ready", "InRepair", "Cancelled"])
    expect(nextStages("Ready", true, false)).toEqual(["InRepair", "Cancelled"])
    expect(nextStages("Ready", true, true)).toEqual([])
    expect(nextStages("Delivered", true, true)).toEqual([])
  })
})

describe("job card steps (one stage at a time)", () => {
  it("shows eight steps in workshop order, each with its guide", () => {
    expect(JOB_STEPS.map((s) => s.value)).toEqual(["CheckedIn", "Inspection", "Estimate", "Approval", "Repair", "QualityCheck", "Ready", "Completed"])
    for (const s of JOB_STEPS) expect(s.guide.length).toBeGreaterThan(20)
  })
  it("maps the server's stages onto the steps", () => {
    expect(jobStepOf("CheckedIn", null)).toBe("CheckedIn")
    expect(jobStepOf("Diagnosing", null)).toBe("Inspection")
    expect(jobStepOf("Diagnosing", "  ")).toBe("Inspection")
    expect(jobStepOf("Diagnosing", "Pads worn")).toBe("Estimate")
    expect(jobStepOf("AwaitingApproval", "x")).toBe("Approval")
    expect(jobStepOf("InRepair", "x")).toBe("Repair")
    expect(jobStepOf("WaitingParts", "x")).toBe("Repair")
    expect(jobStepOf("QualityCheck", "x")).toBe("QualityCheck")
    expect(jobStepOf("Ready", "x")).toBe("Ready")
    expect(jobStepOf("Delivered", "x")).toBe("Completed")
    expect(jobStepOf("Cancelled", "x")).toBeNull()
  })
  it("counts only work lines still to tick", () => {
    expect(tasksLeft([
      { lineType: "Labour", done: false }, { lineType: "Labour", done: true }, { lineType: "Outside", done: false },
      { lineType: "Part", done: false }, { lineType: "OwnerPart", done: false },
    ])).toBe(2)
  })
})

describe("garage menu", () => {
  const hrefs = (industry: string | null) =>
    (Object.values(buildGenericNavConfig(modules(industry), admin)) as MegaMenuGroup[][]).flatMap((gs) => gs.flatMap((g) => g.items.map((i) => i.href)))

  it("an auto repair garage gets the Garage workshop group and keeps the existing Auto repair pages", () => {
    const nav = buildGenericNavConfig(modules("AutoRepair"), admin)
    const keys = nav.catalog.map((g) => g.key)
    expect(keys).toContain("catalog-garage")
    expect(keys).toContain("catalog-autorepair")
    expect(keys.indexOf("catalog-garage")).toBeLessThan(keys.indexOf("catalog-autorepair"))
    const have = hrefs("AutoRepair")
    expect([
      "/generic-garage", "/generic-garage/new", "/generic-garage/vehicles", "/generic-garage/reports", "/generic-garage/settings",
      "/generic-autorepair-jobs", "/generic-autorepair-parts", "/generic-autorepair-reports",
    ].filter((h) => !have.includes(h))).toEqual([])
  })

  it("Garage settings sits under Setup exactly like the car dealership's settings", () => {
    const has = (industry: string, href: string) => hrefs(industry).includes(href)
    expect(has("AutoRepair", "/generic-garage/settings")).toBe(has("CarDealership", "/generic-cars/settings"))
  })

  it("other businesses do not see the garage", () => {
    for (const industry of [null, "Pharmacy", "CarDealership", "Clothing"]) {
      expect(hrefs(industry).filter((h) => h?.startsWith("/generic-garage"))).toEqual([])
    }
  })
})
