import { describe, expect, it } from "vitest"
import {
  currencyMeta, selectableCurrencies, searchCurrencies, currencyLabel, minorUnitsFor, NON_BUSINESS_CODES,
} from "./currency-catalog"
import { formatMoneyIn, parseMoneyInput, roundMoney, moneyForCsv } from "./money-format"
import {
  buildTimeZoneOptions, searchTimeZones, offsetMinutesAt, formatUtcOffset, timeZoneLabel, timeZoneMeta, normalizeOffsetQuery,
} from "./timezone-catalog"
import {
  businessTodayIn, businessPeriodRange, businessRangeToUtc, localToUtc, addDaysIso, businessDateOf,
} from "./business-time"

const iso = (d: Date) => d.toISOString().replace(".000Z", "Z")

// ---------------------------------------------------------------- currency catalogue (spec 132)
describe("currency catalogue", () => {
  it("names the cedi Cedi, code GHS, symbol GH₵, 2 decimals, Ghana", () => {
    const c = currencyMeta("GHS")!
    expect(c.name).toBe("Cedi")
    expect(c.symbol).toBe("GH₵")
    expect(c.minorUnits).toBe(2)
    expect(c.countryNames).toContain("Ghana")
    expect(c.current).toBe(true)
    expect(currencyLabel(c)).toBe("Cedi (GHS) — GH₵ — Ghana")
  })

  it("covers the world, not a short list, and offers no metals, test codes or retired codes", () => {
    const list = selectableCurrencies()
    expect(list.length).toBeGreaterThan(150)
    const codes = new Set(list.map((c) => c.code))
    for (const bad of ["XAU", "XTS", "XDR", "GHC", "BGN", "HRK", "SLL"]) expect(codes.has(bad)).toBe(false)
    for (const c of NON_BUSINESS_CODES) expect(codes.has(c)).toBe(false)
  })

  it("keeps retired codes readable, and GHC is not a spelling of GHS", () => {
    const old = currencyMeta("GHC")!
    expect(old.current).toBe(false)
    expect(old.name).toMatch(/Old Cedi/)
  })

  it("knows shared currencies belong to many countries", () => {
    expect(currencyMeta("EUR")!.countries.length).toBeGreaterThan(15)
    expect(currencyMeta("XOF")!.countryNames).toEqual(expect.arrayContaining(["Senegal", "Côte d’Ivoire"]))
    expect(currencyMeta("XCD")!.countries.length).toBeGreaterThan(5)
  })

  it("reads minor units from ISO/CLDR", () => {
    expect(minorUnitsFor("JPY")).toBe(0)
    expect(minorUnitsFor("KWD")).toBe(3)
    expect(minorUnitsFor("BHD")).toBe(3)
    expect(minorUnitsFor("USD")).toBe(2)
  })
})

// ---------------------------------------------------------------- currency search (spec 27, 133)
describe("currency search", () => {
  const first = (q: string) => searchCurrencies(q)[0]?.code
  it.each([
    ["Ghana", "GHS"], ["Cedi", "GHS"], ["GHS", "GHS"], ["GH₵", "GHS"], ["Ghana Cedi", "GHS"], ["ghs", "GHS"],
    ["Nigeria", "NGN"], ["NGN", "NGN"], ["Yen", "JPY"], ["Euro", "EUR"], ["United Kingdom", "GBP"],
  ])("%s finds %s first", (q, code) => {
    expect(first(q)).toBe(code)
  })
  it("'Dollar' lists many dollar currencies", () => {
    const codes = searchCurrencies("Dollar").map((c) => c.code)
    expect(codes).toEqual(expect.arrayContaining(["USD", "CAD", "AUD", "XCD", "NZD"]))
  })
  it("'$' lists every currency using it, each with its code", () => {
    expect(searchCurrencies("$").length).toBeGreaterThan(1)
  })
  it("an empty search shows the full sorted list", () => {
    const all = searchCurrencies("")
    expect(all.length).toBe(selectableCurrencies().length)
    const names = all.map((c) => c.name)
    expect([...names].sort((a, b) => a.localeCompare(b, "en"))).toEqual(names)
  })
  it("no match is an empty list (the picker shows its empty message)", () => {
    expect(searchCurrencies("zzzz-no-such")).toEqual([])
  })
})

