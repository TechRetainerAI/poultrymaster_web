import { describe, expect, it } from "vitest"
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { reportCatalog, searchReports, visibleReports, type ReportGateContext } from "./report-catalog"
import { templateLabels } from "./template-labels"
import { previousPeriod } from "@/components/generic/reports/report-grid"

const L = templateLabels(null)
const ctx = (over: Partial<ReportGateContext> & { on?: string[]; off?: string[] } = {}): ReportGateContext => ({
  showNew: (k) => (over.on ?? []).includes(k),
  showExisting: (k) => !(over.off ?? []).includes(k),
  isSubscriptionBusiness: false,
  industry: null,
  ...over,
})

describe("report catalogue", () => {
  it("ids are unique", () => {
    const ids = reportCatalog(L).map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("a plain shop sees money, sales and stock but not tax, projects, partners or subscriptions", () => {
    const cats = new Set(visibleReports(L, ctx()).map((e) => e.category))
    expect(cats.has("money") && cats.has("sales") && cats.has("stock")).toBe(true)
    for (const c of ["tax", "projects", "partnership", "subscription"]) expect(cats.has(c as any)).toBe(false)
  })

  it("switching a module on shows its reports", () => {
    const v = visibleReports(L, ctx({ on: ["enableTax", "enableProjects", "enablePartnerships"] }))
    expect(v.some((e) => e.href === "/generic-reports/tax-summary")).toBe(true)
    expect(v.some((e) => e.href === "/generic-reports/project-profitability")).toBe(true)
    // Compare projects is a Projects screen, not a report
    expect(v.some((e) => e.href === "/generic-projects/compare")).toBe(false)
    expect(v.filter((e) => e.category === "partnership")).toHaveLength(15)
  })

  it("products off hides stock reports", () => {
    expect(visibleReports(L, ctx({ off: ["enableProducts"] })).some((e) => e.category === "stock")).toBe(false)
  })

  it("only the company's own industry reports show", () => {
    const v = visibleReports(L, ctx({ industry: "Pharmacy" })).filter((e) => e.category === "industry")
    expect(v.map((e) => e.href)).toEqual(["/generic-pharmacy-reports"])
  })

  it("lists every report page in the app (so none is unreachable from Reports)", () => {
    const app = join(process.cwd(), "app")
    const found: string[] = []
    const walk = (dir: string, route: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name)
        if (!statSync(full).isDirectory()) { if (name === "page.tsx") found.push(route); continue }
        walk(full, `${route}/${name}`)
      }
    }
    for (const top of readdirSync(app).filter((d) => d.startsWith("generic-"))) walk(join(app, top), `/${top}`)
    const pages = found.filter((r) => /report/.test(r) && r !== "/generic-reports" && r !== "/generic-team-reports" /* Employee Management has its own menu group */)
    const listed = new Set(reportCatalog(L).map((e) => e.href.split("?")[0]))
    expect(pages.filter((p) => !listed.has(p))).toEqual([])
  })

  it("an auto-repair business sees both its repair and garage reports", () => {
    const v = visibleReports(L, ctx({ industry: "AutoRepair" })).filter((e) => e.category === "industry").map((e) => e.href)
    expect(v).toEqual(["/generic-autorepair-reports", "/generic-garage/reports"])
  })

  it("respects page access", () => {
    const v = visibleReports(L, ctx(), (href) => href !== "/generic-reports/period-pnl")
    expect(v.some((e) => e.href === "/generic-reports/period-pnl")).toBe(false)
  })

  it("search matches keywords and needs every word", () => {
    const all = visibleReports(L, ctx({ on: ["enableTax"] }))
    expect(searchReports(all, "vat").map((e) => e.href)).toContain("/generic-reports/tax-summary")
    expect(searchReports(all, "debtors aging").length).toBe(0) // invoices off: invoice aging hidden
    expect(searchReports(all, "  ").length).toBe(all.length)
  })
})

describe("previousPeriod", () => {
  it("is the same length, ending the day before", () => {
    expect(previousPeriod("2026-12-01", "2026-12-16")).toEqual({ from: "2026-11-15", to: "2026-11-30" })
    expect(previousPeriod("2026-03-01", "2026-03-01")).toEqual({ from: "2026-02-28", to: "2026-02-28" })
  })
})
