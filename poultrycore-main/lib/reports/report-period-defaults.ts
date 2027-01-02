/**
 * Which period a report opens on (migration 690).
 *
 * Two kinds of report:
 *   - SUMMARY: totals, statements and breakdowns (P&L, cash flow, by category /
 *     product / customer / group). They open on YEAR TO DATE (1 January of the
 *     current year up to today) unless the company chooses otherwise. The year
 *     moves on by itself every 1 January. (Until 30 Dec 2026 this was All Time,
 *     which showed a From date of 01/01/2000.)
 *   - LIST: anything that lists individual entries (every sale, payment, stock
 *     movement, daily closing...). They keep each page's own default (mostly
 *     Last 30 Days) unless the company chooses a list default.
 *
 * The company's choice lives on its Farms row (Company Setup → Reports). It is
 * cached here per company, in memory and in localStorage, because
 * defaultReportRange() is a plain function called inside useState initialisers:
 * it cannot wait for a request. QueryProvider refreshes the cache on every
 * company switch; until the first answer arrives the built-in defaults apply.
 *
 * WHICH PAGES ARE SUMMARIES is decided by route, in SUMMARY_REPORT_ROUTES below:
 * one list to review instead of a flag scattered over ~80 pages owned by
 * different people. A route not listed is a list report.
 *
 * NOT ONLY REPORTS: every page with a Period filter follows the choice. Pages
 * that start from defaultReportRange() get it there; pages that start with
 * empty From/To (most list pages: "show everything") get it from ListFilters /
 * DateRangeFilter via useCompanyPeriodDefault(), which applies the company's
 * period once when the filter first appears, only when the company chose one.
 */

import type { PeriodKey } from "@/lib/date-ranges"

export type ReportKind = "summary" | "list"

export interface CompanyReportDefaults {
  /** Null = Year to Date. */
  summaryPeriod: PeriodKey | null
  /** Null = each page's own default. */
  listPeriod: PeriodKey | null
}

/** The periods a company may choose. "custom" is not a default. */
export const REPORT_DEFAULT_PERIODS: PeriodKey[] = [
  "allTime", "today", "yesterday", "thisWeek", "lastWeek", "last7",
  "thisMonth", "lastMonth", "last30", "thisQuarter", "lastQuarter",
  "thisYear", "lastYear", "ytd",
]

/**
 * Summary reports, by route. An entry ending in "/" covers every page under it.
 *
 * Deliberately NOT here, although they total things up: reports drawn as a
 * month-by-month grid whose own default is a window of months (MRR, hosting
 * cost, subscription revenue, project cash flow, staff cost). They keep it.
 */
export const SUMMARY_REPORT_ROUTES: string[] = [
  // ----- Generic -----
  "/generic-profit-loss",
  "/generic-cash-flow",
  "/generic-reports/period-pnl",
  "/generic-reports/cash-summary",
  "/generic-reports/closing-by-category",
  "/generic-reports/customer-payments",
  "/generic-reports/delivery-report",
  "/generic-reports/discounts",
  "/generic-reports/expenses-by-category",
  "/generic-reports/internal-consumption",
  "/generic-reports/inventory-balance",
  "/generic-reports/loans",
  "/generic-reports/project-profitability",
  "/generic-reports/purchases-by-product",
  "/generic-reports/purchases-by-supplier",
  "/generic-reports/sales-by-customer",
  "/generic-reports/sales-by-product",
  "/generic-reports/tax-summary",

  // ----- Water -----
  "/water-profit-loss",
  "/water-cash-flow",
  "/water-reports/profit-loss",
  "/water-reports/cash-flow-detail",
  "/water-reports/closing-by-category",
  "/water-reports/driver-accountability",
  "/water-reports/driver-collection",
  "/water-reports/expense-report",
  "/water-reports/product-performance",
  "/water-reports/raw-material-usage",
  "/water-reports/route-performance",
  "/water-reports/supplier-activity",
  "/water-reports/top-customers",
  "/water-reports/vehicle-usage",

  // ----- Poultry -----
  "/poultry-profit-loss",
  "/cash-flow",
  "/poultry/reports/profit-loss",
  "/poultry/reports/profit-loss-by-flock",
  "/poultry/reports/financial",
  "/poultry/reports/farm-summary",
  "/poultry/reports/expense-summary",
  "/poultry/reports/cost-per-egg",
  "/poultry/reports/feed-cost-per-egg",
  "/poultry/reports/flock-production-summary",
  "/poultry/reports/batch-production-summary",
  "/poultry/reports/hen-day-production",
  "/poultry/reports/end-of-flock",
  "/poultry/reports/mortality",
  "/poultry/reports/feed-usage",
  "/poultry/reports/medicine-usage",
  "/poultry/reports/production",
  "/poultry/reports/cash-flow-detail",
  "/poultry-reports/driver-accountability",
  "/poultry-reports/driver-collection",

  // ----- Livestock -----
  "/livestock-profit-loss",
  "/livestock/reports/breeding",
  "/livestock/reports/cost-per-output",
  "/livestock/reports/expense-summary",
  "/livestock/reports/farm-summary",
  "/livestock/reports/feed",
  "/livestock/reports/feed-cost",
  "/livestock/reports/financial",
  "/livestock/reports/medicine",
  "/livestock/reports/mortality",
  "/livestock/reports/production",
  "/livestock/reports/profit-loss-by-group",

  // ----- Hotel / Restaurant: their report registries are all breakdowns -----
  "/hotel-profit-loss",
  "/hotel-cash-flow",
  "/hotel-reports/",
  "/restaurant-profit-loss",
  "/restaurant-cash-flow",
  "/restaurant-reports/",
]