// ---------------------------------------------------------------- money formatting (spec 23, 31, 34, 134)
describe("money formatting", () => {
  const gh = { code: "GHS", symbol: "GH₵" }
  it("formats the cedi like the spec", () => {
    expect(formatMoneyIn(1500, gh)).toBe("GH₵1,500.00")
    expect(formatMoneyIn(25000.5, gh)).toBe("GH₵25,000.50")
    expect(formatMoneyIn(0, gh)).toBe("GH₵0.00")
    expect(formatMoneyIn(-500, gh)).toBe("−GH₵500.00")
  })
  it("uses each currency's own decimals and symbol", () => {
    expect(formatMoneyIn(15000, { code: "USD" })).toBe("$15,000.00")
    expect(formatMoneyIn(15000, { code: "NGN" })).toBe("₦15,000.00")
    expect(formatMoneyIn(15000, { code: "GBP" })).toBe("£15,000.00")
    expect(formatMoneyIn(15000, { code: "JPY" })).toBe("¥15,000")
    expect(formatMoneyIn(15000, { code: "KWD" })).toBe("KD 15,000.000")
  })
  it("hides the symbol when asked, shows the code for reports, brackets in accounting style", () => {
    expect(formatMoneyIn(1500, { ...gh, showSymbol: false })).toBe("1,500.00")
    expect(formatMoneyIn(1500, gh, { useCode: true })).toBe("GHS 1,500.00")
    expect(formatMoneyIn(-500, gh, { accounting: true })).toBe("(GH₵500.00)")
    expect(formatMoneyIn(1234.5, gh, { decimals: 0 })).toBe("GH₵1,235")
  })
  it("never prints −0", () => {
    expect(formatMoneyIn(-0.001, gh)).toBe("GH₵0.00")
  })
  it("CSV keeps a plain number", () => {
    expect(moneyForCsv(1500.5, "GHS")).toBe("1500.50")
    expect(moneyForCsv(1500.5, "JPY")).toBe("1501")
    expect(moneyForCsv(1.2345, "KWD")).toBe("1.235")
  })
  it("rounds final amounts without binary drift", () => {
    expect(roundMoney(1.005, "GHS")).toBe(1.01)
    expect(roundMoney(-2.675, "USD")).toBe(-2.68)
    expect(roundMoney(1500.4, "JPY")).toBe(1500)
    expect(roundMoney(1.0005, "KWD")).toBe(1.001)
  })
})

describe("money input", () => {
  it.each([
    ["1500", 1500], ["1,500.50", 1500.5], ["1 500.5", 1500.5], ["GH₵1,500", 1500], ["-200", -200], ["(200)", -200],
    ["−200", -200], ["$15,000.00", 15000],
  ])("reads %s", (t, v) => {
    expect(parseMoneyInput(t)).toEqual({ ok: true, value: v })
  })
  it.each(["1.500,50", "1,50", "12,34,567", "1.2.3", "abc", ""])("refuses %s instead of guessing", (t) => {
    expect(parseMoneyInput(t).ok).toBe(false)
  })
  it("enforces the currency's decimals when asked", () => {
    expect(parseMoneyInput("10.5", { maxDecimals: 0 }).ok).toBe(false)
    expect(parseMoneyInput("10.125", { maxDecimals: 3 })).toEqual({ ok: true, value: 10.125 })
  })
})

