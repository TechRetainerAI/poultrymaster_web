import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  cacheReportDefaults, cachedReportDefaults, companyChosenPeriod, isSummaryReportPath, reportDefaultPeriod, setRenderedPath,
} from "@/lib/reports/report-period-defaults"
import { defaultReportRange, periodToRange } from "@/lib/date-ranges"

// The node environment has no window/localStorage: give the module a minimal one.
function fakeBrowser(path: string, farmId = "farm-1") {
  const store = new Map<string, string>([["farmId", farmId]])
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  }
  ;(globalThis as any).window = { location: { pathname: path } }
}

describe("isSummaryReportPath", () => {
  it("treats P&L and breakdowns as summaries", () => {
    expect(isSummaryReportPath("/generic-profit-loss")).toBe(true)
    expect(isSummaryReportPath("/water-profit-loss?x=1")).toBe(true)
    expect(isSummaryReportPath("/generic-reports/sales-by-product/")).toBe(true)
    expect(isSummaryReportPath("/poultry/reports/profit-loss")).toBe(true)
    expect(isSummaryReportPath("/hotel-reports/source-of-business")).toBe(true)
  })
  it("treats entry lists as lists", () => {
    expect(isSummaryReportPath("/water-reports/sales-report")).toBe(false)
    expect(isSummaryReportPath("/generic-reports/stock-ledger")).toBe(false)
    expect(isSummaryReportPath("/hotel-reports/guest-ledger")).toBe(false)
    expect(isSummaryReportPath("/generic-reports/mrr")).toBe(false)
  })
  it("does not match a longer sibling route", () => {
    expect(isSummaryReportPath("/cash-flow-something")).toBe(false)
    expect(isSummaryReportPath("/generic-profit-loss-old")).toBe(false)
  })
})

describe("report default period", () => {
  beforeEach(() => fakeBrowser("/generic-profit-loss", `farm-${Math.random()}`))
  afterEach(() => { delete (globalThis as any).window; delete (globalThis as any).localStorage })

  it("summary reports open on Year to Date when the company chose nothing", () => {
    expect(reportDefaultPeriod("last30")).toBe("ytd")
    expect(defaultReportRange()).toEqual(periodToRange("ytd"))
  })

  it("From is 1 January of the current year and moves on by itself; To is today", () => {
    vi.useFakeTimers()
    try {
      const on = (y: number, m: number, d: number) => { vi.setSystemTime(new Date(y, m - 1, d, 12)); return defaultReportRange() }
      expect(on(2026, 12, 30)).toEqual({ from: "2026-01-01", to: "2026-12-30" })
      expect(on(2026, 12, 31)).toEqual({ from: "2026-01-01", to: "2026-12-31" })
      expect(on(2027, 1, 1)).toEqual({ from: "2027-01-01", to: "2027-01-01" })
      expect(on(2027, 8, 15)).toEqual({ from: "2027-01-01", to: "2027-08-15" })
      expect(on(2028, 1, 1)).toEqual({ from: "2028-01-01", to: "2028-01-01" })
    } finally { vi.useRealTimers() }
  })

  it("every module's Profit & Loss opens on Year to Date", () => {
    for (const m of ["poultry", "generic", "livestock", "water", "restaurant", "hotel"]) {
      ;(globalThis as any).window.location.pathname = `/${m}-profit-loss`
      expect(reportDefaultPeriod("last30")).toBe("ytd")
    }
  })

  it("All Time still means everything when it is picked", () => {
    expect(periodToRange("allTime")!.from).toBe("2000-01-01")
  })

  it("list reports keep the page's own default when the company chose nothing", () => {
    ;(globalThis as any).window.location.pathname = "/water-reports/sales-report"
    expect(reportDefaultPeriod("last30")).toBe("last30")
    expect(reportDefaultPeriod("thisMonth")).toBe("thisMonth")
  })

  it("the company's choice wins for each kind", () => {
    const farm = localStorage.getItem("farmId")!
    cacheReportDefaults(farm, { summaryPeriod: "thisYear", listPeriod: "thisMonth" })
    expect(reportDefaultPeriod("last30", "summary")).toBe("thisYear")
    expect(reportDefaultPeriod("last30", "list")).toBe("thisMonth")
  })

  it("ignores a stored value that is not a period", () => {
    const farm = localStorage.getItem("farmId")!
    cacheReportDefaults(farm, { summaryPeriod: "custom" as any, listPeriod: "nonsense" as any })
    expect(cachedReportDefaults(farm)).toEqual({ summaryPeriod: null, listPeriod: null })
  })

  it("pages that start with no dates change only when the company chose a period", () => {
    ;(globalThis as any).window.location.pathname = "/water-sales"
    expect(companyChosenPeriod()).toBeNull()
    cacheReportDefaults(localStorage.getItem("farmId")!, { summaryPeriod: null, listPeriod: "last7" })
    expect(companyChosenPeriod()).toBe("last7")
    expect(companyChosenPeriod("summary")).toBeNull()
  })
})

describe("a page opened from the menu", () => {
  afterEach(() => {
    setRenderedPath(null)
    delete (globalThis as any).window; delete (globalThis as any).localStorage
  })
  it("uses the route being rendered, not the address still showing", () => {
    // Next.js renders the new page before it changes the address bar.
    fakeBrowser("/expenses", `farm-${Math.random()}`)
    setRenderedPath("/poultry-profit-loss")
    expect(reportDefaultPeriod("last30")).toBe("ytd")
  })
  it("keeps a list page on its own default when leaving a summary", () => {
    fakeBrowser("/poultry-profit-loss", `farm-${Math.random()}`)
    setRenderedPath("/generic-reports/stock-ledger")
    expect(reportDefaultPeriod("last30")).toBe("last30")
  })
})
