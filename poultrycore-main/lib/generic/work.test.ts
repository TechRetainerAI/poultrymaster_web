import { describe, expect, it } from "vitest"
import { byDay, durationText, minutesOf, myDayOn, sessionsOn, suggestedPreset, withPreset, type WorkSettings } from "@/lib/generic/work"
import { dayLine, runningClock, weekOf } from "@/lib/generic/work"
import { resolvePathAccess } from "@/lib/iam/page-registry"

const base: WorkSettings = { saved: false, isOn: true, preset: null, attendanceOn: true, hoursMode: "Flexible", workDays: [1], workStart: "09:00", workEnd: "10:00", lateAfter: 25, tasksOn: false, selfTasks: false, approval: false, codeLinks: true, proof: true, taskReport: true, report: "Off" }

describe("work sessions", () => {
  it("writes minutes as hours and minutes", () => {
    expect([0, 59, 60, 135, -5].map(durationText)).toEqual(["0 min", "59 min", "1 h", "2 h 15 min", "0 min"])
  })
  it("a running session keeps counting, an ended one does not", () => {
    const now = Date.parse("2026-12-30T12:00:00Z")
    expect(minutesOf({ startedAt: "2026-12-30T10:30:00Z", endedAt: null, minutes: 0 }, now)).toBe(90)
    expect(minutesOf({ startedAt: "2026-12-30T10:30:00Z", endedAt: "2026-12-30T11:00:00Z", minutes: 30 }, now)).toBe(30)
    expect(minutesOf({ startedAt: "2026-12-29T10:30:00Z", endedAt: null, minutes: 0, forgotten: true }, now)).toBe(0)
  })
  it("adds up several sessions of one day, newest day first", () => {
    const s = (day: string, h: number, minutes: number) => ({ day, startedAt: `${day}T0${h}:00:00Z`, endedAt: "x", minutes })
    const r = byDay([s("2026-12-29", 8, 60), s("2026-12-30", 9, 30), s("2026-12-30", 7, 45)], 0)
    expect(r.map((d) => [d.day, d.minutes, d.sessions.length])).toEqual([["2026-12-30", 75, 2], ["2026-12-29", 60, 1]])
    expect(r[0].sessions[0].minutes).toBe(45)
  })
  it("a preset sets the hours and keeps the rest", () => {
    expect(withPreset(base, "ServiceShop")).toMatchObject({ isOn: true, lateAfter: 25, preset: "ServiceShop", hoursMode: "Fixed", workEnd: "17:00" })
    expect(withPreset(base, "SoftwareTeam").hoursMode).toBe("Flexible")
    expect([suggestedPreset("SaaS"), suggestedPreset("AutoRepair"), suggestedPreset(null)]).toEqual(["SoftwareTeam", "ServiceShop", "RetailDesk"])
  })
  it("only a software company gets the tasks with the preset", () => {
    expect(withPreset(base, "SoftwareTeam").tasksOn).toBe(false)
    const on = withPreset(base, "SoftwareTeam", true)
    expect(on).toMatchObject({ tasksOn: true, selfTasks: true, approval: true })
    expect(withPreset({ ...on, approval: false }, "SoftwareTeam", true).approval).toBe(false)
    expect(withPreset(on, "RetailDesk", true).tasksOn).toBe(false)
    expect([myDayOn(base), myDayOn({ ...base, attendanceOn: false }), myDayOn({ ...on, attendanceOn: false }), myDayOn({ ...on, isOn: false })]).toEqual([true, false, true, false])
  })
  it("each preset has its own daily report, and a report alone is enough for My day", () => {
    expect((["SoftwareTeam", "ServiceShop", "RetailDesk"] as const).map((k) => withPreset(base, k).report)).toEqual(["Required", "Optional", "Off"])
    expect(myDayOn({ ...base, attendanceOn: false, report: "Optional" })).toBe(true)
  })
  it("sessions need both switches", () => {
    expect(sessionsOn(base)).toBe(true)
    expect(sessionsOn({ ...base, isOn: false })).toBe(false)
    expect(sessionsOn({ ...base, attendanceOn: false })).toBe(false)
    expect(sessionsOn(null)).toBe(false)
  })
  it("My day is open to every member of the company", () => {
    expect(resolvePathAccess("/generic-my-day", "Generic").kind).toBe("member")
  })
})

describe("the screens of My day and Attendance", () => {
  it("runs the clock with hours, minutes and seconds", () => {
    expect(runningClock("2026-12-31T08:00:00Z", Date.parse("2026-12-31T09:04:09Z"))).toBe("1:04:09")
    expect(runningClock("2026-12-31T08:00:00Z", Date.parse("2026-12-31T07:59:00Z"))).toBe("0:00:00")
  })
  it("starts a week on Monday, over the end of a year too", () => {
    expect(weekOf("2027-01-03")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"])
    expect(weekOf("2026-12-28", 1)[0]).toBe("2026-12-21")
  })
  it("draws sessions on one line that grows for early and late work", () => {
    const now = Date.parse("2026-12-31T12:00:00Z")
    const l = dayLine([[{ startedAt: "2026-12-31T06:00:00Z", endedAt: "2026-12-31T13:00:00Z" }], []], "2026-12-31", now)
    expect([l.start, l.end, l.lines]).toEqual([360, 1200, [[{ left: 0, width: 50 }], []]])
    const late = dayLine([[{ startedAt: "2026-12-31T04:30:00Z", endedAt: "2027-01-01T02:00:00Z" }]], "2026-12-31", now)
    expect([late.start, late.end]).toEqual([240, 1440])
    expect(dayLine([[{ startedAt: "2026-12-31T08:00:00Z", endedAt: null, forgotten: true }]], "2026-12-31", now).lines[0][0].width).toBe(0.8)
  })
})