// ---------------------------------------------------------------- time zones (spec 50-55, 136-137)
describe("time zone catalogue", () => {
  const server = [
    "Africa/Accra", "Africa/Lagos", "Africa/Johannesburg", "Europe/Berlin", "America/New_York", "America/Chicago",
    "America/Denver", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "Asia/Kolkata", "Asia/Dubai",
    "Asia/Tokyo", "Asia/Kathmandu", "Australia/Adelaide", "Asia/Calcutta", "US/Eastern", "Etc/GMT+5", "EST", "UTC",
  ]
  const winter = new Date("2026-01-15T12:00:00Z")
  const summer = new Date("2026-07-15T12:00:00Z")

  it("labels Country — City (offset)", () => {
    expect(timeZoneLabel("Africa/Accra", winter)).toBe("Ghana — Accra (UTC+00:00)")
    expect(timeZoneLabel("Asia/Kolkata", winter)).toBe("India — Kolkata (UTC+05:30)")
    expect(timeZoneLabel("America/New_York", winter)).toBe("United States — New York (UTC−05:00)")
    expect(timeZoneLabel("America/New_York", summer)).toBe("United States — New York (UTC−04:00)")
    expect(timeZoneLabel("Europe/Berlin", summer)).toBe("Germany — Berlin (UTC+02:00)")
  })

  it("keeps fractional offsets", () => {
    expect(offsetMinutesAt("Asia/Kathmandu", winter)).toBe(345)
    expect(formatUtcOffset(345)).toBe("UTC+05:45")
    expect(offsetMinutesAt("Australia/Adelaide", winter)).toBe(630)
  })

  it("lists each US zone separately and drops aliases and fixed offsets", () => {
    const opts = buildTimeZoneOptions(server, null, winter)
    const ids = opts.map((o) => o.id)
    expect(ids).toEqual(expect.arrayContaining(["America/New_York", "America/Chicago", "America/Los_Angeles", "Pacific/Honolulu"]))
    for (const gone of ["Asia/Calcutta", "US/Eastern", "Etc/GMT+5", "EST"]) expect(ids).not.toContain(gone)
  })

  it("keeps a legacy alias visible while it is the saved value", () => {
    const opts = buildTimeZoneOptions(server, "Asia/Calcutta", winter)
    const c = opts.find((o) => o.id === "Asia/Calcutta")!
    expect(c.countryName).toBe("India")
    expect(timeZoneMeta("Asia/Calcutta").canonical).toBe("Asia/Kolkata")
  })

  it.each([
    ["Ghana", "Africa/Accra"], ["Accra", "Africa/Accra"], ["Africa/Accra", "Africa/Accra"], ["New York", "America/New_York"],
    ["South Africa", "Africa/Johannesburg"], ["Berlin", "Europe/Berlin"], ["India", "Asia/Kolkata"],
  ])("search %s finds %s", (q, id) => {
    const opts = buildTimeZoneOptions(server, null, winter)
    expect(searchTimeZones(opts, q).map((o) => o.id)).toContain(id)
  })

  it("search 'United States' / 'USA' lists the US zones", () => {
    const opts = buildTimeZoneOptions(server, null, winter)
    expect(searchTimeZones(opts, "United States").length).toBeGreaterThanOrEqual(6)
    expect(searchTimeZones(opts, "USA").length).toBeGreaterThanOrEqual(6)
  })

  it("search by offset, any notation", () => {
    const opts = buildTimeZoneOptions(server, null, winter)
    expect(searchTimeZones(opts, "UTC+05:30").map((o) => o.id)).toEqual(["Asia/Kolkata"])
    for (const q of ["UTC-05:00", "utc -5", "UTC−05:00", "GMT-05:00", "-0500"]) {
      expect(searchTimeZones(opts, q).map((o) => o.id)).toEqual(["America/New_York"])
    }
    expect(normalizeOffsetQuery("Ghana")).toBeNull()
  })
})

