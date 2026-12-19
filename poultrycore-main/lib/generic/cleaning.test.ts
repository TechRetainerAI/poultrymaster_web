import { describe, expect, it } from "vitest"
import { addDays, overlaps, repeatDates, weekStart } from "./cleaning"

describe("cleaning date helpers", () => {
  it("adds days across months and years", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02")
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28")
  })

  it("finds the Monday of the week", () => {
    expect(weekStart("2026-12-16")).toBe("2026-12-14") // Wednesday
    expect(weekStart("2026-12-20")).toBe("2026-12-14") // Sunday
    expect(weekStart("2026-12-14")).toBe("2026-12-14") // Monday
  })

  it("repeats like the server (Postgres date + n months keeps the day or the month's last day)", () => {
    expect(repeatDates("2026-12-16", "Weekly", 3)).toEqual(["2026-12-16", "2026-12-23", "2026-12-30"])
    expect(repeatDates("2026-12-16", "Fortnightly", 2)).toEqual(["2026-12-16", "2026-12-30"])
    expect(repeatDates("2027-01-31", "Monthly", 4)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"])
    expect(repeatDates("2026-12-16", "None", 5)).toEqual(["2026-12-16"])
  })

  it("spots clashing times", () => {
    expect(overlaps({ startTime: "08:00", endTime: "12:00" }, { startTime: "11:00", endTime: "13:00" })).toBe(true)
    expect(overlaps({ startTime: "08:00", endTime: "10:00" }, { startTime: "10:00", endTime: "12:00" })).toBe(false)
    expect(overlaps({ startTime: "08:00", endTime: null }, { startTime: "09:30", endTime: null })).toBe(true)
    expect(overlaps({ startTime: null, endTime: null }, { startTime: "14:00", endTime: null })).toBe(true)
  })
})
