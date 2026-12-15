import { describe, expect, it } from "vitest"
import {
  dayKeyInZone, inDayRange, matchesEventFilter, parseLoginEventData, parseUtc, presetRange,
} from "./login-activity"

describe("dayKeyInZone (sign-ins near midnight land on the company's local day)", () => {
  const lateUtc = new Date("2026-11-26T23:30:00Z")
  it("Accra (UTC+0): same day", () => expect(dayKeyInZone(lateUtc, "Africa/Accra")).toBe("2026-11-26"))
  it("Tokyo (UTC+9): next day", () => expect(dayKeyInZone(lateUtc, "Asia/Tokyo")).toBe("2026-11-27"))
  it("New York (UTC-5): 03:00 UTC is the previous evening", () =>
    expect(dayKeyInZone(new Date("2026-11-27T03:00:00Z"), "America/New_York")).toBe("2026-11-26"))
  it("unknown zone falls back to UTC instead of throwing", () =>
    expect(dayKeyInZone(lateUtc, "Not/AZone")).toBe("2026-11-26"))
})

describe("presetRange", () => {
  const today = "2026-12-14"
  it("today", () => expect(presetRange("today", today)).toEqual({ from: today, to: today }))
  it("yesterday", () => expect(presetRange("yesterday", today)).toEqual({ from: "2026-12-13", to: "2026-12-13" }))
  it("yesterday across a month boundary", () =>
    expect(presetRange("yesterday", "2026-12-01")).toEqual({ from: "2026-11-30", to: "2026-11-30" }))
  it("last 7 days includes today", () => expect(presetRange("last7", today)).toEqual({ from: "2026-12-08", to: today }))
  it("last 30 days", () => expect(presetRange("last30", today)).toEqual({ from: "2026-11-15", to: today }))
  it("this month", () => expect(presetRange("thisMonth", today)).toEqual({ from: "2026-12-01", to: today }))
  it("custom", () => expect(presetRange("custom", today, "2026-01-01", "")).toEqual({ from: "2026-01-01", to: null }))
  it("all", () => expect(presetRange("all", today)).toEqual({ from: null, to: null }))
})

describe("Yesterday in Tokyo vs UTC", () => {
  // 2026-12-13T16:00Z is 01:00 on the 14th in Tokyo: "today" there, "yesterday" in UTC.
  const signIn = new Date("2026-12-13T16:00:00Z")
  const now = new Date("2026-12-14T05:00:00Z")
  it("is today for a Tokyo company", () => {
    const key = dayKeyInZone(signIn, "Asia/Tokyo")
    expect(inDayRange(key, presetRange("today", dayKeyInZone(now, "Asia/Tokyo")))).toBe(true)
    expect(inDayRange(key, presetRange("yesterday", dayKeyInZone(now, "Asia/Tokyo")))).toBe(false)
  })
  it("is yesterday for an Accra company", () => {
    const key = dayKeyInZone(signIn, "Africa/Accra")
    expect(inDayRange(key, presetRange("yesterday", dayKeyInZone(now, "Africa/Accra")))).toBe(true)
  })
})

describe("matchesEventFilter", () => {
  it("business activity excludes sign-ins", () => {
    expect(matchesEventFilter(null, "activity")).toBe(true)
    expect(matchesEventFilter("USER_LOGIN_SUCCESS", "activity")).toBe(false)
  })
  it("one event type", () => {
    expect(matchesEventFilter("USER_LOGIN_SUCCESS", "USER_LOGIN_SUCCESS")).toBe(true)
    expect(matchesEventFilter("USER_LOGIN_FAILURE", "USER_LOGIN_SUCCESS")).toBe(false)
  })
  it("a refused sign-in is never a successful one", () =>
    expect(matchesEventFilter("USER_LOGIN_FAILURE", "USER_LOGIN_SUCCESS")).toBe(false))
})

describe("parsing", () => {
  it("treats a zone-less server timestamp as UTC", () =>
    expect(parseUtc("2026-12-14T08:15:00")?.toISOString()).toBe("2026-12-14T08:15:00.000Z"))
  it("keeps an explicit zone", () =>
    expect(parseUtc("2026-12-14T08:15:00Z")?.toISOString()).toBe("2026-12-14T08:15:00.000Z"))
  it("bad event data is empty, not an error", () => {
    expect(parseLoginEventData("{not json")).toEqual({})
    expect(parseLoginEventData(null)).toEqual({})
    expect(parseLoginEventData('{"device":"Chrome on Windows"}').device).toBe("Chrome on Windows")
  })
})