/** Under a summary prefix but listing individual entries. */
const LIST_EXCEPTIONS: string[] = [
  "/hotel-reports/guest-ledger",
]

function norm(path: string): string {
  const p = (path || "").split(/[?#]/)[0].toLowerCase()
  return p.length > 1 ? p.replace(/\/+$/, "") : p
}

/** Is this route a summary report? Exported for the unit test. */
export function isSummaryReportPath(path: string): boolean {
  const p = norm(path)
  if (!p) return false
  if (LIST_EXCEPTIONS.some((e) => p === e || p.startsWith(e + "/"))) return false
  return SUMMARY_REPORT_ROUTES.some((r) =>
    r.endsWith("/") ? p.startsWith(r) : p === r || p.startsWith(r + "/"))
}

/**
 * The route being RENDERED, set by ReportRouteTracker. On a menu click the new
 * page renders before the address bar changes, so window.location still names
 * the page being left: a P&L opened from the menu was taken for a list report
 * (Last 30 Days) and got its summary period only after a refresh.
 */
let renderedPath: string | null = null
export function setRenderedPath(path: string | null) {
  if (typeof window !== "undefined") renderedPath = path
}

/** The kind of the page currently open. "list" outside the browser. */
export function currentReportKind(): ReportKind {
  if (typeof window === "undefined") return "list"
  return isSummaryReportPath(renderedPath ?? window.location.pathname) ? "summary" : "list"
}

// ---------------------------------------------------------------------------
// Per-company cache
// ---------------------------------------------------------------------------

const EMPTY: CompanyReportDefaults = { summaryPeriod: null, listPeriod: null }
const memory = new Map<string, CompanyReportDefaults>()
const storageKey = (farmId: string) => `reportDefaults:${farmId.toLowerCase()}`

function valid(p: unknown): PeriodKey | null {
  return typeof p === "string" && (REPORT_DEFAULT_PERIODS as string[]).includes(p) ? (p as PeriodKey) : null
}

function activeFarmId(): string {
  if (typeof window === "undefined") return ""
  try { return localStorage.getItem("farmId") || "" } catch { return "" }
}

/** Remember a company's choice (after loading it, or after saving it). */
export function cacheReportDefaults(farmId: string, d: Partial<CompanyReportDefaults> | null | undefined) {
  if (!farmId) return
  const v: CompanyReportDefaults = { summaryPeriod: valid(d?.summaryPeriod), listPeriod: valid(d?.listPeriod) }
  memory.set(farmId.toLowerCase(), v)
  try { localStorage.setItem(storageKey(farmId), JSON.stringify(v)) } catch { /* private mode */ }
}

/** The active company's choice, or the built-in defaults when unknown. */
export function cachedReportDefaults(farmId: string = activeFarmId()): CompanyReportDefaults {
  if (!farmId) return EMPTY
  const hit = memory.get(farmId.toLowerCase())
  if (hit) return hit
  try {
    const raw = localStorage.getItem(storageKey(farmId))
    if (raw) {
      const parsed = JSON.parse(raw)
      const v = { summaryPeriod: valid(parsed?.summaryPeriod), listPeriod: valid(parsed?.listPeriod) }
      memory.set(farmId.toLowerCase(), v)
      return v
    }
  } catch { /* fall through */ }
  return EMPTY
}

/**
 * The period a report should open on.
 * @param pageDefault the page's own default, used for list reports when the
 *        company has not chosen one.
 * @param kind defaults to the kind of the page currently open.
 */
export function reportDefaultPeriod(pageDefault: PeriodKey, kind: ReportKind = currentReportKind()): PeriodKey {
  const d = cachedReportDefaults()
  return kind === "summary" ? (d.summaryPeriod ?? "ytd") : (d.listPeriod ?? pageDefault)
}

/**
 * The period the COMPANY explicitly chose for this kind of page, or null when
 * it chose none (the page then keeps its own starting dates). For pages whose
 * built-in start is "no dates" (show everything).
 */
export function companyChosenPeriod(kind: ReportKind = currentReportKind()): PeriodKey | null {
  const d = cachedReportDefaults()
  return kind === "summary" ? d.summaryPeriod : d.listPeriod
}
