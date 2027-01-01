import { describe, expect, it } from "vitest"
import { payDateOff } from "./pay-date-check"

describe("payDateOff", () => {
  it("says nothing for today or an empty date", () => {
    expect(payDateOff("2027-01-01", "2027-01-01")).toBeNull()
    expect(payDateOff("2027-01-01T00:00:00", "2027-01-01")).toBeNull()
    expect(payDateOff("", "2027-01-01")).toBeNull()
    expect(payDateOff(null, "2027-01-01")).toBeNull()
  })
  it("catches a future date", () => {
    expect(payDateOff("2027-01-02", "2027-01-01")).toEqual({ when: "future", days: 1, label: "tomorrow" })
    expect(payDateOff("2027-02-01", "2027-01-01")).toEqual({ when: "future", days: 31, label: "in 31 days" })
  })
  it("catches a past date, across a year end", () => {
    expect(payDateOff("2026-12-31", "2027-01-01")).toEqual({ when: "past", days: 1, label: "yesterday" })
    expect(payDateOff("2026-01-01", "2027-01-01")).toEqual({ when: "past", days: 365, label: "365 days ago" })
  })
})