// ---------------------------------------------------------------- business date (spec 58, 138)
describe("business date", () => {
  const instant = new Date("2026-12-07T01:00:00Z")
  it("Ghana is on 7 Dec, New York on 6 Dec, Nigeria on 7 Dec, at 01:00 UTC", () => {
    expect(businessTodayIn("Africa/Accra", instant)).toBe("2026-12-07")
    expect(businessTodayIn("America/New_York", instant)).toBe("2026-12-06")
    expect(businessTodayIn("Africa/Lagos", instant)).toBe("2026-12-07")
  })
  it("the business date of a timestamp follows the company's zone, not the reader's", () => {
    expect(businessDateOf("Africa/Accra", "2026-12-07T01:00:00Z")).toBe("2026-12-07")
    expect(businessDateOf("America/New_York", "2026-12-07T01:00:00Z")).toBe("2026-12-06")
  })
  it("a calendar date stays the same date (no UTC round trip)", () => {
    expect(addDaysIso("2026-12-07", 0)).toBe("2026-12-07")
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01")
    expect(addDaysIso("2028-03-01", -1)).toBe("2028-02-29")
  })
})

// ---------------------------------------------------------------- date filters (spec 71, 139)
describe("date filter presets", () => {
  const t = "2026-12-07" // a Monday
  const r = (p: Parameters<typeof businessPeriodRange>[0], dow = 1) => businessPeriodRange(p, t, dow)
  it("matches the spec's table for 7 Dec 2026", () => {
    expect(r("today")).toEqual({ from: "2026-12-07", to: "2026-12-07" })
    expect(r("yesterday")).toEqual({ from: "2026-12-06", to: "2026-12-06" })
    expect(r("last7")).toEqual({ from: "2026-12-01", to: "2026-12-07" })
    expect(r("thisMonth")).toEqual({ from: "2026-12-01", to: "2026-12-31" })
    expect(r("lastMonth")).toEqual({ from: "2026-11-01", to: "2026-11-30" })
    expect(r("thisQuarter")).toEqual({ from: "2026-10-01", to: "2026-12-31" })
    expect(r("thisYear")).toEqual({ from: "2026-01-01", to: "2026-12-31" })
  })
  it("weeks follow the first day of week", () => {
    expect(r("thisWeek", 1)).toEqual({ from: "2026-12-07", to: "2026-12-13" })
    expect(r("lastWeek", 1)).toEqual({ from: "2026-11-30", to: "2026-12-06" })
    expect(r("thisWeek", 0)).toEqual({ from: "2026-12-06", to: "2026-12-12" })
    expect(r("thisWeek", 6)).toEqual({ from: "2026-12-05", to: "2026-12-11" })
  })
  it("month-to-date stops at today; last 30 / 90 count calendar days including today", () => {
    expect(r("mtd")).toEqual({ from: "2026-12-01", to: "2026-12-07" })
    expect(r("last30")).toEqual({ from: "2026-11-08", to: "2026-12-07" })
    expect(r("last90")).toEqual({ from: "2026-09-09", to: "2026-12-07" })
    expect(businessPeriodRange("lastQuarter", "2026-02-10")).toEqual({ from: "2025-10-01", to: "2025-12-31" })
  })
})

// ---------------------------------------------------------------- UTC bounds and daylight saving (spec 75-83, 140)
describe("business day to UTC", () => {
  it("New York, 7 Dec 2026: 05:00Z to 05:00Z next day (half-open)", () => {
    const b = businessRangeToUtc("America/New_York", "2026-12-07", "2026-12-07")
    expect(iso(b.startUtc)).toBe("2026-12-07T05:00:00Z")
    expect(iso(b.endUtc)).toBe("2026-12-08T05:00:00Z")
  })
  it("custom 1–7 Dec covers all of 7 Dec", () => {
    const b = businessRangeToUtc("America/New_York", "2026-12-01", "2026-12-07")
    expect(iso(b.startUtc)).toBe("2026-12-01T05:00:00Z")
    expect(iso(b.endUtc)).toBe("2026-12-08T05:00:00Z")
  })
  it("spring forward, 8 Mar 2026: a 23-hour day", () => {
    const b = businessRangeToUtc("America/New_York", "2026-03-08", "2026-03-08")
    expect(iso(b.startUtc)).toBe("2026-03-08T05:00:00Z")
    expect(iso(b.endUtc)).toBe("2026-03-09T04:00:00Z")
    expect((b.endUtc.getTime() - b.startUtc.getTime()) / 3_600_000).toBe(23)
  })
  it("fall back, 1 Nov 2026: a 25-hour day", () => {
    const b = businessRangeToUtc("America/New_York", "2026-11-01", "2026-11-01")
    expect(iso(b.startUtc)).toBe("2026-11-01T04:00:00Z")
    expect(iso(b.endUtc)).toBe("2026-11-02T05:00:00Z")
    expect((b.endUtc.getTime() - b.startUtc.getTime()) / 3_600_000).toBe(25)
  })
  it("Accra has no daylight saving: always 24 hours", () => {
    const b = businessRangeToUtc("Africa/Accra", "2026-03-08", "2026-03-08")
    expect(iso(b.startUtc)).toBe("2026-03-08T00:00:00Z")
    expect(iso(b.endUtc)).toBe("2026-03-09T00:00:00Z")
  })
  it("detects the repeated hour and the missing hour", () => {
    const amb = localToUtc("America/New_York", "2026-11-01", 1, 30)
    expect(amb.status).toBe("ambiguous")
    if (amb.status === "ambiguous") {
      expect(iso(amb.instant)).toBe("2026-11-01T05:30:00Z")
      expect(iso(amb.later)).toBe("2026-11-01T06:30:00Z")
    }
    const gap = localToUtc("America/New_York", "2026-03-08", 2, 30)
    expect(gap.status).toBe("nonexistent")
    expect(localToUtc("Africa/Accra", "2026-03-08", 2, 30).status).toBe("ok")
  })
  it("fractional zones convert to the minute", () => {
    const b = businessRangeToUtc("Asia/Kathmandu", "2026-12-07", "2026-12-07")
    expect(iso(b.startUtc)).toBe("2026-12-06T18:15:00Z")
  })
})

// ---------------------------------------------------------------- PDF text (spec 38)
import { pdfSafeText, pdfSafeDeep } from "./money-format"
describe("PDF-safe text", () => {
  it("writes codes for symbols the PDF font cannot draw, keeps $ £ € ¥", () => {
    expect(pdfSafeText("GH₵1,500.00")).toBe("GHS 1,500.00")
    expect(pdfSafeText("\u2212GH₵500.00")).toBe("-GHS 500.00")
    expect(pdfSafeText("₦15,000.00 and ₹10")).toBe("NGN 15,000.00 and INR 10")
    expect(pdfSafeText("$1 £2 €3 ¥4")).toBe("$1 £2 €3 ¥4")
  })
  it("walks nested options without touching numbers", () => {
    expect(pdfSafeDeep({ title: "GH₵", rows: [["GH₵5", 5]], n: 1 })).toEqual({ title: "GHS ", rows: [["GHS 5", 5]], n: 1 })
  })
})

// ---------------------------------------------------------------- date display
import { fmtBusinessDate } from "./business-time"
describe("fmtBusinessDate", () => {
  it("keeps a business date on its own calendar day", () => {
    const o = { day: "numeric", month: "short", year: "numeric" } as const
    expect(fmtBusinessDate("2026-12-07", o)).toBe(new Date(Date.UTC(2026, 11, 7)).toLocaleDateString(undefined, { ...o, timeZone: "UTC" }))
    expect(fmtBusinessDate("2026-12-07T00:00:00", o)).toBe(fmtBusinessDate("2026-12-07", o))
    expect(fmtBusinessDate("", o)).toBe("")
    expect(fmtBusinessDate(null)).toBe("")
  })
})
